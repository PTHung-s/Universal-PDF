"""Synthetic documents only. No storage, network or application fixtures."""
from base64 import b64encode
from io import BytesIO

import pikepdf as q
import pypdfium2 as pdfium
import pytest
from core.pdf.engine import SCHEMAS, execute
from fpdf import FPDF
from pypdf import PdfReader


def saved(pdf, **kwargs):
    buf = BytesIO()
    pdf.save(buf, **kwargs)
    return buf.getvalue()


@pytest.fixture
def data():
    writer = FPDF(unit='pt', format=(200, 300))
    writer.set_font('Helvetica', size=12)
    for word in ['SECRET', 'SECOND', 'THIRD']:
        writer.add_page()
        writer.text(40, 70, word)
        writer.rect(100, 160, 20, 20, 'F')
    return bytes(writer.output())


def labels(data):
    return [p.extract_text().strip() for p in PdfReader(BytesIO(data)).pages]


def test_registry():
    for name, model in SCHEMAS.items():
        assert name.startswith('pdf.')
        assert model.model_json_schema()['additionalProperties'] is False


@pytest.mark.parametrize('op, args', [
    ('rotate_pages', {'pages': [1], 'degrees': 40}),
    ('rotate_pages', {'pages': [True], 'degrees': 90}),
    ('extract_pages', {'pages': [0]}), ('delete_pages', {'pages': [1, 2, 3]}),
    ('reorder_pages', {'pages': [1, 1, 2]}), ('reorder_pages', {'pages': [1, 2]}),
    ('crop_pages', {'pages': [1], 'bbox': [0, 0, 250, 300]}),
    ('highlight', {'page': 1, 'bbox': [0, 5, float('nan'), 6]}),
    ('redact', {'regions': [{'page': 1, 'bbox': [10, 0, 2, 2]}]}),
    ('redact', {'regions': [{'page': 4, 'bbox': [1, 1, 2, 2]}]}),
    ('redact', {'regions': [{'page': 1, 'bbox': [1, 1, 2, 2], 'path': 'bad'}]}),
    ('merge', {'documents': ['https://invalid']}), ('repair', {'path': 'bad'}),
    ('encrypt', {'password': ''}), ('decrypt', {'password': 'bad\x00password'}),
    ('unknown', {}),
])
def test_reject(data, op, args):
    with pytest.raises(ValueError):
        execute(data, 'pdf.'+op, args)


def test_pages(data):
    blank = execute(b'', 'pdf.create', {'count': 2, 'width': 200, 'height': 100})
    assert labels(blank) == ['', '']
    inserted = execute(data, 'pdf.add_page', {'position': 2})
    assert labels(inserted) == ['SECRET', '', 'SECOND', 'THIRD']
    merged = execute(data, 'pdf.merge', {'documents': [b64encode(blank).decode()]})
    assert labels(merged)[3:] == ['', '']
    assert labels(execute(data, 'pdf.delete_pages', {'pages': [1, 3]})) == ['SECOND']
    assert labels(execute(data, 'pdf.duplicate_pages', {'pages': [2]})) == ['SECRET', 'SECOND', 'SECOND', 'THIRD']
    assert labels(execute(data, 'pdf.reorder_pages', {'pages': [3, 1, 2]})) == ['THIRD', 'SECRET', 'SECOND']
    for op in ['pdf.extract_pages', 'pdf.split']:
        assert labels(execute(data, op, {'pages': [3, 1]})) == ['THIRD', 'SECRET']
    resized = execute(data, 'pdf.resize_pages', {'pages': [1], 'width': 400, 'height': 600})
    assert labels(resized) == labels(data)
    assert PdfReader(BytesIO(resized)).pages[0].mediabox.width == 400


@pytest.mark.parametrize('op', ['pdf.compress', 'pdf.optimize', 'pdf.linearize', 'pdf.repair'])
def test_rewrite(data, op):
    source = data.split(b'startxref')[0] if op == 'pdf.repair' else data
    result = execute(source, op, {})
    assert labels(result) == labels(data)
    if op == 'pdf.linearize':
        with q.open(BytesIO(result)) as pdf:
            assert pdf.is_linearized and pdf.check_linearization()


