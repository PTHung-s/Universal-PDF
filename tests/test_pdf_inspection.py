"""Structural inspection against in-memory PDFs including shared and cyclic objects."""

import json
from hashlib import sha256
from io import BytesIO

import pikepdf as q
import pytest
from pydantic import ValidationError

from core.pdf import inspection
from core.pdf.inspection import SCHEMAS, execute


def _save(pdf, **options):
    output = BytesIO()
    pdf.save(output, compress_streams=False, **options)
    return output.getvalue()


@pytest.fixture
def sample():
    with q.new() as pdf:
        page = pdf.add_blank_page()
        image = pdf.make_stream(b'RGB', Type=q.Name.XObject, Subtype=q.Name.Image, Width=1, Height=1,
                                BitsPerComponent=8, ColorSpace=q.Name.DeviceRGB)
        page.Resources = q.Dictionary(XObject=q.Dictionary(Im=image, Shared=image))
        page.Contents = pdf.make_stream(b'q /Im Do Q')
        pdf.attachments['one.txt'] = b'secret payload'
        pdf.attachments['two.txt'] = b'another payload'
        script = pdf.make_indirect(q.Dictionary(S=q.Name.JavaScript, JS='secret script'))
        script.Next = [q.Dictionary(S=q.Name.Launch, F='secret target'), script]
        pdf.Root.OpenAction = script
        layer = pdf.make_indirect(q.Dictionary(Type=q.Name.OCG, Name='Draft'))
        pdf.Root.OCProperties = q.Dictionary(OCGs=[layer], D=q.Dictionary(OFF=[layer]))
        page.Annots = [q.Dictionary(Subtype=q.Name.Link, F=2, Rect=[0, 0, 10, 10],
                                    AA=q.Dictionary(U=q.Dictionary(S=q.Name.URI, URI='secret uri')))]
        pdf.docinfo.Title = 'Fixture'
        pdf.Root.Lang = 'en-US'
        pdf.Root.MarkInfo = q.Dictionary(Marked=True)
        pdf.Root.StructTreeRoot = q.Dictionary(Type=q.Name.StructTreeRoot,
                                              K=[q.Dictionary(S=q.Name.Figure, Alt='Blue'),
                                                 q.Dictionary(S=q.Name.Figure, Alt=' ')])
        return _save(pdf)


@pytest.mark.parametrize('name', SCHEMAS)
def test_only_metadata(sample, name):
    result = execute(sample, name, {})
    assert result['sha256'] == sha256(sample).hexdigest()
    report = json.dumps(result, allow_nan=False)
    assert 'secret' not in report and 'another payload' not in report
    with pytest.raises(ValidationError):
        execute(sample, name, {'extract': True})


def test_inventory(sample):
    result = execute(sample, 'pdf.list_attachments', {})
    assert result['count'] == 2 and not result['truncated']
    assert {item['name'] for item in result['attachments']} == {'one.txt', 'two.txt'}
    assert sorted(item['declared_bytes'] for item in result['attachments']) == [14, 15]
    limited = execute(sample, 'pdf.list_attachments', {'limit': 1})
    assert limited['truncated'] and limited['count'] == 2 and len(limited['attachments']) == 1
    for limit in [0, 501, True]:
        with pytest.raises(ValidationError):
            execute(sample, 'pdf.list_attachments', {'limit': limit})


def test_attachment_annotation_with_undecodable_payload():
    with q.new() as pdf:
        page = pdf.add_blank_page()
        payload = pdf.make_stream(b'opaque payload', Filter=q.Name.Unsupported)
        spec = q.Dictionary(F='bad\nname', EF=q.Dictionary(F=payload))
        page.Annots = [q.Dictionary(Subtype=q.Name.FileAttachment, Rect=[0, 0, 10, 10], FS=spec)]
        data = _save(pdf)
    report = execute(data, 'pdf.list_attachments', {})
    assert report['attachments'] == [dict(name='bad?name', mime_type='', declared_bytes=None, encoded_bytes=14)]
    assert execute(data, 'pdf.audit_space_usage', {})['categories']['attachments']['encoded_bytes'] == 14


def test_actions(sample):
    result = execute(sample, 'pdf.audit_hidden_content', {})
    assert result['actions'] == {'JavaScript': 1, 'Launch': 1, 'URI': 1}
    assert result['indicators']['open_action'] == result['indicators']['additional_actions'] == 1
    assert result['indicators']['hidden_or_invisible_annotation'] == 1
    assert result['indicators']['embedded_file'] == 2
    assert result['indicators']['layer_off_entries'] == result['indicators']['optional_content'] == 1
    assert not result['safety_verified']


def test_accessibility(sample):
    report = execute(sample, 'pdf.audit_accessibility', {})
    assert all(report['checks'].values())
    assert report['figures'] == 2 and report['figures_without_alt'] == report['image_streams'] == 1
    assert not report['conformance_verified'] and report['manual_review_required']
    with q.new() as pdf:
        pdf.add_blank_page()
        assert not any(execute(_save(pdf), 'pdf.audit_accessibility', {})['checks'].values())


def test_shared_storage(sample):
    result = execute(sample, 'pdf.audit_space_usage', {})
    categories = result['categories']
    assert categories['images'] == {'streams': 1, 'encoded_bytes': 3}
    assert categories['attachments'] == {'streams': 2, 'encoded_bytes': 29}
    assert categories['contents']['encoded_bytes'] == len(b'q /Im Do Q')
    assert sum(c['encoded_bytes'] for c in categories.values()) == result['stream_bytes']
    assert result['remaining_bytes'] + result['stream_bytes'] == result['file_bytes'] == len(sample)


def test_rejections(sample, monkeypatch):
    with pytest.raises(ValueError, match='unsupported_operation'):
        execute(sample, 'pdf.extract_attachments', {})
    with pytest.raises(ValueError, match='invalid_pdf'):
        execute(b'bad', 'pdf.list_attachments', {})
    with q.new() as pdf:
        pdf.add_blank_page()
        encrypted = _save(pdf, encryption=q.Encryption(owner='test', user=''))
        with pytest.raises(ValueError, match='encrypted_pdf'):
            execute(encrypted, 'pdf.list_attachments', {})
    monkeypatch.setattr(inspection, '_MAX_VISITS', 8)
    with pytest.raises(ValueError, match='output_limit'):
        execute(sample, 'pdf.list_attachments', {})
