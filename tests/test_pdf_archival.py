"""Real original-byte PDF/A reports, conversion and fail-closed behavior."""
from hashlib import sha256
from io import BytesIO

import jsonschema
import pikepdf as q
import pytest
from pydantic import ValidationError

from core.pdf import archival

READ = 'pdf.validate_pdfa'
WRITE = 'pdf.convert_pdfa'
CONSENT = {'accept_data_loss': True}


def sample(*, signed=False, encrypted=False, font=False):
    with q.new() as pdf:
        page = pdf.add_blank_page()
        page.Contents = pdf.make_stream(b'q 1 0 0 rg 10 20 50 80 re f Q')
        if signed:
            pdf.Root.Signature = pdf.make_indirect(q.Dictionary(ByteRange=[0, 1, 10, 2]))
        if font:
            page.Resources = q.Dictionary(Font=q.Dictionary(F1=q.Dictionary(
                Type=q.Name.Font, Subtype=q.Name.Type1, BaseFont=q.Name.Helvetica)))
            page.Contents = pdf.make_stream(b'BT /F1 12 Tf 40 40 Td (hello) Tj ET')
        out = BytesIO()
        pdf.save(out, encryption=q.Encryption(owner='test', user='read') if encrypted else False)
        return out.getvalue()


def validate(data, **params):
    report = archival.execute(data, READ, params)
    jsonschema.validate(report, archival.CONTRACTS[READ][1])
    assert report['sha256'] == sha256(data).hexdigest()
    return report


@pytest.mark.parametrize('profile', ['1b', '2b', '3b'])
def test_actual_profile_round_trip(profile):
    original = sample()
    report = validate(original, profile=profile, limit=1)
    assert report['verdict'] == 'fail' and report['violations'] > 0
    assert len(report['findings']) == 1 and report['truncated']
    assert not report['preflight']['metadata_stream']
    converted = archival.execute(original, WRITE, CONSENT | {'profile': profile})
    assert original != converted and converted.startswith(b'%PDF-')
    with q.open(BytesIO(converted)) as converted_pdf:
        assert len(converted_pdf.pages) == 1
        assert b'10 20 50 80 re f' in converted_pdf.pages[0].Contents.read_bytes()
    result = validate(converted, profile=profile)
    assert result['verdict'] == 'pass' and result['findings'] == []
    assert result['preflight']['metadata_stream'] and result['preflight']['output_intents'] == 1
    assert validate(converted, profile='1b' if profile == '2b' else '2b')['verdict'] != 'pass'


def test_reject_nonembedded_font():
    with pytest.raises(ValueError, match='pdfa_validation_failed'):
        archival.execute(sample(font=True), WRITE, CONSENT)


@pytest.mark.parametrize('params', [{}, {'accept_data_loss': False}, {'accept_data_loss': 1},
                                    CONSENT | {'profile': '4'}, CONSENT | {'path': 'local.pdf'}])
def test_explicit_consent_and_closed_schema(params):
    with pytest.raises(ValidationError):
        archival.execute(sample(), WRITE, params)


def test_guards(monkeypatch):
    with pytest.raises(ValueError, match='signed_document'):
        archival.execute(sample(signed=True), WRITE, CONSENT)
    for name, params in [(READ, {}), (WRITE, CONSENT)]:
        with pytest.raises(ValueError, match='encrypted_pdf'):
            archival.execute(sample(encrypted=True), name, params)
        with pytest.raises(ValueError, match='invalid_pdf'):
            archival.execute(b'%PDF-invalid', name, params)
    data = sample()
    monkeypatch.setattr(archival, 'MAX_BYTES', len(data))
    with pytest.raises(ValueError, match='output_limit'):
        archival.execute(data, WRITE, CONSENT)


def test_missing_dependency_is_preflight_only(monkeypatch):
    monkeypatch.setattr(archival, 'pdfa', None)
    report = validate(sample())
    assert report['validator'] is None and report['verdict'] == 'unavailable'
    assert not report['preflight']['metadata_stream']
    with pytest.raises(ValueError, match='pdfa_unavailable'):
        archival.execute(sample(), WRITE, CONSENT)


def test_internal_failure_stays_inconclusive_and_private(monkeypatch):
    pdfa = archival.pdfa
    incomplete = pdfa.Report(pdfa.Flavour.PDFA_2B,
                             [pdfa.Finding('pikepdf:internal', 'private', 'secret', 'unsupported')])
    monkeypatch.setattr(pdfa, 'validate_written', lambda *_: incomplete)
    report = validate(sample())
    assert report['verdict'] == 'not_checked' and report['unsupported'] == 1
    assert 'private' not in str(report) and 'secret' not in str(report)


def test_worker_archival_boundary_and_signature_contract():
    import json
    import threading
    from core.pdf import registry, runner

    def invoke(kind, data, *commands):
        header = json.dumps(dict(kind=kind, commands=commands)).encode()
        return runner._invoke(header, data, threading.Event(), 30)

    write = dict(operation=WRITE, params=CONSENT)
    assert invoke('preview', sample(), write, write) == b'Epdfa_must_be_last'
    result = invoke('preview', sample(), write)
    assert result.startswith(b'P%PDF-')
    names = [READ, 'pdf.verify_signatures']
    output = invoke('read', result[1:], *(dict(operation=name, params={}) for name in names))
    assert output.startswith(b'J')
    reports = json.loads(output[1:])
    assert reports[0]['verdict'] == 'pass' and reports[1]['signatures'] == []
    for name, report in zip(names, reports):
        jsonschema.validate(report, registry.tools()[name].describe(name)['output_schema'])
