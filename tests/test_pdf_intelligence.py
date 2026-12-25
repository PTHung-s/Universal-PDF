"""Generated inputs only. Enable optional integrations with the deployment variables."""
from contextlib import closing
from io import BytesIO
import json

import pikepdf
import pypdfium2 as pdfium
import pytest
from PIL import Image, ImageDraw, ImageFont
from pydantic import ValidationError

from core.pdf import intelligence as intel
from core.pdf.intel_layer import overlay
from core.pdf.intel_ocr import verified


def make_pdf(content=b'', rotation=0, scan=False):
    with pikepdf.new() as doc:
        doc.add_blank_page(page_size=(200, 200))
        page = doc.add_blank_page(page_size=(400, 260))
        page.MediaBox = [10, 20, 410, 280]
        page.CropBox = [30, 40, 390, 260]
        page.Rotate = rotation
        if scan:
            im = Image.new('RGB', (900, 550), 'white')
            draw = ImageDraw.Draw(im)
            draw.text((50, 60), 'HELLO WORLD', fill='black', font=ImageFont.load_default(size=72))
            draw.text((50, 400), 'OMITTED', fill='black', font=ImageFont.load_default(size=65))
            obj = doc.make_stream(im.tobytes())
            obj.update(pikepdf.Dictionary(Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Image,
                                          Width=900, Height=550, ColorSpace=pikepdf.Name.DeviceRGB,
                                          BitsPerComponent=8))
            page.Resources = pikepdf.Dictionary(XObject=pikepdf.Dictionary(Im=obj))
            content = b'q 360 0 0 220 30 40 cm /Im Do Q\n' + content
        page.Resources.Font = pikepdf.Dictionary(F=pikepdf.Dictionary(
            Type=pikepdf.Name.Font, Subtype=pikepdf.Name.Type1, BaseFont=pikepdf.Name.Helvetica))
        page.Contents = doc.make_stream(content)
        out = BytesIO()
        doc.save(out)
        return out.getvalue()


def inspect_page(data):
    with closing(pdfium.PdfDocument(data)) as doc, closing(doc[1]) as page:
        assert len(doc) == 2
        with closing(page.get_textpage()) as text, closing(page.render()) as bitmap:
            return text.get_text_bounded(), bitmap.to_pil().tobytes()


@pytest.mark.parametrize('model', [intel.OCR, intel.Searchable, intel.Complex])
def test_validation(model):
    for params in [{'page': 0}, {'page': True}, {'page': 1, 'url': 'remote'},
                   {'page': 1, 'bbox': [1, 2, 0, 3]}, {'page': 1, 'bbox': [0, 0, 1, float('inf')]}]:
        with pytest.raises(ValidationError):
            model.model_validate(params)
    assert model.model_json_schema()['additionalProperties'] is False


def test_unavailable(tmp_path, monkeypatch):
    import runpy
    from core.pdf.intel_ocr import _DET, _FILES
    assert not verified(tmp_path)
    path = tmp_path / _DET
    path.parent.mkdir()
    with path.open('wb') as stream:
        stream.truncate(_FILES[_DET][0])
    assert not verified(tmp_path)
    monkeypatch.setenv('PDF_OCR_MODEL_DIR', str(tmp_path))
    monkeypatch.delenv('PDF_INTEL_LAYOUT', raising=False)
    disabled = runpy.run_path(intel.__file__, run_name='core.pdf.disabled_intelligence')
    assert disabled['SCHEMAS'] == disabled['WRITE_SCHEMAS'] == {}
    with pytest.raises(ValueError, match='unsupported_operation'):
        disabled['execute'](b'', 'pdf.ocr', {'page': 1})


def test_preflight(monkeypatch):
    monkeypatch.setitem(intel.WRITE_SCHEMAS, 'pdf.make_searchable', intel.Searchable)
    original = make_pdf()
    with pytest.raises(ValueError, match='page outside'):
        intel.execute(original, 'pdf.make_searchable', {'page': 3})
    with pikepdf.open(BytesIO(original)) as doc:
        doc.Root.Sig = doc.make_indirect(pikepdf.Dictionary(ByteRange=[0, 1, 2, 3]))
        signed = BytesIO()
        doc.save(signed)
    with pytest.raises(ValueError, match='signed_pdf'):
        intel.execute(signed.getvalue(), 'pdf.make_searchable', {'page': 2})
    with pytest.raises(ValueError, match='region outside'):
        intel.execute(original, 'pdf.make_searchable', {'page': 2, 'bbox': [0, 0, 1, 1]})


@pytest.mark.parametrize('rotation', [0, 90, 180, 270])
def test_invisible_unicode(rotation):
    original = make_pdf(rotation=rotation, scan=True)
    word = 'Tiếng Việt (ABC)'
    out = overlay(original, dict(page=2, rotation=rotation, elements=[dict(text=word, bbox=[60, 80, 230, 120])]))
    text, pixels = inspect_page(out)
    assert word in text
    assert pixels == inspect_page(original)[1]
    with pikepdf.open(BytesIO(out)) as doc:
        assert not doc.check_pdf_syntax()
        assert doc.pages[1].Rotate == rotation


