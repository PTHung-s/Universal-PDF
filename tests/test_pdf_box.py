"""Only in-memory fixtures. Run after pdfbox/install.py."""
import base64
import io
from concurrent.futures import ThreadPoolExecutor

import pytest
from PIL import Image
from pydantic import ValidationError
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ArrayObject, ByteStringObject, DictionaryObject, NameObject, NumberObject, TextStringObject

from core.pdf import box

pytestmark = pytest.mark.skipif(not box.SCHEMAS, reason="Install local PDFBox first")
PLACE = {"page": 1, "bbox": [25, 35, 260, 85]}


def fixture(*, signed=False, encrypted=False):
    writer = PdfWriter()
    page = writer.add_blank_page(400, 600)
    page.cropbox.lower_left = (20, 30)
    page.rotate(90)
    writer.add_blank_page(400, 600)
    if signed:
        sig = DictionaryObject({
            NameObject("/Type"): NameObject("/Sig"),
            NameObject("/ByteRange"): ArrayObject(map(NumberObject, [0, 12, 40, 50])),
            NameObject("/Contents"): ByteStringObject(b"synthetic"),
        })
        field = DictionaryObject({NameObject("/FT"): NameObject("/Sig"), NameObject("/T"): TextStringObject("test"),
                                  NameObject("/V"): writer._add_object(sig)})
        writer.root_object[NameObject("/AcroForm")] = DictionaryObject({
            NameObject("/Fields"): ArrayObject([writer._add_object(field)])})
    if encrypted:
        writer.encrypt("test")
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def pages(data):
    return PdfReader(io.BytesIO(data), strict=True).pages


def insert(text):
    return box.execute(fixture(), "pdf.insert_text", {**PLACE, "text": text})


def test_real_unicode_replacement_and_persistence():
    data = insert("Xin chào Việt Nam")
    proc = box._worker
    assert pages(data)[0].extract_text() == "Xin chào Việt Nam"
    args = dict(page=1, old_text="Xin chào Việt Nam", new_text="Hà Nội")
    changed = box.execute(data, "pdf.replace_text", args)
    assert pages(changed)[0].extract_text() == "Hà Nội"
    assert pages(changed)[1].extract_text() == ""
    assert box._worker is proc and proc.poll() is None
    for bad in [dict(old_text="Xin"), dict(new_text="W" * 80)]:
        with pytest.raises(ValueError):
            box.execute(data, "pdf.replace_text", args | bad)
    duplicate = box.execute(data, "pdf.insert_text", {**PLACE, "text": args["old_text"]})
    with pytest.raises(ValueError):
        box.execute(duplicate, "pdf.replace_text", args)


def test_image_link_and_transform():
    buf = io.BytesIO()
    Image.new("RGBA", (16, 18), (255, 20, 40, 128)).save(buf, "PNG")
    data = box.execute(fixture(), "pdf.insert_image", {**PLACE, "image_base64": base64.b64encode(buf.getvalue()).decode()})
    p = pages(data)[0]
    assert p.images[0].image.size == (16, 18)
    assert b"235 0 0 50 25 35 cm" in p.get_contents().get_data()
    data = box.execute(data, "pdf.transform_content", {"page": 1, "dx": 4, "scale": 0.5})
    assert b"0.5 0 0 0.5 4 0 cm" in pages(data)[0].get_contents().get_data()
    data = box.execute(data, "pdf.insert_link", {**PLACE, "url": "https://example.org/"})
    data = box.execute(data, "pdf.insert_link", {**PLACE, "target_page": 2})
    links = pages(data)[0]["/Annots"]
    assert links[0].get_object()["/A"]["/URI"] == "https://example.org/"
    assert links[1].get_object()["/Rect"] == PLACE["bbox"]
    assert links[1].get_object()["/Dest"][1] == "/Fit"
    with pytest.raises(ValueError):
        box.execute(data, "pdf.transform_content", {"page": 1, "dx": 4})


def test_selected_pages_and_order():
    data = box.execute(fixture(), "pdf.add_watermark", {"text": "DRAFT", "pages": [2]})
    data = box.execute(data, "pdf.add_page_numbers", {"prefix": "Trang ", "start": 7, "pages": [2, 1]})
    first, second = pages(data)
    assert first.extract_text() == "Trang 8"
    assert "DRAFT" in second.extract_text() and "Trang 7" in second.extract_text()


def test_inspection_and_guards():
    assert box.inspect_signatures(fixture()) == {"verified": False, "signatures": []}
    signed = fixture(signed=True)
    assert box.inspect_signatures(signed)["signatures"] == [{"byte_range": [0, 12, 40, 50]}]
    for data in [signed, fixture(encrypted=True), b"%PDF-broken", b"bad"]:
        with pytest.raises(ValueError):
            box.execute(data, "pdf.add_page_numbers", {})
    for extra in [{"page": 0}, {"bbox": [20, 20, 10, 50]}, {"path": "x"}, {"font_size": float("nan")}]:
        with pytest.raises(ValidationError):
            box.execute(fixture(), "pdf.insert_text", {**PLACE, "text": "A", **extra})
    with pytest.raises(ValidationError):
        box.execute(fixture(), "pdf.insert_link", {**PLACE, "url": "file:///x"})
    with pytest.raises(ValueError):
        box.execute(fixture(), "pdf.insert_text", {**PLACE, "bbox": [0, 0, 100, 100], "text": "A"})
    assert all(schema.model_json_schema()["additionalProperties"] is False for schema in box.SCHEMAS.values())


