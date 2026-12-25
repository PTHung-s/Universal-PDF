"""Real, in-memory PDF fixtures. No user documents or remote services."""

import base64
import csv
import io
import json

import pikepdf
import pytest
from PIL import Image
from pydantic import ValidationError

from core.pdf.read_geometry import transform_box
from core.pdf.reading import SCHEMAS, execute


def fixture(rotation=0, title='Sample', ruled=True, encrypted=False):
    pdf = pikepdf.new()
    page = pdf.add_blank_page(page_size=(400, 500))
    page.CropBox = [20, 30, 380, 470]
    page.Rotate = rotation
    font = pdf.make_indirect(pikepdf.Dictionary(Type=pikepdf.Name.Font, Subtype=pikepdf.Name.Type1,
                                               BaseFont=pikepdf.Name.Helvetica))
    image = pdf.make_stream(b'\xff\x00\x00')
    image.update(pikepdf.Dictionary(Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Image, Width=1, Height=1,
                                    ColorSpace=pikepdf.Name.DeviceRGB, BitsPerComponent=8))
    page.Resources = pikepdf.Dictionary(Font=pikepdf.Dictionary(F=font), XObject=pikepdf.Dictionary(Im=image))
    commands = ['q 20 0 0 20 50 400 cm /Im Do Q']

    def text(x, y, value, size=12):
        commands.append(f'BT /F {size} Tf {x} {y} Td ({value}) Tj ET')

    text(80, 420, title, 22)
    text(80, 380, 'a = b + 2')
    text(80, 350, '- Item')
    text(2, 320, 'Outside')
    if ruled:
        commands += ['50 100 240 120 re S', '50 140 m 290 140 l S', '50 180 m 290 180 l S',
                     '170 100 m 170 180 l S']
        text(60, 195, 'Total')
    text(60, 155, 'First')
    text(180, 155, '=1+2')
    text(60, 115, 'Second')
    text(180, 115, '42')
    page.Contents = pdf.make_stream('\n'.join(commands).encode())
    widget = pdf.make_indirect(pikepdf.Dictionary(Type=pikepdf.Name.Annot, Subtype=pikepdf.Name.Widget,
                              Rect=[50, 55, 140, 85], T='customer', FT=pikepdf.Name.Tx, V='Anna'))
    pdf.Root.AcroForm = pikepdf.Dictionary(Fields=[widget])
    link = pikepdf.Dictionary(Subtype=pikepdf.Name.Link, Rect=[80, 420, 150, 440],
                              A=pikepdf.Dictionary(S=pikepdf.Name.URI, URI='https://example.invalid/'))
    second = pdf.add_blank_page(page_size=(400, 500))
    page.Annots = [widget, link, pikepdf.Dictionary(Subtype=pikepdf.Name.Link, Rect=[80, 350, 140, 365],
                                                 Dest=[second.obj, pikepdf.Name.Fit])]
    pdf.docinfo.Title = 'Local fixture'
    with pdf.open_outline() as outline:
        outline.root.append(pikepdf.OutlineItem('Start', 0))
    stream = io.BytesIO()
    pdf.save(stream, encryption=pikepdf.Encryption(owner='owner', user='user') if encrypted else False)
    pdf.close()
    return stream.getvalue()


@pytest.fixture(scope='module')
def data():
    return fixture()


def run(data, name, **params):
    result = execute(data, 'pdf.' + name, params)
    json.dumps(result, allow_nan=False)
    return result


def decoded(result):
    return io.BytesIO(base64.b64decode(result['data_base64'], validate=True))


def test_document(data):
    assert run(data, 'get_info')['page_count'] == run(data, 'get_page_count')['page_count'] == 2
    assert run(data, 'get_metadata')['metadata']['Title'] == 'Local fixture'
    assert run(data, 'get_outline')['outline'][0]['page'] == 1
    assert 'Sample' in run(data, 'read_page', page=1)['text']
    assert run(data, 'read_range', start_page=2, end_page=2)['text'] == ''
    assert len(run(data, 'read')['pages']) == 2
    assert run(data, 'validate')['valid']
    assert not run(b'broken', 'validate')['valid']
    with pytest.raises(ValueError, match='encrypted_pdf'):
        run(fixture(encrypted=True), 'get_info')


@pytest.mark.parametrize('rotation', [0, 90, 180, 270])
def test_coordinates(rotation):
    data = fixture(rotation)
    region = [45, 395, 75, 425]
    result = run(data, 'render_region', page=1, bbox=region, scale=2)
    img = Image.open(decoded(result))
    assert img.size == (60, 60) and img.getpixel((30, 30)) == (255, 0, 0)
    assert transform_box([0, 0, 60, 60], result['pixels_to_pdf']) == pytest.approx(region)
    full = run(data, 'render_page', page=1)
    assert transform_box(full['bbox'], full['pdf_to_view']) == [0, 0, full['width'], full['height']]
    assert run(data, 'read_region', page=1, bbox=[78, 410, 200, 450])['text'] == 'Sample'
    hit = run(data, 'search', query='sample')['matches'][0]
    assert hit['bboxes'][0][0] == pytest.approx(81, abs=2)
    assert not run(data, 'verify_text', query='sample', case_sensitive=True)['found']
    assert run(data, 'verify_redaction', query='Sample')['residual_text_found']
    assert not run(data, 'verify_redaction', query='absent')['secure_redaction_verified']


