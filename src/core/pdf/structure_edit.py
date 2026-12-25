"""Bounded document structure edits for the isolated PDF worker."""

from typing import Annotated, Literal, Self

import pikepdf as q
from pydantic import AfterValidator, Field, model_validator

from . import MAX_BYTES, MAX_PAGES
from .engine import _save, _source
from .engine_models import PageNumber, Params


def _printable(text: str) -> str:
    if not text.isprintable() or not text.strip():
        raise ValueError('expected printable, nonblank text')
    return text


Title = Annotated[str, Field(min_length=1, max_length=512), AfterValidator(_printable)]


class FigureAlt(Params):
    figure: int = Field(ge=1, le=20000)
    text: Annotated[str, Field(min_length=1, max_length=2048), AfterValidator(_printable)]


class Accessibility(Params):
    """Set document properties or existing Figure alternatives. Does not certify accessibility."""

    title: Title | None = None
    language: str | None = Field(default=None, max_length=63, pattern=r'^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$')
    display_document_title: bool | None = None
    figure_alt_text: list[FigureAlt] = Field(default_factory=list, max_length=500)

    @model_validator(mode='after')
    def edits(self) -> Self:
        if not (self.title or self.language or self.display_document_title is not None or self.figure_alt_text):
            raise ValueError('expected at least one accessibility edit')
        if len({item.figure for item in self.figure_alt_text}) != len(self.figure_alt_text):
            raise ValueError('duplicate figure')
        return self


class Bookmark(Params):
    title: Title
    page: PageNumber
    level: int = Field(default=1, ge=1, le=8)


class Bookmarks(Params):
    """Replace the entire outline with internal page destinations. Empty list clears it."""

    bookmarks: list[Bookmark] = Field(max_length=1000)

    @model_validator(mode='after')
    def hierarchy(self) -> Self:
        previous = 0
        for item in self.bookmarks:
            if item.level > previous + 1:
                raise ValueError('skipped bookmark level')
            previous = item.level
        return self


_STYLES = {'decimal': '/D', 'roman_lower': '/r', 'roman_upper': '/R', 'alpha_lower': '/a', 'alpha_upper': '/A'}


class LabelRange(Params):
    page: PageNumber
    style: Literal['decimal', 'roman_lower', 'roman_upper', 'alpha_lower', 'alpha_upper', 'none'] = 'decimal'
    prefix: str = Field(default='', max_length=64)
    start: int = Field(default=1, ge=1, le=999999)

    @model_validator(mode='after')
    def valid_label(self) -> Self:
        if not self.prefix.isprintable():
            raise ValueError('expected printable prefix')
        if self.style == 'none' and (not self.prefix.strip() or self.start != 1):
            raise ValueError('prefix-only labels require a prefix and no custom start')
        if self.style.startswith(('roman', 'alpha')) and self.start > 3999:
            raise ValueError('nondecimal start too large')
        return self


class PageLabels(Params):
    """Replace logical page labels by ordered ranges starting on page one. Empty list clears them."""

    ranges: list[LabelRange] = Field(max_length=MAX_PAGES)

    @model_validator(mode='after')
    def order(self) -> Self:
        pages = [item.page for item in self.ranges]
        if pages and (pages[0] != 1 or pages != sorted(set(pages))):
            raise ValueError('ranges must start at page 1 and increase strictly')
        return self


SCHEMAS = {
    'pdf.repair_accessibility': Accessibility,
    'pdf.set_bookmarks': Bookmarks,
    'pdf.set_page_labels': PageLabels,
}


def _set_alternatives(root, edits):
    tree = root.get('/StructTreeRoot')
    if not isinstance(tree, q.Dictionary):
        raise ValueError('expected an existing structure tree')
    pending = {item.figure: item.text for item in edits}
    seen = set()
    remaining = 20000
    index = 0

    def visit(node, depth):
        nonlocal remaining, index
        remaining -= 1
        if depth > 64 or remaining < 0:
            raise ValueError('structure tree limit exceeded')
        if not isinstance(node, (q.Dictionary, q.Array)):
            return
        if node.is_indirect:
            if node.objgen in seen:
                raise ValueError('ambiguous structure tree')
            seen.add(node.objgen)
        if isinstance(node, q.Array):
            for child in node:
                visit(child, depth + 1)
        elif isinstance(node.get('/S'), q.Name) and node.get('/Type') in (None, q.Name.StructElem):
            if node.S == q.Name.Figure:
                index += 1
                if index in pending:
                    node.Alt = pending.pop(index)
            if '/K' in node:
                visit(node.K, depth + 1)

    visit(tree.get('/K'), 1)
    if pending:
        raise ValueError('figure out of range')


def _accessibility(pdf, args):
    if args.figure_alt_text:
        _set_alternatives(pdf.Root, args.figure_alt_text)
    if args.title is not None:
        pdf.docinfo.Title = args.title
    if args.language is not None:
        pdf.Root.Lang = args.language
    if args.display_document_title is not None:
        if '/ViewerPreferences' not in pdf.Root:
            pdf.Root.ViewerPreferences = q.Dictionary()
        pdf.Root.ViewerPreferences.DisplayDocTitle = args.display_document_title


def _bookmarks(pdf, items):
    if '/Outlines' in pdf.Root:
        del pdf.Root.Outlines
    if not items:
        return
    with pdf.open_outline(max_depth=8) as outline:
        levels = [outline.root]
        for item in items:
            if item.page > len(pdf.pages):
                raise ValueError('bookmark page out of range')
            entry = q.OutlineItem(item.title, item.page - 1)
            del levels[item.level:]
            levels[-1].append(entry)
            levels.append(entry.children)


def _labels(pdf, ranges):
    numbers = q.Array()
    for item in ranges:
        if item.page > len(pdf.pages):
            raise ValueError('label page out of range')
        label = q.Dictionary()
        if item.prefix:
            label.P = item.prefix
        if item.style != 'none':
            label.S = q.Name(_STYLES[item.style])
            label.St = item.start
        numbers.append(item.page - 1)
        numbers.append(label)
    if ranges:
        pdf.Root.PageLabels = q.Dictionary(Nums=numbers)
    elif '/PageLabels' in pdf.Root:
        del pdf.Root.PageLabels


def execute(data: bytes, name: str, params: dict) -> bytes:
    if not isinstance(name, str) or name not in SCHEMAS or not isinstance(params, dict):
        raise ValueError('unsupported_operation')
    args = SCHEMAS[name].model_validate(params)
    try:
        with _source(data) as pdf:
            count = len(pdf.pages)
            if isinstance(args, Accessibility):
                _accessibility(pdf, args)
            elif isinstance(args, Bookmarks):
                _bookmarks(pdf, args.bookmarks)
            else:
                _labels(pdf, args.ranges)
            result = _save(pdf, min_version='1.4')
        if len(result) > MAX_BYTES:
            raise ValueError('output_limit')
        with _source(result) as check:
            if len(check.pages) != count or check.check_pdf_syntax():
                raise ValueError('PDF output validation failed')
        return result
    except q.PasswordError:
        raise ValueError('valid owner password required') from None
    except (q.PdfError, RuntimeError, IndexError, KeyError, TypeError, AttributeError, OverflowError) as exc:
        raise ValueError('invalid or unsupported PDF transformation') from exc
