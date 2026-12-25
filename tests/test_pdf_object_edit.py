"""Rendering and preservation checks for isolated PDF image placements."""

from contextlib import closing
from io import BytesIO

import pikepdf as q
import pypdfium2 as pdfium
import pytest
from core.pdf.object_edit import READ_SCHEMAS, SCHEMAS, describe, execute
from core.pdf.read_geometry import raster
from pypdf import PdfReader

DRAW = b'q 20 0 0 10 30 40 cm /I#31 Do Q'
OTHER = b'q 20 0 0 10 120 40 cm /I1 Do Q'
PREFIX = b'% keep this comment\nBT /F1 10 Tf 40 120 Td (unchanged) Tj ET\n'


def sample(content=DRAW + b'\n' + OTHER, rotation=0, signed=False):
    with q.Pdf.new() as pdf:
        image = pdf.make_stream(b'\xff\0\0', Type=q.Name.XObject, Subtype=q.Name.Image,
                                Width=1, Height=1, ColorSpace=q.Name.DeviceRGB, BitsPerComponent=8)
        font = q.Dictionary(Type=q.Name.Font, Subtype=q.Name.Type1, BaseFont=q.Name.Helvetica)
        resources = pdf.make_indirect(q.Dictionary(XObject=q.Dictionary(I1=image), Font=q.Dictionary(F1=font)))
        streams = pdf.make_indirect(q.Array([pdf.make_stream(PREFIX), pdf.make_stream(content)]))
        for _ in range(2):
            page = pdf.add_blank_page(page_size=(200, 160))
            page.obj.CropBox = [10, 20, 190, 150]
            page.obj.Rotate = rotation
            page.obj.Contents = streams
            page.obj.Resources = resources
        if signed:
            pdf.Root.Perms = q.Dictionary()
        out = BytesIO()
        pdf.save(out)
        return out.getvalue()


def elements(data, page=1):
    return execute(data, 'pdf.list_elements', {'page': page})['elements']


def render(data, index=0):
    with pdfium.PdfDocument(data) as pdf, closing(pdf[index]) as page:
        return raster(page, 1)[0]


def test_discovery():
    data = sample()
    first, second = elements(data)
    assert [first, second] == elements(data)
    assert first['bbox'] == [30, 40, 50, 50] and second['bbox'] == [120, 40, 140, 50]
    assert len({first['element_id'], second['element_id'], elements(data, 2)[0]['element_id']}) == 3
    for model in (READ_SCHEMAS | SCHEMAS).values():
        assert not model.model_json_schema()['additionalProperties']
    description, schema = describe('pdf.list_elements')
    assert description and set(schema['required']) == {'page', 'elements', 'sha256'}


@pytest.mark.parametrize('op,extra,expected', [
    ('move_element', {'dx': 30, 'dy': 20}, [60, 60, 80, 70]),
    ('resize_element', {'width': 50, 'height': 30}, [30, 40, 80, 70]),
    ('remove_content', {}, None),
])
def test_render_and_preserve(op, extra, expected):
    data = sample()
    params = {'page': 1, 'element_id': elements(data)[0]['element_id'], **extra}
    result = execute(data, 'pdf.' + op, params)
    assert [e['bbox'] for e in elements(result)] == ([expected] if expected else []) + [[120, 40, 140, 50]]
    assert render(result, 1).tobytes() == render(data, 1).tobytes()
    original = [p.extract_text() for p in PdfReader(BytesIO(data)).pages]
    assert [p.extract_text() for p in PdfReader(BytesIO(result)).pages] == original
    image = render(result)
    assert image.getpixel((115, 105)) == (255, 0, 0)
    assert image.getpixel((55, 85)) == ((255, 0, 0) if expected else (255, 255, 255))
    assert image.getpixel((25, 105)) == ((255, 0, 0) if op == 'resize_element' else (255, 255, 255))
    with q.Pdf.open(BytesIO(result)) as pdf:
        content = pdf.pages[0].Contents.read_bytes()
        assert content.startswith(PREFIX) and content.endswith(OTHER)
        assert pdf.pages[0].Resources.XObject.I1.read_bytes() == b'\xff\0\0'
    with pytest.raises(ValueError, match='stale'):
        execute(result, 'pdf.' + op, params)


def test_rotated_crop_coordinates():
    data = sample(rotation=90)
    result = execute(data, 'pdf.move_element', dict(page=1, element_id=elements(data)[0]['element_id'], dx=20, dy=15))
    assert render(data).getpixel((25, 25)) == (255, 0, 0)
    assert render(result).getpixel((40, 45)) == (255, 0, 0)
    assert render(result).getpixel((25, 25)) == (255, 255, 255)


@pytest.mark.parametrize('content', [
    b'q ' + DRAW + b' Q', b'/Artifact BMC ' + DRAW + b' EMC', b'1 0 0 1 5 0 cm ' + DRAW,
    b'0 0 10 10 re W n ' + DRAW, b'% ' + DRAW + b'\n', b'BT (' + DRAW + b') Tj ET',
    DRAW.replace(b'20 0 0', b'20 2 0'), DRAW.replace(b'30 40', b'0 40'), DRAW.replace(b'I#31', b'Unknown'),
])
def test_unsupported_placements_are_not_listed(content):
    assert elements(sample(content)) == []


def test_invalid_edits():
    data = sample()
    uid = elements(data)[0]['element_id']
    base = dict(page=1, element_id=uid)
    for extra in [dict(dx=-22, dy=0), dict(dx=0, dy=0), dict(dx=0, dy=float('nan')), dict(dx=True, dy=0),
                  dict(dx=0, dy=1, page=2), dict(dx=1, dy=2, path='bad')]:
        with pytest.raises(ValueError):
            execute(data, 'pdf.move_element', base | extra)
    for width in [-1, 0, 170]:
        with pytest.raises(ValueError):
            execute(data, 'pdf.resize_element', base | dict(width=width, height=20))
    with pytest.raises(ValueError, match='signed'):
        execute(sample(signed=True), 'pdf.remove_content', base)
    with pytest.raises(ValueError, match='unbalanced'):
        elements(sample(DRAW + b' Q'))
