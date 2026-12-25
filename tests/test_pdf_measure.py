"""Independent checks for calibrated geometry, CSV and ink appearances."""

import csv
import json
from base64 import b64decode
from contextlib import closing
from hashlib import sha256
from io import BytesIO, StringIO

import pikepdf as q
import pypdfium2 as pdfium
import pytest
from core.pdf.measure import READ_SCHEMAS, SCHEMAS, describe, execute
from PIL import ImageChops

DISTANCE = dict(page=1, kind='distance', points=[[30, 50], [102, 50]])
TRIANGLE = [[30, 50], [60, 50], [60, 90]]


def document(rotation=0, signed=False, user_unit=1):
    with q.Pdf.new() as pdf:
        page = pdf.add_blank_page(page_size=(320, 240))
        page.obj.Rotate = rotation
        page.obj.CropBox = [10, 20, 300, 210]
        page.obj.UserUnit = user_unit
        page.obj.Contents = pdf.make_stream(b'0 g 140 150 10 10 re f')
        page.obj.Annots = q.Array([pdf.make_indirect(q.Dictionary(Type=q.Name.Annot, Subtype=q.Name.Text,
                                                                 Rect=[250, 160, 270, 180], Contents='Keep me'))])
        pdf.add_blank_page()
        if signed:
            pdf.Root.Perms = q.Dictionary()
        buffer = BytesIO()
        pdf.save(buffer)
        return buffer.getvalue()


def render(data, annots=True, index=0):
    with pdfium.PdfDocument(data) as pdf, closing(pdf[index]) as page:
        with closing(page.render(scale=2, draw_annots=annots)) as bitmap:
            return bitmap.to_pil().convert('RGB')


def test_contract_and_csv():
    data = document()
    for model in (READ_SCHEMAS | SCHEMAS).values():
        assert model.model_json_schema()['additionalProperties'] is False
    result = execute(data, 'pdf.measure', DISTANCE | dict(unit='mm', scale=50))
    description, schema = describe('pdf.measure')
    assert description and set(schema['required']) == set(result)
    assert result['sha256'] == sha256(data).hexdigest()
    assert result['value'] == pytest.approx(1270) and result['unit'] == 'mm'
    assert result['raw_value'] == 72 and result['raw_unit'] == 'pt'
    assert result['mime_type'] == 'text/csv'
    report = StringIO(b64decode(result['data_base64'], validate=True).decode())
    row, = list(csv.DictReader(report))
    assert float(row['value']) == result['value']
    assert json.loads(row['points']) == DISTANCE['points']
    assert row['sha256'] == result['sha256'] and row['unit'] == 'mm'


def test_polygon_units_and_closed_path():
    data = document()
    area = dict(page=1, kind='area', points=TRIANGLE, scale=2)
    a = execute(data, 'pdf.measure', area)
    assert a['raw_value'] == 600 and a['value'] == 2400 and a['unit'] == 'pt^2'
    b = execute(data, 'pdf.measure', area | dict(points=TRIANGLE[::-1], unit='in'))
    assert b['value'] == pytest.approx(2400 / 72**2) and b['unit'] == 'in^2'
    p = execute(data, 'pdf.measure', area | dict(kind='perimeter', points=TRIANGLE + TRIANGLE[:1]))
    assert p['value'] == 240 and p['points'] == TRIANGLE


def test_snap_relative_to_crop():
    result = execute(document(90), 'pdf.measure', DISTANCE | dict(points=[[24, 35], [85, 34]], snap_grid=20))
    assert result['points'] == [[30, 40], [90, 40]] and result['value'] == 60
    tie = DISTANCE | dict(points=[[10.15, 20.05], [20.05, 30.15]], snap_grid=0.1)
    assert execute(document(), 'pdf.measure', tie)['points'] == [[10.2, 20.1], [20.1, 30.2]]


@pytest.mark.parametrize('rotation', [0, 90, 180, 270])
def test_render_and_preserve(rotation):
    original = document(rotation)
    data = execute(original, 'pdf.mark_measurement', DISTANCE | dict(unit='in', scale=50))
    with q.Pdf.open(BytesIO(data)) as pdf:
        original_note, mark = list(pdf.pages[0].Annots)
        assert original_note.Contents == 'Keep me'
        assert mark.Subtype == q.Name.Ink and mark.F == 4
        assert mark.Contents == 'Distance 50 in'
        assert list(mark.InkList[0]) == [30, 50, 102, 50]
        assert b'(Distance 50 in) Tj' in mark.AP.N.read_bytes()
    assert render(original, False).tobytes() == render(data, False).tobytes()
    assert render(original, index=1).tobytes() == render(data, index=1).tobytes()
    delta = ImageChops.difference(render(original), render(data))
    box = delta.getbbox()
    assert box and box[2] - box[0] > 140 and box[3] - box[1] >= 32
    # Text should create light pixels within the dark blue label background.
    assert 2400 < sum(delta.convert('L').histogram()[1:]) < 6500


def test_snapped_area_annotation():
    data = execute(document(), 'pdf.mark_measurement', dict(page=1, kind='area', points=TRIANGLE, snap_grid=10))
    with q.Pdf.open(BytesIO(data)) as pdf:
        mark = pdf.pages[0].Annots[-1]
        assert list(mark.InkList[0]) == [30, 50, 60, 50, 60, 90, 30, 50]
        assert mark.Contents == 'Area 600 pt^2'


@pytest.mark.parametrize('invalid', [
    {'page': 3}, {'scale': -1}, {'unit': '=formula'}, {'points': [[0, 0], [20, 30]]}, {'points': TRIANGLE},
    {'points': [[20, 30], [20, 30]]}, {'snap_grid': 0}, {'extra': True}, {'scale': float('nan')},
    {'kind': 'area'}, {'kind': 'perimeter', 'points': [[30, 30], [40, 40], [50, 50]]},
    {'kind': 'area', 'points': [[30, 30], [70, 70], [30, 70], [90, 30]]},
    {'points': [[20, 30], [21, 31]], 'snap_grid': 20}, {'points': [[30, 40], [300, 40]], 'snap_grid': 100},
])
def test_reject_invalid(invalid):
    data = document()
    for name in READ_SCHEMAS | SCHEMAS:
        with pytest.raises(ValueError):
            execute(data, name, DISTANCE | invalid)


def test_signed_read_only_and_nonstandard_units():
    data = document(signed=True)
    assert execute(data, 'pdf.measure', DISTANCE)['value'] == 72
    with pytest.raises(ValueError, match='signed'):
        execute(data, 'pdf.mark_measurement', DISTANCE)
    with pytest.raises(ValueError, match='UserUnit'):
        execute(document(user_unit=2), 'pdf.measure', DISTANCE)
