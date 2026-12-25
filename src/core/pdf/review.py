"""PDF markup review, with append-only replies and state history."""

from copy import deepcopy
from datetime import datetime, timezone
from hashlib import sha256
from io import BytesIO
from typing import Literal
from uuid import uuid4

import pikepdf as q
from pydantic import Field, field_validator

from . import MAX_BYTES
from .engine import _save, _source
from .engine_interactive import SUBTYPES
from .engine_models import DeleteAnnotation, PageNumber, Params
from .read_tables import export
from .worker import inspect

_MARKUP = (*SUBTYPES.values(), q.Name.FreeText, q.Name.Stamp, q.Name.Polygon, q.Name.PolyLine, q.Name.Squiggly,
           q.Name.Caret)
_LOCK = 128 | 512  # Locked and LockedContents
_PROTECTED = 64 | _LOCK  # Also respect ReadOnly
_HEADER = ['page', 'index', 'subtype', 'parent_index', 'author', 'status', 'protected', 'contents']


class Summary(Params):
    """Summarize markup and review history as text and spreadsheet-safe CSV, optionally for one page."""

    page: PageNumber | None = None


class Lock(DeleteAnnotation):
    """Set Locked and LockedContents on an editable markup annotation. Cannot unlock."""


class _Comment(DeleteAnnotation):
    author: str | None = Field(default=None, min_length=1, max_length=128)

    @field_validator('author', 'contents', check_fields=False)
    @classmethod
    def valid_text(cls, value, info):
        if value is not None:
            line = value.replace('\r', ' ').replace('\n', ' ') if info.field_name == 'contents' else value
            if not line.strip() or not line.isprintable():
                raise ValueError('invalid review text')
        return value


class Reply(_Comment):
    """Append a plain-text reply to editable markup on the same page."""

    contents: str = Field(min_length=1, max_length=4096)


class Status(_Comment):
    """Append a PDF Review state annotation without overwriting earlier decisions."""

    status: Literal['accepted', 'rejected', 'cancelled', 'completed', 'none']


READ_SCHEMAS = {'pdf.review_summary': Summary}
SCHEMAS = {'pdf.reply_annotation': Reply, 'pdf.set_review_status': Status, 'pdf.lock_annotation': Lock}


def describe(name: str) -> tuple[str, dict]:
    from .contracts import BASE64, COUNT, TEXT, const, result

    return READ_SCHEMAS[name].__doc__, deepcopy(result(text=TEXT, count=COUNT, data_base64=BASE64,
                                                       mime_type=const('text/csv')))


def _annotations(page):
    items = page.get('/Annots', q.Array())
    if not isinstance(items, q.Array) or len(items) > 2000:
        raise ValueError('invalid annotation array or limit exceeded')
    indices = {}
    for index, item in enumerate(items):
        if not isinstance(item, q.Dictionary):
            raise ValueError('invalid annotation')
        if item.is_indirect:
            if item.objgen in indices:
                raise ValueError('ambiguous annotation')
            indices[item.objgen] = index
    return items, indices


def _flags(item):
    value = item.get('/F', 0)
    if type(value) is not int or not 0 <= value <= 0xffffffff:
        raise ValueError('invalid annotation flags')
    return value


def _text(item, key):
    value = item.get(key)
    if not isinstance(value, q.String):
        return ''
    text = str(value)
    if len(text) > 8192:
        raise ValueError('output_limit')
    return ''.join(char if char.isprintable() else ' ' for char in text)


def _summary(data, args):
    count = inspect(data)['page_count']
    if args.page and args.page > count:
        raise ValueError('page out of range')
    rows = [_HEADER]
    lines = []
    budget = 1 << 20
    visits = 0
    with q.open(BytesIO(data), attempt_recovery=False) as pdf:
        for number in ([args.page] if args.page else range(1, count + 1)):
            items, indices = _annotations(pdf.pages[number - 1])
            visits += len(items)
            if visits > 20000:
                raise ValueError('output_limit')
            for index, item in enumerate(items):
                if item.get('/Subtype') not in _MARKUP:
                    continue
                parent = item.get('/IRT')
                parent_index = indices.get(parent.objgen, '?') if isinstance(parent, q.Dictionary) else ''
                status = _text(item, '/State') if _text(item, '/StateModel') == 'Review' else ''
                protected = 'yes' if _flags(item) & _PROTECTED else 'no'
                author = _text(item, '/T')
                contents = _text(item, '/Contents')
                subtype = str(item.Subtype)[1:]
                link = f' -> #{parent_index}' if parent_index != '' else ''
                line = f'Page {number} #{index}{link} [{subtype}] {author} {status} protected={protected} | {contents}'
                budget -= len(line.encode('utf8')) + 1
                if budget < 0:
                    raise ValueError('output_limit')
                lines.append(line)
                rows.append([str(number), str(index), subtype, str(parent_index), author, status, protected, contents])
    csv = export([{'rows': rows}], 'csv')
    return dict(sha256=sha256(data).hexdigest(), count=len(lines), text='\n'.join(lines),
                mime_type=csv['mime_type'], data_base64=csv['data_base64'])


