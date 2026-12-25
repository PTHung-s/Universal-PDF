"""Read-only PDF tools for the isolated, single-job workspace worker."""

import io
import json
from contextlib import closing
from hashlib import sha256
from importlib.util import find_spec
from typing import Annotated, Literal

import pypdfium2 as pdfium
from pydantic import BaseModel, Field, model_validator
from pypdf import PdfReader

from . import MAX_BYTES
from .engine_models import Box, PageNumber, Params
from .read_geometry import geometry, inverse, png, raster
from .read_layout import annotations, blocks, fonts, images, missing_fonts
from .read_tables import export, markdown, tables
from .read_verify import compare, matches, text_of, validate
from .worker import inspect

TableFormat = Literal['json', 'csv', 'xlsx'] if find_spec('openpyxl') else Literal['json', 'csv']
Scale = Annotated[float, Field(ge=.1, le=4)]


class Page(Params):
    page: PageNumber


class Region(Page):
    bbox: Box


class Render(Page):
    scale: Scale = 1


class RenderRegion(Region):
    scale: Scale = 1


class Selection(Params):
    page: PageNumber | None = None
    start_page: PageNumber | None = None
    end_page: PageNumber | None = None

    @model_validator(mode='after')
    def selected(self):
        if self.page and (self.start_page or self.end_page):
            raise ValueError('Choose page or range')
        if self.end_page and self.end_page < (self.start_page or 1):
            raise ValueError('Invalid page range')
        return self


class Range(Params):
    start_page: PageNumber
    end_page: PageNumber

    @model_validator(mode='after')
    def ordered(self):
        if self.end_page < self.start_page:
            raise ValueError('Invalid page range')
        return self


class Search(Selection):
    query: str = Field(min_length=1, max_length=512, pattern=r'^[^\x00]+$')
    case_sensitive: bool = False
    whole_word: bool = False
    limit: int = Field(default=100, ge=1, le=500)


class Redaction(Search):
    """Find residual native text. Absence cannot certify secure redaction."""


class Tables(Selection):
    format: TableFormat = 'json'


class Images(Selection):
    include_data: bool = False


class Compare(Params):
    other_base64: str = Field(min_length=8, max_length=4_000_000)
    page: PageNumber | None = None
    scale: Scale = 1


class Visual(Compare):
    page: PageNumber


SCHEMAS: dict[str, type[BaseModel]] = {
    'pdf.get_info': Params, 'pdf.get_page_count': Params, 'pdf.get_outline': Params,
    'pdf.get_metadata': Params, 'pdf.read': Selection, 'pdf.read_page': Page,
    'pdf.read_range': Range, 'pdf.read_region': Region, 'pdf.search': Search,
    'pdf.get_layout': Selection, 'pdf.get_text_blocks': Selection, 'pdf.get_fonts': Selection,
    'pdf.get_annotations': Selection, 'pdf.get_forms': Selection, 'pdf.extract_tables': Tables,
    'pdf.extract_images': Images, 'pdf.extract_formulas': Selection, 'pdf.extract_links': Selection,
    'pdf.render_page': Render, 'pdf.render_region': RenderRegion,
    'pdf.to_markdown': Selection, 'pdf.to_json': Selection, 'pdf.validate': Params,
    'pdf.compare_versions': Compare, 'pdf.visual_diff': Visual, 'pdf.inspect_changes': Compare,
    'pdf.check_overflow': Selection, 'pdf.check_missing_fonts': Selection,
    'pdf.check_rendering': Selection, 'pdf.verify_redaction': Redaction, 'pdf.verify_text': Search,
}


def _size(value):
    return len(json.dumps(value, ensure_ascii=False, allow_nan=False).encode('utf8'))


def _outline(doc):
    items = []
    for bookmark in doc.get_toc():
        if len(items) == 1000:
            return dict(outline=items, truncated=True)
        dest = bookmark.get_dest()
        index = dest.get_index() if dest else None
        items.append(dict(title=bookmark.get_title()[:1024], level=bookmark.level + 1,
                          page=index + 1 if index is not None and index >= 0 else None))
    return dict(outline=items, truncated=False)


def _search(doc, numbers, op, args):
    hits = []
    truncated = False
    for n in numbers:
        with closing(doc[n - 1]) as page, closing(page.get_textpage()) as tp:
            if tp.count_chars() > 100000:
                raise ValueError('output_limit')
            for hit in matches(tp, n, args):
                if len(hits) == args.limit:
                    truncated = True
                    break
                hits.append(hit)
        if truncated:
            break
    result = dict(matches=hits, found=bool(hits), truncated=truncated, scope='native_text')
    if op == 'verify_redaction':
        result.update(residual_text_found=bool(hits), secure_redaction_verified=False)
    return result


