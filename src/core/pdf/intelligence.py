"""Local-only optional PDF tools. No native model imports during discovery."""
import os
from importlib.metadata import PackageNotFoundError, version
from importlib.util import find_spec
from pathlib import Path

from pydantic import BaseModel, Field

from .engine_models import Box, PageNumber, Pages, Params
from .intel_ocr import verified


class Selection(Params):
    page: PageNumber
    bbox: Box | None = None


class OCR(Selection):
    """Recognize horizontal Latin text locally on one displayed page or region."""
    min_confidence: float = Field(default=0.5, ge=0, le=1)


class Searchable(OCR):
    """Add invisible OCR to a scan, preserving native margin text and other pages."""


class OCRPages(Pages):
    pages: list[PageNumber] = Field(min_length=1, max_length=8)
    min_confidence: float = Field(default=0.5, ge=0, le=1)


class SearchablePages(OCRPages):
    """Add invisible OCR to 1–8 selected pages. Skip native body text and empty results."""


class Complex(Selection):
    """Extract ruled tables with cell geometry and column-ordered native text."""


def _available(pins, modules):
    try:
        return all(version(k) == v for k, v in pins.items()) and all(find_spec(m) for m in modules)
    except (PackageNotFoundError, ImportError, ValueError, OSError):
        return False


SCHEMAS: dict[str, type[BaseModel]] = {}
WRITE_SCHEMAS: dict[str, type[BaseModel]] = {}
_ROOT = Path(os.environ.get('PDF_OCR_MODEL_DIR', ''))
if os.environ.get('PDF_INTEL_LAYOUT') == '1' and _available(
    {'pdfplumber': '0.11.10', 'pdfminer.six': '20260107'},
    ('pdfplumber', 'pdfminer', 'cryptography', 'charset_normalizer', 'PIL', 'pypdfium2', 'pikepdf'),
):
    SCHEMAS['pdf.extract_complex'] = Complex
if _ROOT.is_absolute() and verified(_ROOT) and _available(
    {'onnxruntime': '1.29.0'}, ('onnxruntime', 'numpy', 'yaml', 'flatbuffers', 'packaging', 'PIL', 'pypdfium2', 'pikepdf'),
):
    SCHEMAS['pdf.ocr'] = OCR
    WRITE_SCHEMAS['pdf.make_searchable'] = Searchable
    SCHEMAS['pdf.ocr_pages'] = OCRPages
    WRITE_SCHEMAS['pdf.make_searchable_pages'] = SearchablePages


def execute(data: bytes, operation: str, params: dict) -> dict | bytes:
    model = SCHEMAS.get(operation) or WRITE_SCHEMAS.get(operation)
    if model is None:
        raise ValueError('unsupported_operation')
    args = model.model_validate(params)
    from .worker import inspect
    info = inspect(data)
    batch = isinstance(args, OCRPages)
    pages = args.pages if batch else [args.page]
    if max(pages) > info['page_count']:
        raise ValueError('page outside document')
    if isinstance(args, Complex):
        from .intel_layout import extract
        return extract(data, args.page, args.bbox)
    write = operation in WRITE_SCHEMAS
    if write and info['signed']:
        raise ValueError('signed_pdf')
    from .intel_ocr import Models, recognize
    from .intelligence_hybrid import missing_text
    models = Models(_ROOT)
    if not batch:
        if not write:
            return recognize(data, models, args.page, args.bbox, args.min_confidence, False)
        result = missing_text(data, models, args.page, args.bbox, args.min_confidence)
        if result is None:
            raise ValueError('page already contains text')
        layers = [result]
    else:
        layers, report = [], []
        for number in pages:
            result = missing_text(data, models, number, minimum=args.min_confidence)
            if result is None:
                report.append(dict(page=number, status='existing_text', text=''))
            elif not result['elements']:
                report.append(dict(page=number, status='no_text', text=''))
            else:
                report.append(dict(page=number, status='recognized', text=result['text']))
                layers.append(result)
        if not write:
            return {'pages': report}
    from .intel_layer import overlay
    return overlay(data, *layers)
