"""Offline integrity checks for detached PDF signatures, without trust decisions."""
import ctypes as ct
import sys
from contextlib import ExitStack
from functools import lru_cache
from hashlib import sha256
from io import BytesIO
from pathlib import Path

import pikepdf as q

from . import MAX_BYTES, MAX_PAGES
from .engine_models import Params
from .inspection import _objects


class VerifySignatures(Params):
    """Check detached CMS signatures over the declared PDF byte ranges only."""


_TOOL = 'pdf.verify_signatures'
SCHEMAS = {_TOOL: VerifySignatures}
_MAX_CMS = 1024 * 1024
_MAX_SIGNATURES = 32
_FILTERS = ('adbe.pkcs7.detached', 'ETSI.CAdES.detached')
_STATUSES = ('intact', 'failed', 'invalid_range', 'unsupported', 'unavailable')
_ITEM = {
    'status': {'enum': list(_STATUSES)},
    'subfilter': {'enum': [*_FILTERS, 'other']},
    'unsigned_tail_bytes': {'type': ['integer', 'null'], 'minimum': 0},
}
_FIELDS = {
    'sha256': {'type': 'string', 'pattern': '^[0-9a-f]{64}$'},
    'count': {'type': 'integer', 'minimum': 0, 'maximum': _MAX_SIGNATURES},
    'trust_checked': {'const': False}, 'timestamps_checked': {'const': False},
    'signatures': {'type': 'array', 'maxItems': _MAX_SIGNATURES, 'items': {
        'type': 'object', 'additionalProperties': False, 'required': list(_ITEM), 'properties': _ITEM}},
}
CONTRACTS = {_TOOL: (
    'Check detached CMS signature integrity and report unsigned trailing bytes. Trust and timestamps are unchecked.',
    {'type': 'object', 'additionalProperties': False, 'required': list(_FIELDS), 'properties': _FIELDS},
)}


@lru_cache(maxsize=1)
def _openssl():
    """Bind only the OpenSSL 3 public CMS and memory BIO API."""
    if sys.platform == 'win32':
        library = Path(sys.base_prefix) / 'DLLs' / 'libcrypto-3.dll'
    else:
        library = 'libcrypto.3.dylib' if sys.platform == 'darwin' else 'libcrypto.so.3'
    ptr, integer = ct.c_void_p, ct.c_int
    try:
        lib = ct.CDLL(str(library))
        for name, result, args in (
            ('BIO_new_mem_buf', ptr, [ct.c_char_p, integer]), ('BIO_free', integer, [ptr]),
            ('BIO_ctrl_pending', ct.c_size_t, [ptr]), ('d2i_CMS_bio', ptr, [ptr, ptr]),
            ('CMS_ContentInfo_free', None, [ptr]), ('CMS_is_detached', integer, [ptr]),
            ('CMS_verify', integer, [ptr, ptr, ptr, ptr, ptr, ct.c_uint]), ('ERR_clear_error', None, []),
        ):
            function = getattr(lib, name)
            function.restype, function.argtypes = result, args
        return lib
    except (OSError, AttributeError):
        return None


def _verify(cms_bytes, content):
    lib = _openssl()
    if lib is None:
        return 'unavailable'
    # Both bytes arguments retain the backing storage until their BIOs are freed.
    with ExitStack() as cleanup:
        cleanup.callback(lib.ERR_clear_error)
        source = lib.BIO_new_mem_buf(cms_bytes, len(cms_bytes))
        if not source:
            return 'unavailable'
        cleanup.callback(lib.BIO_free, source)
        cms = lib.d2i_CMS_bio(source, None)
        if not cms:
            return 'failed'
        cleanup.callback(lib.CMS_ContentInfo_free, cms)
        padding = lib.BIO_ctrl_pending(source)
        if padding and any(cms_bytes[-padding:]):
            return 'failed'
        if lib.CMS_is_detached(cms) != 1:
            return 'unsupported'
        payload = lib.BIO_new_mem_buf(content, len(content))
        if not payload:
            return 'unavailable'
        cleanup.callback(lib.BIO_free, payload)
        # OpenSSL cms.h: CMS_BINARY | CMS_NO_SIGNER_CERT_VERIFY | CMS_NOCRL.
        # Keep verification of signed attributes and the content digest enabled.
        flags = 0x80 | 0x20 | 0x2000
        return 'intact' if lib.CMS_verify(cms, None, None, payload, None, flags) == 1 else 'failed'


def _check(data, obj):
    kind = obj.get('/SubFilter')
    subfilter = next((name for name in _FILTERS if kind == q.Name('/' + name)), 'other')
    item = dict(subfilter=subfilter, unsigned_tail_bytes=None, status='invalid_range')
    if subfilter == 'other' or obj.get('/Type') == q.Name.DocTimeStamp:
        return item | {'status': 'unsupported'}
    ranges, contents = obj.get('/ByteRange'), obj.get('/Contents')
    if not isinstance(ranges, q.Array) or len(ranges) != 4 or not isinstance(contents, q.String):
        return item
    if not all(type(n) is int for n in ranges):
        return item
    start, left, right, length = ranges
    end = right + length
    if start != 0 or not 0 < left < right < end <= len(data):
        return item
    if right - left > 2 * _MAX_CMS + 2:
        return item | {'status': 'unsupported'}
    # Require exactly one gap containing the parsed hex signature, including delimiters.
    gap = data[left:right]
    if not gap.startswith(b'<') or not gap.endswith(b'>'):
        return item
    cms = bytes(contents)
    if not cms or gap[1:-1].lower() != cms.hex().encode('ascii'):
        return item
    return item | {'unsigned_tail_bytes': len(data) - end, 'status': _verify(cms, data[:left] + data[right:end])}


def execute(data: bytes, name: str, params: dict) -> dict:
    if name not in SCHEMAS:
        raise ValueError('unsupported_operation')
    SCHEMAS[name].model_validate(params)
    if not isinstance(data, bytes) or not data.startswith(b'%PDF-') or len(data) > MAX_BYTES:
        raise ValueError('invalid_pdf')
    items = []
    try:
        with q.Pdf.open(BytesIO(data), attempt_recovery=False) as pdf:
            if pdf.is_encrypted:
                raise ValueError('encrypted_pdf')
            if not 1 <= len(pdf.pages) <= MAX_PAGES:
                raise ValueError('page_limit')
            for _, obj in _objects(pdf):
                if isinstance(obj, q.Dictionary) and ('/ByteRange' in obj or obj.get('/Type') in (
                        q.Name.Sig, q.Name.DocTimeStamp)):
                    if len(items) >= _MAX_SIGNATURES:
                        raise ValueError('output_limit')
                    items.append(_check(data, obj))
    except q.PasswordError as exc:
        raise ValueError('encrypted_pdf') from exc
    except q.PdfError as exc:
        raise ValueError('invalid_pdf') from exc
    return dict(sha256=sha256(data).hexdigest(), count=len(items), signatures=items,
                trust_checked=False, timestamps_checked=False)