def test_protection(data):
    credentials = {'password': 'owner-123'}
    encrypted = execute(data, 'pdf.encrypt', credentials)
    with pytest.raises(q.PasswordError):
        q.open(BytesIO(encrypted))
    with pytest.raises(ValueError):
        execute(encrypted, 'pdf.decrypt', {'password': 'wrong'})
    assert labels(execute(encrypted, 'pdf.decrypt', credentials)) == labels(data)
    with q.open(BytesIO(data)) as pdf:
        restricted = saved(pdf, encryption=q.Encryption(owner='private', user='reader'))
        with pytest.raises(ValueError):
            execute(restricted, 'pdf.decrypt', {'password': 'reader'})
        public = saved(pdf, encryption=q.Encryption(owner='private', user=''))
        with pytest.raises(ValueError):
            execute(public, 'pdf.repair', {})
        pdf.Root.Signature = pdf.make_indirect(q.Dictionary(Type=q.Name.Sig, ByteRange=[0, 4, 6, 2]))
        with pytest.raises(ValueError, match='signed'):
            execute(saved(pdf), 'pdf.sanitize', {})


def test_annotations(data):
    args = {'page': 1, 'bbox': [30, 220, 100, 250], 'contents': 'Ghi chú'}
    result = execute(data, 'pdf.highlight', args)
    with q.open(BytesIO(result)) as pdf:
        a = pdf.pages[0].Annots[0]
        assert str(a.Contents) == args['contents'] and len(a.QuadPoints) == 8
        assert a.Subtype == q.Name.Highlight and a.AP.N.read_bytes()
        uid = str(a.NM)
    with pdfium.PdfDocument(result) as doc:
        pixel = doc[0].render(draw_annots=True).to_pil().getpixel((34, 60))
        assert pixel[0] > pixel[2]
    for kind in ['note', 'circle', 'rectangle', 'underline', 'strikethrough', 'arrow', 'line', 'ink']:
        params = dict(args, kind=kind, index=0)
        if kind == 'ink':
            params['points'] = [[31, 221], [40, 240]]
        result = execute(result, 'pdf.update_annotation', params)
        with q.open(BytesIO(result)) as pdf:
            assert str(pdf.pages[0].Annots[0].NM) == uid
    result = execute(result, 'pdf.delete_annotation', {'page': 1, 'index': 0})
    with q.open(BytesIO(result)) as pdf:
        assert not pdf.pages[0].Annots
    assert labels(result) == labels(data)


@pytest.mark.parametrize('angle', [0, 90, 180, 270])
def test_redact(data, angle):
    with q.open(BytesIO(data)) as pdf:
        pdf.docinfo.Title = 'SECRET'
        pdf.attachments['private'] = b'SECRET'
        pdf.Root.OpenAction = q.Dictionary(S=q.Name.JavaScript, JS='SECRET')
        source = saved(pdf)
    source = execute(source, 'pdf.crop_pages', {'pages': [1], 'bbox': [20, 30, 190, 270]})
    source = execute(source, 'pdf.rotate_pages', {'pages': [1], 'degrees': angle})
    result = execute(source, 'pdf.redact', {'regions': [{'page': 1, 'bbox': [35, 225, 95, 245]}]})
    assert labels(result) == ['', '', ''] and b'SECRET' not in result
    with q.open(BytesIO(result)) as pdf:
        assert not pdf.attachments and '/OpenAction' not in pdf.Root and '/Info' not in pdf.trailer
        assert pdf.pages[0].rotation == angle
        assert list(pdf.pages[0].mediabox) == [20, 30, 190, 270]
    with pdfium.PdfDocument(result) as doc:
        image = doc[0].render(scale=2, rotation=(-angle)%360).to_pil().convert('RGB')
        assert image.crop((30, 50, 150, 90)).getbbox() is None
        assert image.getpixel((180, 280)) == (0, 0, 0)
        assert image.getpixel((12, 12)) == (255, 255, 255)


def test_metadata_and_sanitize(data):
    with q.open(BytesIO(data)) as pdf:
        pdf.docinfo.Title = 'private'
        pdf.Root.Metadata = pdf.make_stream(b'private')
        source = saved(pdf, fix_metadata_version=False)
    result = execute(source, 'pdf.remove_metadata', {})
    with q.open(BytesIO(result)) as pdf:
        assert '/Metadata' not in pdf.Root and '/Info' not in pdf.trailer
    assert labels(result) == labels(data)
    assert labels(execute(data, 'pdf.sanitize', {})) == ['', '', '']


