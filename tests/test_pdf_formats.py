"""In-memory generated PDFs and independent checks of output packages."""

import posixpath
from base64 import b64decode
from io import BytesIO
from xml.etree import ElementTree as ET
from zipfile import ZIP_STORED, ZipFile

import pytest
from core.pdf import formats
from fpdf import FPDF
from PIL import Image
from pypdf import PdfWriter


@pytest.fixture
def data():
    pdf = FPDF(unit='pt', format=(200, 300))
    pdf.set_font('Helvetica', size=12)
    pdf.add_page()
    pdf.text(10, 40, '<script>alert(1)</script> & A')
    pdf.add_page(orientation='L')
    pdf.rect(20, 10, 10, 10, 'F')
    pdf.add_page()
    return bytes(pdf.output())


def download(data, ext, **params):
    result = formats.execute(data, f'pdf.to_{ext}', params)
    assert result['filename'] == f'document.{ext}'
    assert result['mime'] == formats.MIMES[ext]
    return b64decode(result['base64'], validate=True)


def package(data, ext, **params):
    archive = ZipFile(BytesIO(download(data, ext, **params)))
    assert archive.testzip() is None
    for name in archive.namelist():
        if name.endswith(('.rels', '.xml', '.xhtml', '.opf')):
            root = ET.fromstring(archive.read(name))
            if name.endswith('.rels'):
                base = posixpath.dirname(posixpath.dirname(name))
                for rel in root:
                    assert 'TargetMode' not in rel.attrib
                    assert posixpath.normpath(posixpath.join(base, rel.attrib['Target'])) in archive.namelist()
    return archive


def test_static_html(data):
    markup = download(data, 'html', page=1).decode()
    assert '&lt;script&gt;alert(1)&lt;/script&gt; &amp; A' in markup
    assert '<script' not in markup and 'Page 2' not in markup
    assert "default-src 'none'" in markup


def test_docx(data):
    with package(data, 'docx') as archive:
        root = ET.fromstring(archive.read('word/document.xml'))
        assert len(root.findall('.//{*}pageBreakBefore')) == 2
        assert root.find('.//{*}t').text == '<script>alert(1)</script> & A'


def test_epub(data):
    with package(data, 'epub', start_page=1, end_page=2) as archive:
        first = archive.infolist()[0]
        assert first.filename == 'mimetype' and first.compress_type == ZIP_STORED
        assert archive.read(first) == b'application/epub+zip'
        root = ET.fromstring(archive.read('book.opf'))
        assert [node.attrib['idref'] for node in root.find('{*}spine')] == ['p1', 'p2']
        for item in root.find('{*}manifest'):
            assert item.attrib['href'] in archive.namelist()
        assert ET.fromstring(archive.read('p1.xhtml')).find('.//{*}p').text == '<script>alert(1)</script> & A'


def test_slides(data):
    with package(data, 'pptx') as archive:
        root = ET.fromstring(archive.read('ppt/presentation.xml'))
        assert len(root.findall('.//{*}sldId')) == 3
        for i, size in enumerate([(400, 600), (600, 400), (400, 600)], 1):
            image = Image.open(BytesIO(archive.read(f'ppt/media/page{i}.png')))
            assert image.size == size
            assert (image.getextrema()[0][0] == 255) == (i == 3)
            slide = ET.fromstring(archive.read(f'ppt/slides/slide{i}.xml'))
            dims = slide.find('.//{*}xfrm/{*}ext').attrib
            assert int(dims['cx']) / int(dims['cy']) == pytest.approx(size[0] / size[1])


def test_inspections(data):
    result = formats.execute(data, 'pdf.detect_blank_pages', {})
    assert result['blank_pages'] == [3] and result['pages_checked'] == 3
    assert formats.execute(data, 'pdf.get_page_labels', {'page': 2})['pages'] == [{'page': 2, 'label': '2'}]
    writer = PdfWriter(clone_from=BytesIO(data))
    writer.set_page_label(0, 2, style='/r', prefix='intro-')
    stream = BytesIO()
    writer.write(stream)
    labels = formats.execute(stream.getvalue(), 'pdf.get_page_labels', {})['pages']
    assert [row['label'] for row in labels] == ['intro-i', 'intro-ii', 'intro-iii']


@pytest.mark.parametrize('op', formats.SCHEMAS)
def test_validation(data, op):
    assert formats.SCHEMAS[op].model_json_schema()['additionalProperties'] is False
    valid = {'format': 'rtf'} if op == 'pdf.export' else {}
    for params in [{'file': 'unsafe'}, {'page': True}, {'page': 4}, {'page': 1, 'start_page': 1}]:
        with pytest.raises(ValueError):
            formats.execute(data, op, valid | params)
    with pytest.raises(ValueError, match='invalid_pdf'):
        formats.execute(b'bad', op, valid)


@pytest.mark.parametrize('ext', formats.MIMES)
def test_limits(data, monkeypatch, ext):
    monkeypatch.setattr(formats, 'MAX_OUTPUT', 32)
    with pytest.raises(ValueError, match='output_limit'):
        download(data, ext)


def test_rtf_text_safety_and_unicode(data):
    from core.pdf.format_publication import rtf
    encoded = rtf([(1, '{\\object}\nĐ😀'), (2, 'ok')], 1024)
    assert encoded == br'{\rtf1\ansi\uc1 \{\\object\}\par \u272?\u-10179?\u-8704?\page ok}'
    with pytest.raises(ValueError, match='output_limit'):
        rtf([(1, 'Đ' * 100)], 50)
    for ext, mime in formats.MIMES.items():
        result = formats.execute(data, 'pdf.export', {'format': ext, 'page': 1})
        assert result['mime'] == mime and result['filename'] == f'document.{ext}'
        payload = b64decode(result['base64'], validate=True)
        if ext == 'rtf':
            assert payload.startswith(br'{\rtf1') and b'alert(1)' in payload and br'\page ' not in payload
        elif ext != 'html':
            assert ZipFile(BytesIO(payload)).testzip() is None
