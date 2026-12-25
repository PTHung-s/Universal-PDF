"""Batch OCR validation and real isolated worker tests on generated mixed PDFs."""
from contextlib import closing
from io import BytesIO
import json
import subprocess
import sys

import pikepdf
import pypdfium2 as pdfium
import pytest
from pydantic import ValidationError

from core.pdf import intelligence as intel, worker
from test_pdf_intelligence import make_pdf


@pytest.mark.parametrize('model', [intel.OCRPages, intel.SearchablePages])
def test_page_selection(model):
    assert model.model_validate({'pages': list(range(1, 9))}).min_confidence == .5
    for params in [{'pages': pages} for pages in ([], [1, 1], [True], [0], list(range(1, 10)))] + [
            {'pages': [1], 'min_confidence': 1.1}, {'pages': [1], 'bbox': [0, 0, 10, 10]}]:
        with pytest.raises(ValidationError):
            model.model_validate(params)


def test_batch_preflight(monkeypatch):
    name = 'pdf.make_searchable_pages'
    monkeypatch.setitem(intel.WRITE_SCHEMAS, name, intel.SearchablePages)
    data = make_pdf(b'BT /F 12 Tf 60 135 Td (Native) Tj ET')
    with pytest.raises(ValueError, match='page outside'):
        intel.execute(data, name, {'pages': [1, 3]})
    with pytest.raises(ValueError, match='no OCR text'):
        intel.execute(data, name, {'pages': [2]})
    with pikepdf.open(BytesIO(data)) as doc:
        doc.Root.Sig = doc.make_indirect(pikepdf.Dictionary(ByteRange=[0, 1, 2, 3]))
        out = BytesIO()
        doc.save(out)
    with pytest.raises(ValueError, match='signed_pdf'):
        intel.execute(out.getvalue(), name, {'pages': [1]})


def _snapshot(data):
    with closing(pdfium.PdfDocument(data)) as doc:
        for index in range(len(doc)):
            with closing(doc[index]) as page, closing(page.get_textpage()) as text, closing(page.render()) as render:
                yield text.get_text_bounded(), render.to_pil().tobytes()


@pytest.mark.skipif('pdf.ocr_pages' not in intel.SCHEMAS, reason='local model files not configured')
def test_mixed_pages_worker():
    native = make_pdf(b'BT /F 12 Tf 60 135 Td (Native) Tj ET')
    with pikepdf.open(BytesIO(native)) as doc, pikepdf.open(BytesIO(make_pdf(scan=True))) as scan:
        for _ in range(3):
            doc.pages.append(scan.pages[1])
        out = BytesIO()
        doc.save(out)
    data = out.getvalue()
    params = {'pages': [4, 2, 1, 3]}

    def run(kind, operation):
        job = {'kind': kind, 'commands': [{'operation': operation, 'params': params}]}
        payload = json.dumps(job).encode() + b'\n' + data
        return subprocess.run([sys.executable, '-I', worker.__file__], input=payload,
                              capture_output=True, check=True, timeout=50).stdout

    report = run('read', 'pdf.ocr_pages')
    assert report.startswith(b'J'), report[:60]
    rows = json.loads(report[1:])['pages']
    assert [(r['page'], r['status']) for r in rows] == [
        (4, 'recognized'), (2, 'existing_text'), (1, 'no_text'), (3, 'recognized')]
    assert 'HELLO' in rows[0]['text'].upper() and rows[1]['text'] == rows[2]['text'] == ''
    result = run('preview', 'pdf.make_searchable_pages')
    assert result.startswith(b'P%PDF-'), result[:60]
    before, after = list(_snapshot(data)), list(_snapshot(result[1:]))
    assert [pixels for _, pixels in before] == [pixels for _, pixels in after]
    assert before[:2] == after[:2] and before[4] == after[4]
    assert all('HELLO' in text.upper() for text, _ in after[2:4])
    with pytest.raises(ValueError, match='no OCR text'):
        intel.execute(result[1:], 'pdf.make_searchable_pages', {'pages': [2, 3, 4]})
