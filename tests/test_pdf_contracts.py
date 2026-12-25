"""Exercise discovery independently of optional OCR models and layout dependencies."""
import json
from base64 import b64encode

import pytest

from core.pdf import formats, inspection, intelligence, reading
from core.pdf.contracts import describe
from test_pdf_reading import fixture


ADAPTERS = {name: adapter for adapter in (reading, formats, inspection, intelligence) for name in adapter.SCHEMAS}
NAMES = sorted(set(ADAPTERS) | {'pdf.ocr', 'pdf.ocr_pages', 'pdf.extract_complex'})


@pytest.mark.parametrize('name', NAMES)
def test_read_contract_coverage(name):
    description, schema = describe(name)
    assert description and description != describe('pdf.unknown')[0]
    assert schema['type'] == 'object'
    for branch in schema.get('oneOf', [schema]):
        assert branch['required'] and branch['additionalProperties'] is False
    assert json.loads(json.dumps(schema)) == schema


def test_discovery_is_isolated():
    assert describe('pdf.unknown')[1] == {'type': 'object'}
    describe('pdf.read')[1]['properties']['pages'].clear()
    assert describe('pdf.read_range')[1]['properties']['pages']['type'] == 'array'


@pytest.fixture(scope='module')
def sample():
    return fixture(rotation=90), b64encode(fixture(title='Edited')).decode('ascii')


@pytest.mark.parametrize('name', sorted(ADAPTERS))
def test_real_results(name, sample):
    data, other = sample
    args = dict(format='rtf', pages=[1], page=1, start_page=1, end_page=2, query='Sample', other_base64=other, bbox=[20, 30, 380, 470])
    adapter = ADAPTERS[name]
    params = {k: args[k] for k, field in adapter.SCHEMAS[name].model_fields.items() if field.is_required()}
    output = json.loads(json.dumps(adapter.execute(data, name, params), allow_nan=False))
    schema = describe(name)[1]
    assert any(set(output) == set(case['required']) for case in schema.get('oneOf', [schema]))
    validator = pytest.importorskip('jsonschema').Draft202012Validator
    validator.check_schema(schema)
    validator(schema).validate(output)


def test_alternative_shapes(sample):
    validator = pytest.importorskip('jsonschema').Draft202012Validator
    data, _ = sample
    for name, source, params in [
        ('pdf.extract_tables', data, {'format': 'csv'}),
        ('pdf.extract_images', data, {'include_data': True}),
        ('pdf.validate', fixture(encrypted=True), {}),
        ('pdf.validate', b'not a PDF', {}),
    ]:
        validator(describe(name)[1]).validate(reading.execute(source, name, params))
    report = reading.execute(data, 'pdf.verify_redaction', {'query': 'absent'})
    report['secure_redaction_verified'] = True
    assert not validator(describe('pdf.verify_redaction')[1]).is_valid(report)