def _page(page, n, op, args, reader):
    info = geometry(page, n)
    if isinstance(args, (Render, RenderRegion)):
        image, m = raster(page, args.scale, getattr(args, 'bbox', None))
        return info | png(image) | dict(pdf_to_pixels=m, pixels_to_pdf=inverse(m))
    if op == 'check_rendering':
        image, _ = raster(page, 1)
        return dict(page=n, rendered=True, width=image.width, height=image.height,
                    uniform=all(lo == hi for lo, hi in image.getextrema()))
    if op in ('get_fonts', 'check_missing_fonts'):
        items = fonts(reader.pages[n - 1], n)
        if op == 'get_fonts':
            return dict(fonts=items)
        return dict(unembedded_fonts=[i for i in items if not i['embedded']],
                    missing_fonts=missing_fonts(reader.pages[n - 1], n))
    if op in ('get_annotations', 'get_forms', 'extract_links'):
        items = annotations(reader.pages[n - 1], n)
        if op == 'get_annotations':
            return dict(annotations=items)
        if op == 'get_forms':
            return dict(forms=[i for i in items if i['type'] == 'form_field'])
        return dict(links=[i for i in items if i['type'] == 'link'])
    if op == 'extract_images':
        return dict(images=images(page, n, args.include_data))
    with closing(page.get_textpage()) as tp:
        text = text_of(tp)
        if op in ('read', 'read_range', 'read_page'):
            return info | dict(text=text)
        if op == 'read_region':
            x, y, u, v = args.bbox
            a, b, c, d = info['bbox']
            clipped = [max(x, a), max(y, b), min(u, c), min(v, d)]
            if clipped[0] >= clipped[2] or clipped[1] >= clipped[3]:
                raise ValueError('Region outside page')
            return info | dict(region=clipped, text=tp.get_text_bounded(*clipped).replace('\r\n', '\n'))
        lines = blocks(tp, n)
    if op == 'get_text_blocks':
        return dict(blocks=lines)
    if op == 'extract_formulas':
        return dict(formulas=[i for i in lines if i['type'] == 'formula'])
    if op == 'check_overflow':
        x, y, u, v = info['bbox']
        return dict(overflow=[item for item in lines + images(page, n) if (item['bbox'][0] < x - .1 or item['bbox'][1] < y - .1
                             or item['bbox'][2] > u + .1 or item['bbox'][3] > v + .1)])
    grids = tables(page, n, lines)
    if op == 'to_markdown':
        return dict(page=n, markdown=markdown(lines, grids))
    if op == 'extract_tables':
        return dict(tables=grids)
    elements = lines + images(page, n) + annotations(reader.pages[n - 1], n) + grids
    elements.sort(key=lambda e:(-e['bbox'][3], e['bbox'][0]) if e['bbox'] else (float('inf'), 0))
    for order, item in enumerate(elements, 1):
        item['reading_order'] = order
    return info | dict(text=text, elements=elements)


def _run(data, doc, op, args, info):
    count = len(doc)
    if count != info['page_count']:
        raise ValueError('invalid_pdf')
    if op == 'get_page_count':
        return dict(page_count=count)
    if op == 'get_outline':
        return _outline(doc)
    if op in ('get_info', 'get_metadata'):
        metadata = {k:v[:4096] for k, v in doc.get_metadata_dict().items() if v}
        if op == 'get_metadata':
            return dict(metadata=metadata)
        return info | dict(metadata=metadata, pdf_version=doc.get_version(), tagged=doc.is_tagged(),
                           attachments=doc.count_attachments(), form_type=doc.get_formtype())
    if isinstance(args, Compare):
        return compare(data, doc, args, op)
    page_number = getattr(args, 'page', None)
    start = page_number or args.start_page or 1
    end = page_number or args.end_page or count
    if end > count or start > end:
        raise ValueError('Page outside document')
    numbers = range(start, end + 1)
    if isinstance(args, Search):
        return _search(doc, numbers, op, args)
    if len(numbers) > 64:
        raise ValueError('Select up to 64 pages')
    reader = PdfReader(io.BytesIO(data)) if op in ('get_layout', 'to_json', 'get_fonts', 'check_missing_fonts',
                                                    'get_annotations', 'get_forms', 'extract_links') else None
    results = []
    budget = 8<<20
    for n in numbers:
        with closing(doc[n - 1]) as page:
            row = _page(page, n, op, args, reader)
        budget -= _size(row)
        if budget < 0:
            raise ValueError('output_limit')
        results.append(row)
    if isinstance(args, Page):
        return results[0]
    if op in ('read', 'read_range'):
        return dict(pages=results, text='\n\n'.join(row['text'] for row in results))
    if op == 'to_markdown':
        return dict(markdown='\n\n---\n\n'.join(row['markdown'] for row in results))
    if op in ('get_layout', 'to_json', 'check_rendering'):
        return dict(pages=results)
    if op == 'extract_tables':
        return export([t for row in results for t in row['tables']], args.format)
    return {key: [item for row in results for item in row[key]] for key in results[0]}


def execute(data: bytes, operation: str, params: dict) -> dict:
    model = SCHEMAS.get(operation)
    if model is None:
        raise ValueError('unsupported_operation')
    args = model.model_validate(params)
    if not isinstance(data, bytes) or not data or len(data) > MAX_BYTES:
        raise ValueError('invalid_pdf')
    if operation == 'pdf.validate':
        result = validate(data)
    else:
        info = inspect(data)
        with pdfium.PdfDocument(data) as doc:
            result = _run(data, doc, operation[4:], args, info)
    result['sha256'] = sha256(data).hexdigest()
    if _size(result) > 8<<20:
        raise ValueError('output_limit')
    return result
