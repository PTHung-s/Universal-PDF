"""Opt-in local Docling Parse extraction. Import native code only inside a job."""
from hashlib import sha256
from io import BytesIO
from math import isclose
import os

from .contracts import BOX, INDEX, TEXT, array, const, obj, result
from .engine_models import PageNumber, Params
from .intel_layout import _ordered
from .intelligence import _available
from .read_geometry import geometry, transform_box
from .worker import inspect


class DoclingPage(Params):
    page: PageNumber


_NAME = 'pdf.extract_docling'
_ENGINE = 'docling-parse'
_MAX_LINES = 5000
_MAX_IMAGES = 256
_MAX_TEXT = 50000
SCHEMAS = {}
if os.environ.get('PDF_INTEL_DOCLING') == '1' and _available(
    {_ENGINE: '7.29.1', 'docling-core': '2.110.0'},
    ('docling_parse', 'docling_core', 'pikepdf', 'pypdfium2', 'PIL', 'numpy', 'pandas'),
):
    SCHEMAS[_NAME] = DoclingPage

_ELEMENT = obj(page=INDEX, element_id=TEXT, source=const(_ENGINE), reading_order=INDEX,
               type={'enum': ['line', 'image']}, text={'type': ['string', 'null']}, bbox=BOX)
CONTRACTS = {
    _NAME: ('Extract native lines and bitmap locations with local Docling Parse in estimated reading order.',
            result(engine=const(_ENGINE), page=INDEX, bbox=BOX, text=TEXT, elements=array(_ELEMENT))),
}


def _decode(data, number):
    from docling_parse.pdf_parser import ContentConfig, ContentLevel, DecodeConfig, DoclingPdfParser
    content = ContentConfig(char_cells_content_level=ContentLevel.SKIP, word_cells_content_level=ContentLevel.SKIP,
                            shapes_content_level=ContentLevel.SKIP, include_bitmap_bytes=False)
    limits = DecodeConfig(max_num_lines=_MAX_LINES + 1, max_num_bitmaps=_MAX_IMAGES + 1)
    doc = DoclingPdfParser().load(BytesIO(data), lazy=True, content_config=content, decode_config=limits)
    try:
        return doc.get_page(number)
    finally:
        doc.unload()


def execute(data: bytes, operation: str, params: dict) -> dict:
    if operation not in SCHEMAS:
        raise ValueError('unsupported_operation')
    number = DoclingPage.model_validate(params).page
    if number > inspect(data)['page_count']:
        raise ValueError('page outside document')
    import pypdfium2 as pdfium
    with pdfium.PdfDocument(data) as doc:
        geo = geometry(doc[number - 1], number)
    page = _decode(data, number)
    lines, images = page.textline_cells, page.bitmap_resources
    if len(lines) > _MAX_LINES or len(images) > _MAX_IMAGES or sum(len(line.text) for line in lines) > _MAX_TEXT:
        raise ValueError('output_limit')

    # Docling returns rotated, crop-relative bottom-left coordinates. Order in display
    # space, then restore absolute unrotated PDF coordinates for the workspace.
    _, _, width, height = transform_box(geo['bbox'], geo['pdf_to_view'])
    if not (isclose(page.dimension.width, width, abs_tol=0.01) and
            isclose(page.dimension.height, height, abs_tol=0.01)):
        raise ValueError('inconsistent page geometry')
    items = []
    for kind, cells in [('line', lines), ('image', images)]:
        for cell in cells:
            bounds = transform_box(cell.rect.to_bounding_box().as_tuple(), (1, 0, 0, -1, 0, height))
            x, y, r, b = bounds
            clipped = [max(0, x), max(0, y), min(width, r), min(height, b)]
            if clipped[0] < clipped[2] and clipped[1] < clipped[3]:
                items.append(dict(type=kind, bbox=clipped, text=cell.text if kind == 'line' else None))
    elements = _ordered(items)
    for index, item in enumerate(elements, 1):
        item.update(page=number, source=_ENGINE, reading_order=index, element_id=f'p{number}-docling-{index}',
                    bbox=transform_box(item['bbox'], geo['view_to_pdf']))
    text = '\n'.join(item['text'] for item in elements if item['text'])
    return dict(engine=_ENGINE, sha256=sha256(data).hexdigest(), page=number,
                bbox=geo['bbox'], elements=elements, text=text)
