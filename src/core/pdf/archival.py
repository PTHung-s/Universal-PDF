"""Local PDF/A validation and checked conversion inside the PDF worker."""
from hashlib import sha256
from io import BytesIO
from typing import Literal

import pikepdf as q
from pydantic import Field, field_validator

from . import MAX_BYTES, MAX_PAGES
from .contracts import BOOL, COUNT, TEXT, array, nullable, obj, result
from .engine_models import Params
from .inspection import _hidden

try:
    from pikepdf import pdfa
except ImportError:  # Minimal installations may omit the PDF/A extra.
    pdfa = None


class ConvertPdfa(Params):
    """Convert to PDF/A with sRGB. May discard metadata, hidden annotations, scripts and presentations."""

    profile: Literal['1b', '2b', '3b'] = '2b'
    accept_data_loss: Literal[True]

    @field_validator('accept_data_loss', mode='before')
    @classmethod
    def explicit_consent(cls, value):
        if value is not True:
            raise ValueError('Explicit approval required for PDF/A repairs')
        return value


class ValidatePdfa(Params):
    """Validate original bytes against one PDF/A profile. Preflight alone never proves compliance."""

    profile: Literal['1b', '2b', '3b'] = '2b'
    limit: int = Field(default=25, ge=1, le=100)


SCHEMAS = {'pdf.validate_pdfa': ValidatePdfa}
WRITE_SCHEMAS = {'pdf.convert_pdfa': ConvertPdfa} if pdfa is not None else {}
CONTRACTS = {
    'pdf.validate_pdfa': (
        'Local pikepdf PDF/A verdict and structural indicators. Unsupported checks are inconclusive.',
        result(profile={'enum': ['1b', '2b', '3b']}, validator=nullable(TEXT),
               verdict={'enum': ['pass', 'fail', 'not_checked', 'unavailable']},
               preflight=obj(metadata_stream=BOOL, output_intents=COUNT, javascript_actions=COUNT,
                             embedded_file_entries=COUNT),
               violations=COUNT, unsupported=COUNT, truncated=BOOL,
               findings=array(obj(kind={'enum': ['violation', 'unsupported']}, rule=TEXT,
                                  location=TEXT, message=TEXT))),
    ),
}


class _BoundedOutput(BytesIO):
    def write(self, data):
        if self.tell() + len(data) > MAX_BYTES:
            raise ValueError('output_limit')
        return super().write(data)


def _process(data, args):
    if not isinstance(data, bytes) or not data.startswith(b'%PDF-') or len(data) > MAX_BYTES:
        raise ValueError('invalid_pdf')
    try:
        with q.Pdf.open(BytesIO(data), attempt_recovery=False) as pdf:
            if pdf.is_encrypted:
                raise ValueError('encrypted_pdf')
            if not 1 <= len(pdf.pages) <= MAX_PAGES:
                raise ValueError('page_limit')
            if isinstance(args, ConvertPdfa):
                if any(isinstance(obj, q.Dictionary) and '/ByteRange' in obj for obj in pdf.objects):
                    raise ValueError('signed_document')
                if pdfa is None:
                    raise ValueError('pdfa_unavailable')
                output = _BoundedOutput()
                try:
                    # save validates the serialized candidate before copying it to output.
                    report = pdfa.save(pdf, output, args.profile)
                except pdfa.PdfaError as exc:
                    raise ValueError('pdfa_validation_failed') from exc
                if not report.passed:
                    raise ValueError('pdfa_validation_failed')
                return output.getvalue()
            hidden = _hidden(pdf)
            intents = pdf.Root.get('/OutputIntents')
            return dict(metadata_stream=isinstance(pdf.Root.get('/Metadata'), q.Stream),
                        output_intents=len(intents) if isinstance(intents, q.Array) else 0,
                        javascript_actions=hidden['actions'].get('JavaScript', 0),
                        embedded_file_entries=hidden['indicators'].get('embedded_file', 0))
    except q.PasswordError as exc:
        raise ValueError('encrypted_pdf') from exc
    except q.PdfError as exc:
        raise ValueError('invalid_pdf') from exc


def _finding(item):
    # Internal exceptions can include file paths, stream contents and environment details.
    if item.rule == 'pikepdf:internal':
        return dict(kind='unsupported', rule=item.rule, location='', message='Validator could not finish this check.')

    def clean(text):
        return ''.join(c if c.isprintable() else '?' for c in text[:256])

    return dict(kind=item.kind, rule=clean(item.rule), location=clean(item.where), message=clean(item.message))


def execute(data: bytes, name: str, params: dict) -> dict | bytes:
    if name == 'pdf.convert_pdfa':
        return _process(data, ConvertPdfa.model_validate(params))
    if name not in SCHEMAS:
        raise ValueError('unsupported_operation')
    args = ValidatePdfa.model_validate(params)
    output = dict(profile=args.profile, preflight=_process(data, args), sha256=sha256(data).hexdigest())
    if pdfa is None:
        return output | dict(validator=None, verdict='unavailable', violations=0, unsupported=0,
                             findings=[], truncated=False)
    report = pdfa.validate_written(BytesIO(data), args.profile)
    violations = sum(item.kind == 'violation' for item in report.findings)
    return output | dict(validator=f'pikepdf {q.__version__}', verdict=report.verdict,
                         violations=violations, unsupported=len(report.findings) - violations,
                         findings=[_finding(item) for item in report.findings[:args.limit]],
                         truncated=len(report.findings) > args.limit)
