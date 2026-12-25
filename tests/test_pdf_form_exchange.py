"""Independent readback of exchanged values and explicit annotation order."""
import csv
from base64 import b64decode, b64encode
from hashlib import sha256
from io import BytesIO, StringIO
from xml.etree import ElementTree as ET

import pikepdf as q
import pytest
from core.pdf import engine, form_edit
from core.pdf.form_exchange import READ_SCHEMAS, SCHEMAS, describe, execute
from pypdf import PdfReader

EXPORT = 'pdf.export_form_data'
IMPORT = 'pdf.import_form_data'
ORDER = 'pdf.set_tab_order'
VALUE = '=1+2, "A&B" <ok>'


@pytest.fixture(scope='module')
def form():
    data = engine.execute(b'', 'pdf.create', {'count': 2})
    data = form_edit.execute(data, 'pdf.add_form_field', dict(name='who', kind='text', default=VALUE,
                                                             page=1, bbox=[10, 10, 200, 40]))
    data = engine.execute(data, 'pdf.add_annotation', dict(page=1, bbox=[250, 150, 280, 180], kind='note'))
    for page, args in [(1, dict(name='agree', kind='checkbox', default=True)),
                       (2, dict(name='city', kind='dropdown', options=['Hue', 'Hanoi']))]:
        data = form_edit.execute(data, 'pdf.add_form_field', dict(page=page, bbox=[10, 60, 180, 90], **args))
    return data


def payload(text, fmt='csv'):
    return dict(format=fmt, data_base64=b64encode(text.encode()).decode())


def read(data):
    return PdfReader(BytesIO(data), strict=True)


def test_discovery():
    assert set(READ_SCHEMAS) == {EXPORT} and set(SCHEMAS) == {IMPORT, ORDER}
    assert all(not cls.model_json_schema()['additionalProperties'] for cls in (READ_SCHEMAS | SCHEMAS).values())
    label, output = describe(EXPORT)
    assert label and set(output['required']) == {'mime_type', 'data_base64', 'sha256'}
    output['properties'].clear()
    assert describe(EXPORT)[1]['properties']


@pytest.mark.parametrize('fmt,mime', [('csv', 'text/csv'), ('xfdf', 'application/vnd.adobe.xfdf'),
                                      ('xml', 'application/xml')])
def test_export(form, fmt, mime):
    result = execute(form, EXPORT, {'format': fmt})
    assert result['sha256'] == sha256(form).hexdigest() and result['mime_type'] == mime
    raw = b64decode(result['data_base64'], validate=True).decode()
    if fmt == 'csv':
        assert list(csv.reader(StringIO(raw))) == [['name', 'value'], ['who', "'" + VALUE],
                                                  ['agree', 'Yes'], ['city', 'Hue']]
    else:
        root = ET.fromstring(raw)
        assert root.tag == ('form' if fmt == 'xml' else '{http://ns.adobe.com/xfdf/}xfdf')
        assert {node.attrib['name']: node[0].text for node in root[0]} == dict(who=VALUE, agree='Yes', city='Hue')


@pytest.mark.parametrize('fmt', ['csv', 'xfdf'])
def test_exchange(form, fmt):
    changed = engine.execute(form, 'pdf.fill_form', {'fields': {'who': "'Hi", 'agree': False, 'city': 'Hanoi'}})
    for source, target, expected in [(form, changed, [VALUE, '/Yes', 'Hue']), (changed, form, ["'Hi", '/Off', 'Hanoi'])]:
        result = execute(source, EXPORT, dict(format=fmt))
        output = execute(target, IMPORT, dict(format=fmt, data_base64=result['data_base64']))
        reader = read(output)
        fields = reader.get_fields()
        assert [fields[k]['/V'] for k in ('who', 'agree', 'city')] == expected
        assert reader.pages[0]['/Annots'][2].get_object()['/AS'] == expected[1]
        assert fields['who']['/DV'] == VALUE


def test_external_partial_csv(form):
    output = execute(form, IMPORT, payload('\ufeffname,value\r\nwho,"A, B"\r\n'))
    fields = read(output).get_fields()
    assert fields['who']['/V'] == 'A, B' and fields['agree']['/V'] == '/Yes'