def test_layout_and_resources(data):
    layout = run(data, 'to_json', page=1)['pages'][0]
    assert layout == run(data, 'get_layout', page=1)['pages'][0]
    assert {'heading', 'list_item', 'formula', 'image', 'form_field', 'link', 'table'} <= {e['type'] for e in layout['elements']}
    assert run(data, 'get_text_blocks')['blocks'][0]['font_size'] == 22
    assert run(data, 'extract_formulas')['formulas'][0]['text'] == 'a = b + 2'
    md = run(data, 'to_markdown')['markdown']
    assert '# Sample' in md and '| First | =1+2 |' in md and md.count('First') == 1
    assert run(data, 'get_fonts')['fonts'][0]['name'] == 'Helvetica'
    assert run(data, 'check_missing_fonts')['unembedded_fonts']
    assert run(data, 'check_overflow')['overflow'][0]['text'] == 'Outside'
    assert run(data, 'check_rendering')['pages'][1]['uniform']
    assert len(run(data, 'get_annotations')['annotations']) == 3
    assert run(data, 'get_forms')['forms'][0]['value'] == 'Anna'
    links = run(data, 'extract_links')['links']
    assert links[0]['uri'] == 'https://example.invalid/' and links[1]['target_page'] == 2
    image = run(data, 'extract_images', include_data=True)['images'][0]
    assert image['bbox'] == [50, 400, 70, 420]
    assert Image.open(decoded(image)).size == (1, 1)


def test_missing_font_reference(data):
    assert run(data, 'check_missing_fonts')['missing_fonts'] == []
    with pikepdf.open(io.BytesIO(data)) as pdf:
        del pdf.pages[0].Resources.Font['/F']
        stream = io.BytesIO()
        pdf.save(stream)
    result = run(stream.getvalue(), 'check_missing_fonts')
    assert result['missing_fonts'] == [{'page': 1, 'resource': '/F'}]


def test_tables(data):
    table = run(data, 'extract_tables')['tables'][0]
    assert table['rows'] == [['Total', ''], ['First', '=1+2'], ['Second', '42']]
    assert table['cells'][0]['column_span'] == 2
    assert run(fixture(ruled=False), 'extract_tables')['tables'][0]['rows'] == table['rows'][1:]
    csv_data = decoded(run(data, 'extract_tables', format='csv')).read().decode('utf-8-sig')
    assert list(csv.reader(io.StringIO(csv_data)))[1][1] == "'=1+2"


def test_xlsx(data):
    openpyxl = pytest.importorskip('openpyxl')
    sheet = openpyxl.load_workbook(decoded(run(data, 'extract_tables', format='xlsx'))).active
    assert 'A1:B1' in sheet.merged_cells
    assert sheet['B2'].value == '=1+2' and sheet['B2'].data_type == 's'


def test_comparisons(data):
    other = base64.b64encode(fixture(title='Edited')).decode()
    assert run(data, 'compare_versions', other_base64=other)['changes'][1]['status'] == 'unchanged'
    change = run(data, 'inspect_changes', other_base64=other)['changes'][0]
    assert change['text_changed'] and 'Edited' in change['after']
    diff = run(data, 'visual_diff', page=1, other_base64=other)['changes'][0]
    assert diff['changed_pixels'] > 0 and diff['before_bbox'][1] > 410
    assert Image.open(decoded(diff['diff'])).size == (360, 440)


def test_multiline_and_vertical_merge(data):
    with pikepdf.open(io.BytesIO(data)) as pdf:
        page = pdf.pages[0]
        stream = page.Contents.read_bytes().replace(b'50 140 m', b'170 140 m')
        page.Contents = pdf.make_stream(stream)
        output = io.BytesIO()
        pdf.save(output)
    table = run(output.getvalue(), 'extract_tables')['tables'][0]
    assert table['cells'][1]['row_span'] == 2
    assert table['rows'][1] == ['First\nSecond', '=1+2']


def test_limits(data):
    for model in SCHEMAS.values():
        assert model.model_json_schema()['additionalProperties'] is False
    for page in (0, True, '1', 3):
        with pytest.raises(ValueError):
            run(data, 'read_page', page=page)
    for bbox in ([1, 1, 0, 2], [1, 1, float('inf'), 2], [0, 0, 1, 1]):
        with pytest.raises(ValueError):
            run(data, 'render_region', page=1, bbox=bbox)
    with pytest.raises(ValidationError):
        run(data, 'get_info', path='local')
    with pytest.raises(ValueError):
        run(data, 'read_range', start_page=2, end_page=1)
    with pytest.raises(ValueError):
        run(data, 'undo')