@pytest.mark.parametrize('rotation', [0, 90, 180, 270])
def test_scan_body_geometry(rotation):
    from core.pdf.intelligence_hybrid import _body
    from core.pdf.read_geometry import geometry, transform_box
    with closing(pdfium.PdfDocument(make_pdf(rotation=rotation, scan=True))) as doc, closing(doc[1]) as page:
        info = geometry(page, 2)
        w, h = page.get_size()
        footer = transform_box([20, h - 15, 90, h - 5], info['view_to_pdf'])
        region = _body(page, 2, [{'bbox': footer}], None)
        assert transform_box(region, info['pdf_to_view']) == pytest.approx([0, 0, w, h - 17])
        assert _body(page, 2, [{'bbox': footer}], footer) is None
        assert _body(page, 2, [{'bbox': [100, 110, 180, 125]}], None) is None


def test_native_footer_alone_skips_inference():
    from core.pdf.intelligence_hybrid import missing_text
    data = make_pdf(b'BT /F 12 Tf 160 47 Td (Page 27) Tj ET')
    assert missing_text(data, None, 2) is None


@pytest.mark.skipif('pdf.ocr' not in intel.SCHEMAS, reason='local model files not configured')
def test_scan_with_native_footer():
    from core.pdf.worker import index_pages
    data = make_pdf(b'BT /F 12 Tf 160 47 Td (Page 27) Tj ET', scan=True)
    commands = [{'operation': 'pdf.get_text_blocks', 'params': {'page': 2}}]
    row, = index_pages(data, commands)['pages']
    assert row['source'] == 'hybrid'
    text = '\n'.join(chunk[2] for chunk in row['chunks'])
    assert 'HELLO' in text.upper() and text.count('27') == 1
    assert row['chunks'][0][0].startswith('p2-ocr-') and row['chunks'][0][1][1] > 180
    assert row['chunks'][-1][2] == 'Page 27' and row['chunks'][-1][1][1] < 60
    report, = intel.execute(data, 'pdf.ocr_pages', {'pages': [2]})['pages']
    assert report['status'] == 'recognized' and 'HELLO' in report['text'].upper() and '27' not in report['text']
    out = intel.execute(data, 'pdf.make_searchable', {'page': 2})
    text, pixels = inspect_page(out)
    assert pixels == inspect_page(data)[1] and text.count('27') == 1 and 'HELLO' in text.upper()
    with pytest.raises(ValueError, match='already'):
        intel.execute(out, 'pdf.make_searchable', {'page': 2})


@pytest.mark.skipif('pdf.ocr' not in intel.SCHEMAS, reason='local model files not configured')
def test_real_ocr():
    from core.pdf.worker import context
    original = make_pdf(scan=True)
    row = context(original, [{'operation': 'pdf.get_text_blocks', 'params': {'page': 2}}])['pages'][0]
    assert row['source'] == 'ocr' and 'HELLO' in row['text'].upper() and row['boxes']
    args = {'page': 2, 'bbox': [35, 180, 370, 255]}
    result = intel.execute(original, 'pdf.ocr', args)
    json.dumps(result, allow_nan=False)
    assert 'HELLO' in result['text'].upper() and 'OMITTED' not in result['text']
    line = result['elements'][0]
    assert 35 <= line['bbox'][0] < 75 and 180 <= line['bbox'][1] < 235
    assert .5 <= line['confidence'] <= 1 and line['page'] == 2
    out = intel.execute(original, 'pdf.make_searchable', args)
    text, pixels = inspect_page(out)
    assert 'HELLO' in text.upper() and pixels == inspect_page(original)[1]
    with pytest.raises(ValueError, match='already'):
        intel.execute(out, 'pdf.make_searchable', args)


@pytest.mark.skipif('pdf.extract_complex' not in intel.SCHEMAS, reason='optional layout disabled')
@pytest.mark.parametrize('rotation', [0, 90, 180, 270])
def test_table(rotation):
    data = make_pdf(b'50 60 200 100 re 150 60 m 150 160 l 50 110 m 250 110 l S '
                    b'BT /F 12 Tf 60 135 Td (Alpha) Tj 100 0 Td (Beta) Tj ET', rotation)
    result = intel.execute(data, 'pdf.extract_complex', {'page': 2, 'bbox': [40, 50, 270, 170]})
    json.dumps(result, allow_nan=False)
    table, = result['elements']
    assert table['bbox'] == pytest.approx([50, 60, 250, 160])
    assert table['page'] == 2 and table['type'] == 'table'
    if not rotation:
        assert table['rows'][0] == ['Alpha', 'Beta']
        assert table['cell_bboxes'][0][0] == pytest.approx([50, 110, 150, 160])


@pytest.mark.skipif('pdf.extract_complex' not in intel.SCHEMAS, reason='optional layout disabled')
def test_column_order():
    data = make_pdf(b'BT /F 12 Tf 60 210 Td (One) Tj 160 0 Td (Three) Tj '
                    b'-160 -20 Td (Two) Tj 160 0 Td (Four) Tj ET')
    result = intel.execute(data, 'pdf.extract_complex', {'page': 2})
    assert [e['text'] for e in result['elements']] == ['One', 'Two', 'Three', 'Four']
