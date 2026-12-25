"""Read-only structural inspections. Never decode content or attachment streams."""

from collections import Counter
from hashlib import sha256
from io import BytesIO

import pikepdf as q
from pydantic import Field

from . import MAX_BYTES, MAX_PAGES
from .engine_models import Params

_MAX_VISITS = 200_000
_MAX_DEPTH = 64


class Attachments(Params):
    """List embedded file metadata only. Names and sizes are untrusted declarations."""

    limit: int = Field(default=100, ge=1, le=500)


class Hidden(Params):
    """Count structural indicators of active and hidden content. Cannot certify safety."""


class Accessibility(Params):
    """Check accessibility indicators. Manual review is required for PDF/UA conformance."""


class Space(Params):
    """Estimate storage by stream category using encoded length declarations."""


SCHEMAS = {
    'pdf.list_attachments': Attachments,
    'pdf.audit_hidden_content': Hidden,
    'pdf.audit_accessibility': Accessibility,
    'pdf.audit_space_usage': Space,
}


def _objects(pdf):
    """Visit reachable dictionaries once per indirect reference, including direct children."""
    seen = set()
    remaining = _MAX_VISITS

    def walk(obj, key='', depth=0):
        nonlocal remaining
        remaining -= 1
        if remaining < 0 or depth > _MAX_DEPTH:
            raise ValueError('output_limit')
        if not isinstance(obj, (q.Array, q.Dictionary, q.Stream)):
            return
        if obj.is_indirect:
            if obj.objgen in seen:
                return
            seen.add(obj.objgen)
        if isinstance(obj, q.Array):
            if len(obj) > remaining:
                raise ValueError('output_limit')
            for item in obj:
                yield from walk(item, key, depth + 1)
        else:
            entries = obj.stream_dict if isinstance(obj, q.Stream) else obj
            if len(entries) > remaining:
                raise ValueError('output_limit')
            yield key, obj
            for name, item in entries.items():
                role = '/EmbeddedFile' if key == '/EF' and isinstance(item, q.Stream) else name
                yield from walk(item, role, depth + 1)

    yield from walk(pdf.trailer)


def _label(value):
    if isinstance(value, (q.String, q.Name)):
        return ''.join(c if c.isprintable() else '?' for c in str(value)[:255])
    return ''


def _size(value):
    return value if type(value) is int and 0 <= value < 2**53 else None


def _attachments(pdf, limit):
    items = []
    count = 0
    for _, obj in _objects(pdf):
        embedded = obj.get('/EF')
        if not isinstance(embedded, q.Dictionary):
            continue
        for field in ('/UF', '/F', '/Unix', '/DOS', '/Mac'):
            stream = embedded.get(field)
            if isinstance(stream, q.Stream):
                break
        else:
            continue
        count += 1
        if count > limit:
            continue
        params = stream.get('/Params')
        items.append({
            'name': _label(obj.get('/UF')) or _label(obj.get('/F')) or _label(obj.get(field)),
            'mime_type': _label(stream.get('/Subtype')).removeprefix('/'),
            'declared_bytes': _size(params.get('/Size')) if isinstance(params, q.Dictionary) else None,
            'encoded_bytes': _size(stream.get('/Length')),
        })
    return dict(attachments=items, count=count, truncated=count > limit)


_ACTIONS = frozenset('GoTo GoToR GoToE GoToDp Launch Thread URI Sound Movie Hide Named SubmitForm ResetForm '
                     'ImportData JavaScript SetOCGState Rendition Trans GoTo3DView RichMediaExecute'.split())
_INDICATORS = {'/OpenAction': 'open_action', '/AA': 'additional_actions', '/JS': 'javascript_payload',
               '/JavaScript': 'javascript_tree', '/Metadata': 'metadata', '/EF': 'embedded_file',
               '/OCProperties': 'optional_content', '/XFA': 'xfa', '/RichMediaContent': 'rich_media'}


