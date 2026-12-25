"""Run the opt-in tests with PDF_INTEL_DOCLING=1 in the Docling environment."""
from hashlib import sha256
import json
import os
import socket

from jsonschema import Draft202012Validator
import pytest

from core.pdf import docling_adapter as adapter
from test_pdf_reading import fixture


NAME = 'pdf.extract_docling'
optional = pytest.mark.skipif(os.environ.get('PDF_INTEL_DOCLING') != '1', reason='Docling disabled')


def test_contract_and_allowlist(monkeypatch):
    Draft202012Validator.check_schema(adapter.CONTRACTS[NAME][1])
    if os.environ.get('PDF_INTEL_DOCLING') != '1':
        assert not adapter.SCHEMAS
    monkeypatch.setattr(adapter, 'SCHEMAS', {})
    with pytest.raises(ValueError, match='unsupported_operation'):
        adapter.execute(b'', NAME, {'page': 1})


@optional
@pytest.mark.parametrize('rotation', [0, 90, 180, 270])
def test_native_geometry(rotation, monkeypatch):
    def deny_network(*args):
        pytest.fail('network access during extraction')
    monkeypatch.setattr(socket.socket, 'connect', deny_network)
    data = fixture(rotation=rotation)
    output = adapter.execute(data, NAME, {'page': 1})
    Draft202012Validator(adapter.CONTRACTS[NAME][1]).validate(output)
    assert output['sha256'] == sha256(data).hexdigest()
    assert output['bbox'] == [20, 30, 380, 470]
    assert 'Sample' in output['text'] and 'a = b + 2' in output['text']
    assert 'base64' not in json.dumps(output, allow_nan=False)
    elements = output['elements']
    assert [e['reading_order'] for e in elements] == list(range(1, len(elements) + 1))
    image, = [e for e in elements if e['type'] == 'image']
    assert image['text'] is None and image['bbox'] == pytest.approx([50, 400, 70, 420])
    title, = [e for e in elements if e['text'] == 'Sample']
    assert title['bbox'][0] == pytest.approx(80)
    assert title['bbox'][1] < 420 < title['bbox'][3]


@optional
def test_worker_round_trip():
    from threading import Event
    from core.pdf.registry import validate
    from core.pdf.runner import _invoke

    params = {'page': 1}
    tool = validate(NAME, params, write=False)
    assert not tool.mutating
    header = json.dumps({'kind': 'read', 'commands': [{'operation': NAME, 'params': params}]}).encode()
    payload = _invoke(header, fixture(), Event(), 50)
    assert payload[:1] == b'J', payload[:64]
    output = json.loads(payload[1:])
    Draft202012Validator(tool.describe(NAME)['output_schema']).validate(output)
    assert output['engine'] == 'docling-parse' and 'Sample' in output['text']


@optional
def test_page_selection_and_limits(monkeypatch):
    data = fixture()
    blank = adapter.execute(data, NAME, {'page': 2})
    assert blank['elements'] == [] and blank['text'] == ''
    for args in [{'page': 0}, {'page': 3}, {'page': 1, 'url': 'https://example.invalid'}]:
        with pytest.raises(ValueError):
            adapter.execute(data, NAME, args)
    with pytest.raises(ValueError, match='encrypted_pdf'):
        adapter.execute(fixture(encrypted=True), NAME, {'page': 1})
    monkeypatch.setattr(adapter, '_MAX_TEXT', 5)
    with pytest.raises(ValueError, match='output_limit'):
        adapter.execute(data, NAME, {'page': 1})
