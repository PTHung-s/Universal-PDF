"""Native markup and CSV review round trips."""

import csv
from base64 import b64decode
from hashlib import sha256
from io import BytesIO, StringIO

import pikepdf as q
import pytest
from pypdf import PdfReader

from core.pdf import engine, review


def save(pdf, **kwargs):
    output = BytesIO()
    pdf.save(output, **kwargs)
    return output.getvalue()


@pytest.fixture
def data():
    with q.new() as pdf:
        page = pdf.add_blank_page()
        page.Annots = [pdf.make_indirect(q.Dictionary(Subtype=q.Name.Link, Rect=[1, 1, 2, 2],
                                                    A=q.Dictionary(S=q.Name.JavaScript, JS='private script')))]
        pdf.add_blank_page()
        return engine.execute(save(pdf), 'pdf.add_annotation', {
            'page': 1, 'bbox': [10, 10, 50, 50], 'kind': 'note', 'contents': '=1+2',
        })


def edit(data, op, **kwargs):
    return review.execute(data, 'pdf.' + op, {'page': 1, 'index': 1, **kwargs})


def summary(data, **params):
    report = review.execute(data, 'pdf.review_summary', params)
    assert report['mime_type'] == 'text/csv'
    assert report['sha256'] == sha256(data).hexdigest()
    rows = list(csv.DictReader(StringIO(b64decode(report['data_base64'], validate=True).decode('utf-8-sig'))))
    assert len(rows) == report['count']
    return report['text'], rows


def test_summary_and_reply(data):
    assert summary(data, page=2) == ('', [])
    result = edit(data, 'reply_annotation', author='  @user', contents='Hi, "there"\nChào')
    text, rows = summary(result)
    assert len(rows) == 2 and 'private script' not in text
    assert rows[0]['index'] == '1' and rows[0]['contents'] == "'=1+2"
    assert rows[1]['parent_index'] == '1' and rows[1]['author'] == "'  @user"
    assert rows[1]['contents'] == 'Hi, "there" Chào' and 'Chào' in text
    annots = PdfReader(BytesIO(result)).pages[0]['/Annots']
    note = annots[2].get_object()
    assert note['/Subtype'] == '/Text' and note['/RT'] == '/R' and note['/IRT']['/NM'] == annots[1].get_object()['/NM']
    assert note['/Contents'] == 'Hi, "there"\nChào' and '/A' not in note and '/AA' not in note
    assert summary(edit(result, 'reply_annotation', index=2, contents='Nested'))[1][-1]['parent_index'] == '2'
    description, schema = review.describe('pdf.review_summary')
    assert description and set(schema['required']) == set(review.execute(data, 'pdf.review_summary', {}))


def test_status_history(data):
    first = edit(data, 'set_review_status', status='accepted', author='Test')
    second = edit(first, 'set_review_status', status='completed', author='Test')
    assert [row['status'] for row in summary(second)[1]] == ['', 'Accepted', 'Completed']
    with q.open(BytesIO(second)) as pdf:
        items = pdf.pages[0].Annots
        assert '/State' not in items[1]
        for i in [2, 3]:
            assert items[i].IRT.objgen == items[1].objgen and items[i].F & 2
            assert str(items[i].StateModel) == 'Review' and str(items[i].T) == 'Test'
        assert items[2].NM != items[3].NM
    with pytest.raises(ValueError):
        edit(second, 'reply_annotation', index=2, contents='Bad target')


def test_lock(data):
    result = edit(edit(data, 'reply_annotation', contents='Review'), 'lock_annotation')
    with q.open(BytesIO(result)) as pdf:
        assert pdf.pages[0].Annots[1].F == 4 | 128 | 512
    assert summary(result)[1][0]['protected'] == 'yes'
    with pytest.raises(ValueError):
        edit(result, 'reply_annotation', index=2, contents='Blocked by ancestor')
    with pytest.raises(ValueError):
        edit(result, 'set_review_status', status='completed')
    with pytest.raises(ValueError):
        engine.execute(result, 'pdf.delete_annotation', {'page': 1, 'index': 1})


@pytest.mark.parametrize('flags', [64, 128, 512])
def test_preexisting_protection(data, flags):
    with q.open(BytesIO(data)) as pdf:
        pdf.pages[0].Annots[1].F = flags
        with pytest.raises(ValueError, match='protected'):
            edit(save(pdf), 'reply_annotation', contents='Blocked')


def test_source_guards(data):
    with q.open(BytesIO(data)) as pdf:
        encrypted = save(pdf, encryption=q.Encryption(owner='owner', user=''))
        with pytest.raises(ValueError):
            summary(encrypted)
        with pytest.raises(ValueError):
            edit(encrypted, 'lock_annotation')
        pdf.Root.Signature = pdf.make_indirect(q.Dictionary(Type=q.Name.Sig, ByteRange=[0, 2, 3, 4]))
        signed = save(pdf)
        assert len(summary(signed)[1]) == 1
        with pytest.raises(ValueError, match='signed'):
            edit(signed, 'lock_annotation')


def test_cycle(data):
    with q.open(BytesIO(data)) as pdf:
        target = pdf.pages[0].Annots[1]
        target.IRT = target
        cycle = save(pdf)
    with pytest.raises(ValueError, match='thread'):
        edit(cycle, 'lock_annotation')
    assert summary(cycle)[1][0]['parent_index'] == '1'


@pytest.mark.parametrize('op, params', [
    ('lock_annotation', {'index': 0}), ('lock_annotation', {'index': 2}), ('lock_annotation', {'page': 3}),
    ('lock_annotation', {'locked': False}), ('lock_annotation', {'index': True}),
    ('set_review_status', {'status': 'approved'}), ('reply_annotation', {'contents': ' '}),
    ('reply_annotation', {'contents': 'ok', 'author': 'A\nB'}), ('reply_annotation', {'contents': 'a\x00'}),
])
def test_reject(data, op, params):
    with pytest.raises(ValueError):
        edit(data, op, **params)