def test_restart_and_concurrency():
    insert("warmup")
    box._worker.kill()
    box._worker.wait(timeout=5)
    labels = ["alpha", "beta", "gamma", "delta"]
    with ThreadPoolExecutor(4) as pool:
        assert [pages(data)[0].extract_text() for data in pool.map(insert, labels)] == labels


def standard_text(stream):
    from pypdf.generic import DecodedStreamObject

    writer = PdfWriter()
    page = writer.add_blank_page(300, 200)
    font = DictionaryObject({NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"),
                             NameObject("/BaseFont"): NameObject("/Helvetica")})
    page[NameObject("/Resources")] = DictionaryObject({
        NameObject("/Font"): DictionaryObject({NameObject("/F1"): writer._add_object(font)})})
    content = DecodedStreamObject()
    content.set_data(stream)
    page[NameObject("/Contents")] = writer._add_object(content)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def test_standard_font_replacement_and_render():
    import pypdfium2 as pdfium

    original = standard_text(b"BT /F1 18 Tf 10 80 Td (Previous label) Tj ET")
    data = box.execute(original, "pdf.replace_text", dict(page=1, old_text="Previous label", new_text="New"))
    assert b"Previous" not in pages(data)[0].get_contents().get_data()
    with pdfium.PdfDocument(data) as doc:
        page = doc[0]
        assert page.get_textpage().get_text_bounded() == "New"
        assert page.render().to_pil().convert("L").getextrema()[0] < 100


def test_missing_build_and_timeout(monkeypatch):
    with monkeypatch.context() as patch:
        patch.setattr(box, "_BUILD", box._BUILD / "missing")
        assert not box._command()
    box._stop()
    with monkeypatch.context() as patch:
        patch.setattr(box, "_TIMEOUT", 0.001)
        with pytest.raises(RuntimeError):
            insert("deadline")
    assert pages(insert("recovered"))[0].extract_text() == "recovered"



def rendered_changes(original, changed):
    import pypdfium2 as pdfium
    from PIL import ImageChops

    def render(data):
        with pdfium.PdfDocument(data) as doc:
            return doc[0].render(scale=2).to_pil().convert('L')

    diff = ImageChops.difference(render(original), render(changed))
    assert diff.getbbox() is not None
    return tuple(coord / 2 for coord in diff.getbbox())


def test_substring_repeated_placements_and_following_text():
    original = standard_text(b'BT /F1 18 Tf 10 80 Td (Wide Wide tail) Tj ( end) Tj ET '
                             b'BT /F1 18 Tf 10 150 Td [(head ) -150 (Wide tail)] TJ ET')
    args = dict(page=1, old_text='Wide', new_text='X')
    for extra in [{}, {'occurrence': 4}, {'occurrence': 0}, {'occurrence': True},
                  {'occurrence': 1, 'new_text': 'WWWW'}]:
        with pytest.raises(ValueError):
            box.execute(original, 'pdf.replace_text', args | extra)
    second = box.execute(original, 'pdf.replace_text', args | {'occurrence': 2})
    text = pages(second)[0].extract_text()
    assert text.count('Wide') == 2 and text.count('X') == 1 and 'tail end' in text
    left, top, right, bottom = rendered_changes(original, second)
    assert 55 <= left < right <= 98 and 100 <= top < bottom <= 125
    third = box.execute(second, 'pdf.replace_text', args | {'occurrence': 2})
    left, top, right, bottom = rendered_changes(second, third)
    assert 55 <= left < right <= 104 and 30 <= top < bottom <= 55
    assert pages(third)[0].extract_text().count('Wide') == 1


def test_unique_unicode_substring_preserves_neighbors_on_rotated_page():
    original = insert('Xin chào Việt Nam')
    changed = box.execute(original, 'pdf.replace_text', dict(page=1, old_text='chào', new_text='Đỗ'))
    assert pages(changed)[0].extract_text().split() == ['Xin', 'Đỗ', 'Việt', 'Nam']
    left, top, right, bottom = rendered_changes(original, changed)
    assert 5 <= left < right <= 25 and 24 <= top < bottom <= 57


def test_reject_partial_layout_and_overlapping_ambiguity():
    args = dict(page=1, old_text='aa', new_text='b')
    for stream in [b'(aaa) Tj', b'[(a) 50 (a)] TJ', b'2 Tc (aa) Tj', b'(aa) Tj (aa) Tj']:
        with pytest.raises(ValueError):
            box.execute(standard_text(b'BT /F1 18 Tf 10 80 Td ' + stream + b' ET'), 'pdf.replace_text', args)