def form_data():
    with q.Pdf.new() as pdf:
        page = pdf.add_blank_page()
        font = pdf.make_indirect(q.Dictionary(Type=q.Name.Font, Subtype=q.Name.Type1, BaseFont=q.Name.Helvetica))
        fields = q.Array()
        for i, (key, kind) in enumerate([('name', q.Name.Tx), ('city', q.Name.Ch), ('agree', q.Name.Btn)]):
            widget = q.Dictionary(Type=q.Name.Annot, Subtype=q.Name.Widget, T=key, FT=kind,
                                  F=4, Rect=[10, 10+i*50, 200, 40+i*50], P=page.obj)
            if key == 'city':
                widget.Opt = ['Hanoi', 'Hue']
                widget.Ff = 131072
            if key == 'agree':
                off = pdf.make_stream(b'q Q', Subtype=q.Name.Form, BBox=[0, 0, 20, 20])
                on = pdf.make_stream(b'0 0 20 20 re f', Subtype=q.Name.Form, BBox=[0, 0, 20, 20])
                widget.AP = q.Dictionary(N=q.Dictionary(Off=off, Yes=on))
                widget.AS = widget.V = q.Name.Off
            fields.append(pdf.make_indirect(widget))
        page.obj.Annots = fields
        pdf.Root.AcroForm = pdf.make_indirect(q.Dictionary(Fields=fields, DA='/Helv 12 Tf 0 g',
                                                            DR=q.Dictionary(Font=q.Dictionary(Helv=font))))
        return saved(pdf)


def test_form():
    data = form_data()
    result = execute(data, 'pdf.fill_form', {'fields': {'name': 'Ada', 'city': 'Hue', 'agree': True}})
    with q.open(BytesIO(result)) as pdf:
        assert [str(a.V) for a in pdf.pages[0].Annots] == ['Ada', 'Hue', '/Yes']
        assert pdf.pages[0].Annots[2].AS == q.Name.Yes
    flat = execute(result, 'pdf.flatten_form', {})
    with q.open(BytesIO(flat)) as pdf:
        assert '/AcroForm' not in pdf.Root and not pdf.pages[0].get('/Annots')
    assert 'Ada' in labels(flat)[0]
    for fields in [{'missing': 'no'}, {'agree': 'yes'}, {'city': 'invalid'}]:
        with pytest.raises(ValueError):
            execute(data, 'pdf.fill_form', {'fields': fields})


def test_redaction_verifier_rejects_unscrubbed_output(data):
    from core.pdf.engine_raster import _verify

    masks = [[(30, 40, 80, 100)], [], []]
    with pytest.raises(ValueError, match='unexpected content'):
        _verify(data, masks)
    with pytest.raises(ValueError, match='pixel verification'):
        _verify(execute(data, 'pdf.sanitize', {}), masks)


def test_reject_raster_budget_and_user_unit():
    large = execute(b'', 'pdf.create', {'width': 5000, 'height': 5000})
    with pytest.raises(ValueError, match='budget'):
        execute(large, 'pdf.sanitize', {})
    with q.Pdf.new() as pdf:
        pdf.add_blank_page().obj.UserUnit = 2
        with pytest.raises(ValueError, match='UserUnit'):
            execute(saved(pdf), 'pdf.redact', {'regions': [{'page': 1, 'bbox': [1, 2, 3, 4]}]})


def test_merge_cannot_import_protected_pdf(data):
    encrypted = execute(data, 'pdf.encrypt', {'password': 'private'})
    with pytest.raises(ValueError):
        execute(data, 'pdf.merge', {'documents': [b64encode(encrypted).decode()]})


def test_radio_and_raster_form_guard():
    with q.open(BytesIO(form_data())) as pdf:
        page = pdf.pages[0]
        field = pdf.make_indirect(q.Dictionary(FT=q.Name.Btn, Ff=32768, T='choice', Kids=q.Array(), V=q.Name.Off))
        for i, state in enumerate(['A', 'B']):
            appearance = q.Dictionary(Off=page.Annots[2].AP.N.Off)
            appearance['/' + state] = page.Annots[2].AP.N.Yes
            widget = pdf.make_indirect(q.Dictionary(
                Type=q.Name.Annot, Subtype=q.Name.Widget, Parent=field, P=page.obj, F=4,
                Rect=[20+i*30, 170, 40+i*30, 190], AP=q.Dictionary(N=appearance), AS=q.Name.Off,
            ))
            field.Kids.append(widget)
            page.Annots.append(widget)
        pdf.Root.AcroForm.Fields.append(field)
        data = saved(pdf)
    result = execute(data, 'pdf.fill_form', {'fields': {'choice': 'B'}})
    with q.open(BytesIO(result)) as pdf:
        assert str(pdf.Root.AcroForm.Fields[-1].V) == '/B'
        assert str(pdf.pages[0].Annots[-1].AS) == '/B'
    with pytest.raises(ValueError, match='flatten'):
        execute(result, 'pdf.sanitize', {})
    with pytest.raises(ValueError):
        execute(data, 'pdf.fill_form', {'fields': {'choice': 'C'}})
