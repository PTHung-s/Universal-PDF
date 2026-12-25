"""Generate real detached CMS signatures without retaining keys or user documents."""
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from io import BytesIO

import jsonschema
import pikepdf as q
import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import pkcs7
from pydantic import ValidationError

from core.pdf import signatures


TOOL = 'pdf.verify_signatures'


def report(data):
    result = signatures.execute(data, TOOL, {})
    jsonschema.validate(result, signatures.CONTRACTS[TOOL][1])
    assert result['sha256'] == sha256(data).hexdigest()
    assert result['trust_checked'] is result['timestamps_checked'] is False
    assert result['count'] == len(result['signatures'])
    return result['signatures']


@pytest.fixture(scope='module')
def signed():
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, 'Test signer')])
    now = datetime.now(timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(1).not_valid_before(now - timedelta(days=1)).not_valid_after(now + timedelta(days=1))
            .sign(key, hashes.SHA256()))
    placeholder = b'\x00' * 4096
    raw = BytesIO()
    with q.new() as pdf:
        page = pdf.add_blank_page()
        pdf.docinfo.Title = 'Signed fixture'
        sig = pdf.make_indirect(q.Dictionary(Type=q.Name.Sig, Filter=q.Name('/Adobe.PPKLite'),
            SubFilter=q.Name('/adbe.pkcs7.detached'), ByteRange=[0, 11111111, 22222222, 33333333],
            Contents=q.String(placeholder)))
        field = pdf.make_indirect(q.Dictionary(Type=q.Name.Annot, Subtype=q.Name.Widget, FT=q.Name.Sig,
            T='Signature1', V=sig, Rect=[0, 0, 0, 0], P=page.obj))
        page.Annots = [field]
        pdf.Root.AcroForm = q.Dictionary(Fields=[field], SigFlags=3)
        pdf.save(raw)
    data = raw.getvalue()
    left = data.index(b'<' + b'00' * len(placeholder) + b'>')
    right = left + 2 * len(placeholder) + 2
    data = data.replace(b'11111111 22222222 33333333', f'{left:8} {right:8} {len(data)-right:8}'.encode())
    cms = (pkcs7.PKCS7SignatureBuilder().set_data(data[:left] + data[right:]).add_signer(cert, key, hashes.SHA256())
           .sign(serialization.Encoding.DER, [pkcs7.PKCS7Options.DetachedSignature, pkcs7.PKCS7Options.Binary]))
    return data[:left+1] + cms.ljust(len(placeholder), b'\0').hex().encode() + data[right-1:]


def test_signed_and_changed(signed):
    if signatures._openssl() is None:
        pytest.skip('OpenSSL 3 libcrypto unavailable')
    assert report(signed) == [dict(status='intact', subfilter='adbe.pkcs7.detached', unsigned_tail_bytes=0)]
    changed = signed.replace(b'Signed fixture', b'Signed fixturE')
    assert report(changed)[0]['status'] == 'failed'
    tail = b'\n% later data\n'
    assert report(signed + tail) == [dict(status='intact', subfilter='adbe.pkcs7.detached', unsigned_tail_bytes=len(tail))]
    assert report(signed.replace(b'00000000>', b'00000001>'))[0]['status'] == 'failed'


def test_malformed_unsupported_and_missing_backend(signed, monkeypatch):
    assert report(signed.replace(b'/ByteRange [ 0 ', b'/ByteRange [ 1 '))[0]['status'] == 'invalid_range'
    assert report(signed.replace(b'adbe.pkcs7.detached', b'xxxx.pkcs7.detached'))[0]['status'] == 'unsupported'
    monkeypatch.setattr(signatures, '_openssl', lambda: None)
    assert report(signed)[0]['status'] == 'unavailable'


def test_unsigned_and_invalid():
    raw = BytesIO()
    with q.new() as pdf:
        pdf.add_blank_page()
        pdf.save(raw)
    assert report(raw.getvalue()) == []
    with pytest.raises(ValidationError):
        signatures.execute(raw.getvalue(), TOOL, {'trust': True})
    with pytest.raises(ValueError, match='invalid_pdf'):
        report(b'bad document')