def _hidden(pdf):
    indicators, actions = Counter(), Counter()
    if '/Info' in pdf.trailer:
        indicators['document_info'] += 1
    for key, obj in _objects(pdf):
        for field, indicator in _INDICATORS.items():
            if field in obj:
                indicators[indicator] += 1
        action = obj.get('/S')
        if isinstance(action, q.Name) and str(action)[1:] in _ACTIONS:
            actions[str(action)[1:]] += 1
        flags = obj.get('/F')
        if (key == '/Annots' or obj.get('/Type') == q.Name.Annot) and type(flags) is int and flags & 35:
            indicators['hidden_or_invisible_annotation'] += 1
        off = obj.get('/OFF')
        if isinstance(off, q.Array) and len(off):
            indicators['layer_off_entries'] += len(off)
    return dict(indicators=dict(indicators), actions=dict(actions), safety_verified=False)


def _has_text(value):
    return isinstance(value, q.String) and bool(str(value).strip())


def _accessibility(pdf):
    info = pdf.trailer.get('/Info')
    mark = pdf.Root.get('/MarkInfo')
    tree = pdf.Root.get('/StructTreeRoot')
    checks = {
        'document_info_title': isinstance(info, q.Dictionary) and _has_text(info.get('/Title')),
        'language': _has_text(pdf.Root.get('/Lang')),
        'marked': isinstance(mark, q.Dictionary) and mark.get('/Marked') is True,
        'structure_tree': isinstance(tree, q.Dictionary) and tree.get('/K') is not None,
    }
    figures = missing_alt = images = 0
    for _, obj in _objects(pdf):
        if obj.get('/S') == q.Name.Figure:
            figures += 1
            if not _has_text(obj.get('/Alt')):
                missing_alt += 1
        if isinstance(obj, q.Stream) and obj.get('/Subtype') == q.Name.Image:
            images += 1
    return dict(checks=checks, figures=figures, figures_without_alt=missing_alt, image_streams=images,
                conformance_verified=False, manual_review_required=True)


def _category(key, obj):
    if obj.get('/Subtype') == q.Name.Image:
        return 'images'
    if key == '/EmbeddedFile' or obj.get('/Type') == q.Name.EmbeddedFile:
        return 'attachments'
    if key in ('/FontFile', '/FontFile2', '/FontFile3'):
        return 'fonts'
    if key == '/Contents':
        return 'contents'
    if obj.get('/Subtype') == q.Name.Form:
        return 'forms'
    if key == '/Metadata' or obj.get('/Type') == q.Name.Metadata:
        return 'metadata'
    return 'other'


def _space(pdf, file_bytes):
    counts, sizes = Counter(), Counter()
    for key, obj in _objects(pdf):
        if isinstance(obj, q.Stream):
            category = _category(key, obj)
            size = _size(obj.get('/Length'))
            if size is None or size > file_bytes:
                raise ValueError('invalid_pdf')
            counts[category] += 1
            sizes[category] += size
    total = sum(sizes.values())
    if total > file_bytes:
        raise ValueError('invalid_pdf')
    return dict(file_bytes=file_bytes, stream_bytes=total, remaining_bytes=file_bytes - total,
                categories={key: dict(streams=n, encoded_bytes=sizes[key]) for key, n in counts.items()})


def execute(data: bytes, name: str, params: dict) -> dict:
    if name not in SCHEMAS:
        raise ValueError('unsupported_operation')
    args = SCHEMAS[name].model_validate(params)
    if not isinstance(data, bytes) or not data.startswith(b'%PDF-') or len(data) > MAX_BYTES:
        raise ValueError('invalid_pdf')
    try:
        with q.Pdf.open(BytesIO(data), attempt_recovery=False) as pdf:
            if pdf.is_encrypted:
                raise ValueError('encrypted_pdf')
            if not 1 <= len(pdf.pages) <= MAX_PAGES:
                raise ValueError('page_limit')
            if isinstance(args, Attachments):
                report = _attachments(pdf, args.limit)
            elif isinstance(args, Hidden):
                report = _hidden(pdf)
            elif isinstance(args, Accessibility):
                report = _accessibility(pdf)
            else:
                report = _space(pdf, len(data))
    except q.PasswordError as exc:
        raise ValueError('encrypted_pdf') from exc
    except q.PdfError as exc:
        raise ValueError('invalid_pdf') from exc
    return report | {'sha256': sha256(data).hexdigest()}
