"""Read generated widgets with pypdf and render flattened appearances using PDFium."""
from contextlib import closing
from io import BytesIO

import pikepdf as q
import pypdfium2 as pdfium
import pytest
from core.pdf import engine
from core.pdf.form_edit import SCHEMAS, execute
from pypdf import PdfReader

ADD = 'pdf.add_form_field'
RESET = 'pdf.reset_form'
DELETE = 'pdf.delete_form_field'
TEXT = dict(page=1, bbox=[10, 10, 170, 40], name='person', kind='text', default='A (B)')


def read(data):
    return PdfReader(BytesIO(data), strict=True)


@pytest.fixture
def blank():
    return engine.execute(b'', 'pdf.create', dict(width=200, height=200, count=2))


@pytest.fixture
def form(blank):
    data = execute(blank, ADD, TEXT)
    data = execute(data, ADD, dict(page=1, bbox=[10, 60, 40, 90], name='yes', kind='checkbox', default=True))
    return execute(data, ADD, dict(page=1, bbox=[10, 110, 170, 140], name='city', kind='dropdown',
                                   options=['Paris', 'Hue'], default='Hue'))


def render(data):
    flattened = engine.execute(data, 'pdf.flatten_form', {})
    with closing(pdfium.PdfDocument(flattened)) as doc, closing(doc[0]) as page, closing(page.render()) as bitmap:
        image = bitmap.to_pil().convert('L')
        return [image.crop(box).tobytes() for box in [(12, 162, 168, 188), (12, 112, 38, 138), (12, 62, 168, 88)]]


def test_roundtrip(form):
    reader = read(form)
    fields = reader.get_fields()
    assert [fields[k]['/DV'] for k in ('person', 'yes', 'city')] == ['A (B)', '/Yes', 'Hue']
    assert fields['city']['/Opt'] == ['Paris', 'Hue']
    widgets = [ref.get_object() for ref in reader.pages[0]['/Annots']]
    assert widgets[1]['/AS'] == '/Yes' and set(widgets[1]['/AP']['/N']) == {'/Off', '/Yes'}
    before = render(form)
    assert all(min(region) < 128 for region in before)
    edited = engine.execute(form, 'pdf.fill_form', dict(fields={'person': 'Ada', 'yes': False, 'city': 'Paris'}))
    assert '/I' not in read(edited).pages[0]['/Annots'][2].get_object()
    after = render(edited)
    assert all(a != b for a, b in zip(before, after)) and min(after[1]) == 255
    partial = execute(edited, RESET, {'fields': ['yes']})
    assert render(partial) == [after[0], before[1], after[2]]
    restored = execute(partial, RESET, {})
    fields = read(restored).get_fields()
    assert [fields[k]['/V'] for k in ('person', 'yes', 'city')] == ['A (B)', '/Yes', 'Hue']
    assert render(restored) == before


def test_omitted_defaults(blank):
    data = execute(blank, ADD, dict(TEXT, default=None))
    data = execute(data, ADD, dict(page=1, bbox=[10, 60, 40, 90], name='yes', kind='checkbox'))
    data = execute(data, ADD, dict(page=1, bbox=[10, 110, 170, 140], name='city', kind='dropdown',
                                   options=['Paris', 'Hue']))
    changed = engine.execute(data, 'pdf.fill_form', dict(fields={'person': 'Ada', 'yes': True, 'city': 'Hue'}))
    fields = read(execute(changed, RESET, {})).get_fields()
    assert [fields[k]['/V'] for k in ('person', 'yes', 'city')] == ['', '/Off', 'Paris']


def test_delete_preserves_annotations_and_other_pages(form):
    annotated = engine.execute(form, 'pdf.add_annotation', dict(page=1, bbox=[100, 150, 130, 180], kind='note'))
    data = execute(annotated, ADD, dict(TEXT, page=2, name='other'))
    for key in ['yes', 'city', 'person']:
        data = execute(data, DELETE, {'name': key})
        assert key not in read(data).get_fields()
    reader = read(data)
    assert [a.get_object()['/Subtype'] for a in reader.pages[0]['/Annots']] == ['/Text']
    assert reader.pages[1]['/Annots'][0].get_object()['/T'] == 'other'
    assert not read(execute(data, DELETE, {'name': 'other'})).get_fields()


@pytest.mark.parametrize('change', [dict(page=True), dict(page=3), dict(extra=True), dict(name='a.b'),
                                    dict(bbox=[1, 2, 200, 201]), dict(kind='checkbox', default=1),
                                    dict(kind='radio'), dict(default=True), dict(default='\n'),
                                    dict(kind='dropdown', options=['A', 'A']), dict(kind='dropdown', options=['B'])])
def test_strict_creation(blank, change):
    assert all(model.model_json_schema()['additionalProperties'] is False for model in SCHEMAS.values())
    with pytest.raises(ValueError):
        execute(blank, ADD, TEXT | change)


@pytest.mark.parametrize('op,params', [(ADD, TEXT), (DELETE, {'name': 'absent'}), (RESET, {'fields': []}),
                                       (RESET, {'fields': ['person', 'person']}), (RESET, {'fields': ['unknown']})])
def test_ambiguous_or_unknown(form, op, params):
    with pytest.raises(ValueError):
        execute(form, op, params)


@pytest.mark.parametrize('case', ['signed', 'encrypted', 'owner', 'xfa', 'readonly', 'nested'])
def test_reject_unsafe(form, case):
    output = BytesIO()
    with q.open(BytesIO(form)) as pdf:
        acro = pdf.Root.AcroForm
        options = {}
        if case == 'signed':
            acro.Fields[0].V = pdf.make_indirect(q.Dictionary(Type=q.Name.Sig, ByteRange=[0, 1, 2, 3]))
        elif case in ('owner', 'encrypted'):
            options['encryption'] = q.Encryption(owner='owner', user='' if case == 'owner' else 'user')
        elif case == 'xfa':
            acro.XFA = pdf.make_stream(b'<xfa/>')
        elif case == 'readonly':
            acro.Fields[0].Ff = 1
        else:
            acro.Fields[0].Kids = []
        pdf.save(output, **options)
    for op, params in [(RESET, {}), (DELETE, {'name': 'person'}), (ADD, dict(TEXT, name='new'))]:
        if case == 'readonly' and op == ADD:
            continue
        with pytest.raises(ValueError):
            execute(output.getvalue(), op, params)