def test_external_xfdf_and_indexed_choice(form):
    text = '<xfdf xmlns="http://ns.adobe.com/xfdf/"><fields><field name="who"><value>Ada</value></field></fields></xfdf>'
    result = execute(form, IMPORT, payload(text, 'xfdf'))
    assert read(result).get_fields()['who']['/V'] == 'Ada'
    output = BytesIO()
    with q.open(BytesIO(result)) as pdf:
        pdf.Root.AcroForm.Fields[2].I = [0]
        pdf.save(output)
    with pytest.raises(ValueError, match='indexed choice'):
        execute(output.getvalue(), IMPORT, payload('name,value\ncity,Hanoi'))


def test_tab_order(form):
    output = execute(form, ORDER, dict(page=1, fields=['agree', 'who']))
    reader = read(output)
    assert output.startswith(b'%PDF-2.0') and reader.pages[0]['/Tabs'] == '/A'
    widgets = [ref.get_object() for ref in reader.pages[0]['/Annots']]
    assert [w.get('/T') for w in widgets] == ['agree', None, 'who'] and widgets[1]['/Subtype'] == '/Text'
    assert reader.pages[1]['/Annots'][0].get_object()['/T'] == 'city' and '/Tabs' not in reader.pages[1]
    assert [w.get_object()['/T'] for w in reader.trailer['/Root']['/AcroForm']['/Fields']] == ['who', 'agree', 'city']
    assert reader.get_fields()['who']['/V'] == VALUE


@pytest.mark.parametrize('args', [dict(page=1, fields=['who']), dict(page=1, fields=['who', 'who']),
                                  dict(page=1, fields=['who', 'city']), dict(page=3, fields=['who']),
                                  dict(page=True, fields=['who']), dict(page=1, fields=['unknown', 'agree'])])
def test_bad_order(form, args):
    with pytest.raises(ValueError):
        execute(form, ORDER, args)


@pytest.mark.parametrize('text', ['other,value\nwho,ok', 'name,value', 'name,value\nwho,a\nwho,b',
                                  'name,value\nwho,a\nmissing,b', 'name,value\nwho,b,c', 'name,value\nwho,"',
                                  'name,value\ncity,unknown', 'name,value\nagree,unknown', 'name,value\nwho,b\x00c'])
def test_bad_csv(form, text):
    with pytest.raises(ValueError):
        execute(form, IMPORT, payload(text))


@pytest.mark.parametrize('text', ['<!DOCTYPE xfdf><xfdf/>', '<xfdf/>', '<broken',
                                  '<xfdf xmlns="http://ns.adobe.com/xfdf/"><annots/></xfdf>',
                                  '<xfdf xmlns="http://ns.adobe.com/xfdf/"><fields><field name="who">'
                                  '<value><b>rich</b></value></field></fields></xfdf>',
                                  '<!DOCTYPE xfdf [<!ENTITY a "abc">]><xfdf xmlns="http://ns.adobe.com/xfdf/">'
                                  '<fields><field name="who"><value>&a;</value></field></fields></xfdf>'])
def test_bad_xfdf(form, text):
    with pytest.raises(ValueError):
        execute(form, IMPORT, payload(text, 'xfdf'))


@pytest.mark.parametrize('args', [dict(format='csv', data_base64='!!!!'), dict(format='csv', data_base64='/w=='),
                                  dict(format='xml', data_base64='YWJj'), dict(format='csv', data_base64='A' * 1400000)])
def test_invalid_payload(form, args):
    with pytest.raises(ValueError):
        execute(form, IMPORT, args)


@pytest.mark.parametrize('case', ['encrypted', 'signed', 'password', 'no_export', 'readonly', 'xfa'])
def test_protected_form(form, case):
    output = BytesIO()
    with q.open(BytesIO(form)) as pdf:
        options = {}
        if case == 'encrypted':
            options['encryption'] = q.Encryption(owner='owner', user='')
        elif case == 'signed':
            pdf.Root.Perms = q.Dictionary()
        elif case == 'xfa':
            pdf.Root.AcroForm.XFA = pdf.make_stream(b'<xfa/>')
        else:
            pdf.Root.AcroForm.Fields[0].Ff = {'password': 8192, 'no_export': 4, 'readonly': 1}[case]
        pdf.save(output, **options)
    with pytest.raises(ValueError):
        execute(output.getvalue(), IMPORT, payload('name,value\nwho,Ada'))
    if case != 'readonly':
        with pytest.raises(ValueError):
            execute(output.getvalue(), EXPORT, dict(format='csv'))