def _target(page, items, indices, index):
    if index >= len(items):
        raise ValueError('annotation out of range')
    target = item = items[index]
    seen = set()
    while True:
        if not isinstance(item, q.Dictionary) or not item.is_indirect or item.objgen not in indices:
            raise ValueError('expected indirect markup on this page')
        if item.objgen in seen or len(seen) >= 64:
            raise ValueError('invalid review thread')
        seen.add(item.objgen)
        if '/P' in item and (not isinstance(item.P, q.Dictionary) or item.P.objgen != page.objgen):
            raise ValueError('annotation page mismatch')
        if (item.get('/Subtype') not in _MARKUP or _flags(item) & _PROTECTED or '/StateModel' in item
                or item.get('/RT', q.Name.R) != q.Name.R):
            raise ValueError('protected or unsupported annotation')
        if '/IRT' not in item:
            return target
        item = item.IRT


def _apply(pdf, args):
    if args.page > len(pdf.pages):
        raise ValueError('page out of range')
    page = pdf.pages[args.page - 1].obj
    items, indices = _annotations(page)
    target = _target(page, items, indices, args.index)
    if isinstance(args, Lock):
        target.F = _flags(target) | _LOCK
        return
    if len(items) >= 2000:
        raise ValueError('annotation limit exceeded')
    rect = target.get('/Rect')
    if not isinstance(rect, q.Array) or len(rect) != 4:
        raise ValueError('invalid markup rectangle')
    x, y, right, top = (float(n) for n in rect)
    if not (-100000 <= x < right <= 100000 and -100000 <= y < top <= 100000):
        raise ValueError('invalid markup rectangle')
    date = datetime.now(timezone.utc).strftime('D:%Y%m%d%H%M%SZ')
    note = q.Dictionary(Type=q.Name.Annot, Subtype=q.Name.Text, Name=q.Name.Comment, P=page,
                        Rect=[x, max(y, top - 20), min(right, x + 20), top], NM=str(uuid4()),
                        M=date, CreationDate=date, IRT=target, RT=q.Name.R)
    if args.author:
        note.T = args.author
    if isinstance(args, Reply):
        note.Contents = args.contents
        note.F = 8 | 16  # NoZoom, NoRotate
    else:
        note.StateModel = 'Review'
        note.State = args.status.capitalize()
        note.F = 2 | 32  # Hide state-history icons on the page.
    page.Annots = q.Array([*items, pdf.make_indirect(note)])


def execute(data: bytes, name: str, params: dict) -> bytes | dict:
    model = READ_SCHEMAS.get(name) or SCHEMAS.get(name)
    if model is None or not isinstance(params, dict):
        raise ValueError('unsupported_operation')
    args = model.model_validate(params)
    try:
        if isinstance(args, Summary):
            if not isinstance(data, bytes):
                raise ValueError('invalid_pdf')
            return _summary(data, args)
        with _source(data) as pdf:
            count = len(pdf.pages)
            _apply(pdf, args)
            output = _save(pdf, min_version='1.6')
        if len(output) > MAX_BYTES:
            raise ValueError('output_limit')
        with _source(output) as check:
            if len(check.pages) != count or check.check_pdf_syntax():
                raise ValueError('PDF output validation failed')
        return output
    except q.PasswordError:
        raise ValueError('encrypted_pdf') from None
    except (q.PdfError, RuntimeError, TypeError, IndexError, KeyError, AttributeError, OverflowError) as exc:
        raise ValueError('invalid or unsupported PDF review') from exc
