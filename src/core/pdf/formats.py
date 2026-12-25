"""Read-only exports and inspection for the single-job PDF worker."""

from base64 import b64encode
from contextlib import closing
from hashlib import sha256
from typing import Literal

import pypdfium2 as pdfium
from pydantic import BaseModel

from .format_office import docx, pptx
from .format_publication import epub, html, rtf
from .read_geometry import raster
from .read_verify import text_of
from .reading import Selection
from .worker import inspect

MAX_OUTPUT = 10 << 20
MIMES = {
    'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'epub': 'application/epub+zip',
    'html': 'text/html',
    'rtf': 'application/rtf',
}


class Export(Selection):
    """Choose a file format for a bounded range of PDF pages."""
    format: Literal['docx', 'pptx', 'epub', 'html', 'rtf']


class Word(Selection):
    """Export native text to editable DOCX with page breaks. No OCR or layout reconstruction."""


class Slides(Selection):
    """Export a PPTX with one rendered image per slide. Text is rasterized."""


class Book(Selection):
    """Export native text to EPUB 3 with page navigation. No OCR."""


class Web(Selection):
    """Export native text to static HTML without scripts, links or external assets."""


class Blank(Selection):
    """Find visually white page candidates for manual review. Hidden content may exist."""


SCHEMAS: dict[str, type[BaseModel]] = {
    'pdf.export': Export,
    'pdf.to_rtf': Selection,
    'pdf.to_docx': Word,
    'pdf.to_pptx': Slides,
    'pdf.to_epub': Book,
    'pdf.to_html': Web,
    'pdf.detect_blank_pages': Blank,
    'pdf.get_page_labels': Selection,
}


def _text(doc, numbers):
    pages = []
    budget = MAX_OUTPUT
    for n in numbers:
        with closing(doc[n - 1]) as page, closing(page.get_textpage()) as tp:
            text = text_of(tp)
        budget -= len(text.encode('utf-8'))
        if budget < 0:
            raise ValueError('output_limit')
        pages.append((n, text))
    return pages


def _blanks(doc, numbers):
    blank = []
    for n in numbers:
        with closing(doc[n - 1]) as page:
            image, _ = raster(page, min(1, 1024 / max(page.get_size())))
            if all(lo == 255 for lo, _ in image.getextrema()):
                blank.append(n)
    return {'blank_pages': blank, 'scope': 'visual_candidates', 'pages_checked': len(numbers)}


def execute(data: bytes, operation: str, params: dict) -> dict:
    schema = SCHEMAS.get(operation)
    if schema is None:
        raise ValueError('unsupported_operation')
    args = schema.model_validate(params)
    if not isinstance(data, bytes):
        raise ValueError('invalid_pdf')
    count = inspect(data)['page_count']
    start = args.page or args.start_page or 1
    end = args.page or args.end_page or count
    if not start <= end <= count:
        raise ValueError('Page outside document')
    numbers = range(start, end + 1)
    if len(numbers) > 64:
        raise ValueError('page_limit')
    digest = sha256(data).hexdigest()
    with pdfium.PdfDocument(data) as doc:
        if len(doc) != count:
            raise ValueError('invalid_pdf')
        if operation == 'pdf.get_page_labels':
            labels = []
            for n in numbers:
                label = doc.get_page_label(n - 1) or str(n)
                if len(label) > 1024:
                    raise ValueError('output_limit')
                labels.append({'page': n, 'label': label})
            return {'pages': labels, 'sha256': digest}
        if operation == 'pdf.detect_blank_pages':
            return _blanks(doc, numbers) | {'sha256': digest}
        ext = args.format if isinstance(args, Export) else operation.removeprefix('pdf.to_')
        if ext == 'pptx':
            payload = pptx(doc, numbers, MAX_OUTPUT)
        else:
            pages = _text(doc, numbers)
            payload = rtf(pages, MAX_OUTPUT) if ext == 'rtf' else {'docx': docx, 'html': html, 'epub': epub}[ext](pages)
    if len(payload) > MAX_OUTPUT:
        raise ValueError('output_limit')
    return {
        'filename': f'document.{ext}', 'mime': MIMES[ext],
        'base64': b64encode(payload).decode('ascii'), 'sha256': digest,
    }
