"""Round-trip PDF structure edits through independent readers."""

from io import BytesIO

import pikepdf as q
import pytest
from pypdf import PdfReader

from core.pdf.inspection import execute as inspect
from core.pdf.structure_edit import SCHEMAS, execute


def _save(pdf, **kwargs):
    buf = BytesIO()
    pdf.save(buf, **kwargs)
    return buf.getvalue()


@pytest.fixture
def data():
    with q.new() as pdf:
        for i in range(4):
            page = pdf.add_blank_page()
            page.Contents = pdf.make_stream(f'{i} 0 10 10 re f'.encode())
        pdf.Root.ViewerPreferences = q.Dictionary(HideToolbar=True)
        pdf.Root.MarkInfo = q.Dictionary(Marked=True)
        tree = pdf.make_indirect(q.Dictionary(Type=q.Name.StructTreeRoot))
        group = pdf.make_indirect(q.Dictionary(Type=q.Name.StructElem, S=q.Name.Sect, P=tree))
        group.K = [pdf.make_indirect(q.Dictionary(Type=q.Name.StructElem, S=q.Name.Figure, P=group, Alt='Existing')),
                   pdf.make_indirect(q.Dictionary(Type=q.Name.StructElem, S=q.Name.Figure, P=group))]
        tree.K = group
        pdf.Root.StructTreeRoot = tree
        with pdf.open_outline() as outline:
            outline.root.append(q.OutlineItem('Old', 0))
        return _save(pdf)


def test_repair(data):
    assert inspect(data, 'pdf.audit_accessibility', {})['figures_without_alt'] == 1
    result = execute(data, 'pdf.repair_accessibility', {
        'title': 'Hướng dẫn', 'language': 'vi-VN', 'display_document_title': True,
        'figure_alt_text': [{'figure': 2, 'text': 'Sơ đồ'}],
    })
    report = inspect(result, 'pdf.audit_accessibility', {})
    assert all(report['checks'].values()) and report['figures_without_alt'] == 0
    assert not report['conformance_verified']
    with q.open(BytesIO(result)) as pdf:
        assert str(pdf.docinfo.Title) == 'Hướng dẫn' and str(pdf.Root.Lang) == 'vi-VN'
        assert pdf.Root.ViewerPreferences.HideToolbar and pdf.Root.ViewerPreferences.DisplayDocTitle
        assert [str(f.Alt) for f in pdf.Root.StructTreeRoot.K.K] == ['Existing', 'Sơ đồ']
    result = execute(result, 'pdf.repair_accessibility', {'display_document_title': False})
    with q.open(BytesIO(result)) as pdf:
        assert pdf.Root.ViewerPreferences.DisplayDocTitle is False


def test_bookmarks(data):
    result = execute(data, 'pdf.set_bookmarks', {'bookmarks': [
        {'page': 2, 'title': 'Section'}, {'page': 3, 'title': 'Child', 'level': 2},
        {'page': 4, 'title': 'End'},
    ]})
    reader = PdfReader(BytesIO(result))
    first, children, last = reader.outline
    entries = [first, children[0], last]
    assert [item.title for item in entries] == ['Section', 'Child', 'End']
    assert [reader.get_destination_page_number(item) for item in entries] == [1, 2, 3]
    with q.open(BytesIO(result)) as pdf:
        assert '/A' not in pdf.Root.Outlines.First and '/Dest' in pdf.Root.Outlines.First
    cleared = execute(result, 'pdf.set_bookmarks', {'bookmarks': []})
    assert PdfReader(BytesIO(cleared)).outline == []


def test_page_labels(data):
    result = execute(data, 'pdf.set_page_labels', {'ranges': [
        {'page': 1, 'style': 'roman_lower'}, {'page': 3, 'prefix': 'P-', 'start': 5},
        {'page': 4, 'prefix': 'End', 'style': 'none'},
    ]})
    reader = PdfReader(BytesIO(result))
    assert reader.page_labels == ['i', 'ii', 'P-5', 'End']
    assert reader.outline[0].title == 'Old'
    cleared = execute(result, 'pdf.set_page_labels', {'ranges': []})
    assert PdfReader(BytesIO(cleared)).page_labels == ['1', '2', '3', '4']


@pytest.mark.parametrize('name, params', [
    ('pdf.repair_accessibility', {'language': 'en'}),
    ('pdf.set_bookmarks', {'bookmarks': [{'title': 'New', 'page': 1}]}),
    ('pdf.set_page_labels', {'ranges': [{'page': 1, 'style': 'alpha_upper'}]}),
])
def test_preservation_and_protection(data, name, params):
    assert SCHEMAS[name].model_json_schema()['additionalProperties'] is False
    result = execute(data, name, params)
    with q.open(BytesIO(result)) as check:
        assert [p.Contents.read_bytes() for p in check.pages] == [f'{i} 0 10 10 re f'.encode() for i in range(4)]
    with q.open(BytesIO(data)) as pdf:
        encrypted = _save(pdf, encryption=q.Encryption(owner='private', user=''))
        with pytest.raises(ValueError, match='owner'):
            execute(encrypted, name, params)
        pdf.Root.Signature = pdf.make_indirect(q.Dictionary(Type=q.Name.Sig, ByteRange=[0, 4, 6, 2]))
        with pytest.raises(ValueError, match='signed'):
            execute(_save(pdf), name, params)


@pytest.mark.parametrize('name, params', [
    ('repair_accessibility', {}), ('repair_accessibility', {'language': 'bad tag'}),
    ('repair_accessibility', {'title': '   '}), ('repair_accessibility', {'marked': True}),
    ('repair_accessibility', {'figure_alt_text': [{'figure': 3, 'text': 'missing'}]}),
    ('repair_accessibility', {'figure_alt_text': [{'figure': 1, 'text': 'duplicate'}] * 2}),
    ('set_bookmarks', {'bookmarks': [{'page': 1, 'title': 'Test', 'url': 'https://example.com'}]}),
    ('set_bookmarks', {'bookmarks': [{'page': 1, 'title': 'Test', 'level': 2}]}),
    ('set_bookmarks', {'bookmarks': [{'page': 5, 'title': 'Test'}]}),
    ('set_page_labels', {'ranges': [{'page': 2}]}),
    ('set_page_labels', {'ranges': [{'page': 1}, {'page': 1}]}),
    ('set_page_labels', {'ranges': [{'page': 1}, {'page': 5}]}),
    ('set_page_labels', {'ranges': [{'page': True}]}),
    ('set_page_labels', {'ranges': [{'page': 1, 'style': 'none'}]}),
])
def test_reject(data, name, params):
    with pytest.raises(ValueError):
        execute(data, 'pdf.' + name, params)


def test_cyclic_tree(data):
    with q.open(BytesIO(data)) as pdf:
        pdf.Root.StructTreeRoot.K.K = pdf.Root.StructTreeRoot.K
        with pytest.raises(ValueError, match='ambiguous'):
            execute(_save(pdf), 'pdf.repair_accessibility', {'figure_alt_text': [{'figure': 1, 'text': 'New'}]})
