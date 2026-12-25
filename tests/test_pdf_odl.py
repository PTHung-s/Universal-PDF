"""Optional native CLI integration, generated documents only."""
from io import BytesIO
import json
import os
import subprocess

import pikepdf
import pytest
from pydantic import ValidationError

from core.pdf import odl

NAME = 'pdf.extract_odl'


def fixture():
    with pikepdf.new() as pdf:
        for stream in [b'BT /F 12 Tf 50 300 Td (Hidden) Tj ET',
                       b'BT /F 24 Tf 50 430 Td (Report) Tj ET BT /F 12 Tf 50 380 Td (Body text goes here.) Tj ET '
                       b'50 60 200 100 re 150 60 m 150 160 l 50 110 m 250 110 l S '
                       b'BT /F 12 Tf 60 135 Td (Alpha) Tj 100 0 Td (Beta) Tj -100 -50 Td (One) Tj 100 0 Td (Two) Tj ET']:
            page = pdf.add_blank_page(page_size=(400, 500))
            page.Resources = pikepdf.Dictionary(Font=pikepdf.Dictionary(F=pikepdf.Dictionary(
                Type=pikepdf.Name.Font, Subtype=pikepdf.Name.Type1, BaseFont=pikepdf.Name.Helvetica)))
            page.Contents = pdf.make_stream(stream)
        pdf.docinfo['/Author'] = 'Private author'
        output = BytesIO()
        pdf.save(output)
        return output.getvalue()


def test_discovery(monkeypatch, tmp_path):
    if os.getenv('PDF_INTEL_ODL') != '1':
        assert not odl.SCHEMAS
        with pytest.raises(ValueError, match='unsupported_operation'):
            odl.execute(b'', NAME, {})
    monkeypatch.setattr(odl, '_ROOT', tmp_path)
    assert not odl._command()
    folder = tmp_path / ('Lib' if os.name == 'nt' else 'lib/python3.12') / 'site-packages/opendataloader_pdf/jar'
    folder.mkdir(parents=True)
    (folder / 'opendataloader-pdf-cli.jar').write_bytes(b'wrong jar')
    assert not odl._command()


@pytest.mark.parametrize('params', [{'page': 0}, {'page': True}, {'hybrid': 'remote'}, {'path': 'local'}])
def test_reject_options(params):
    with pytest.raises(ValidationError):
        odl.Extract.model_validate(params)


def test_bounds_and_cleanup(monkeypatch):
    monkeypatch.setattr(odl, 'SCHEMAS', {NAME: odl.Extract})
    monkeypatch.setattr(odl, '_LIMIT', 16)
    directories = []

    def oversized(cmd, *, cwd, timeout, env, **kwargs):
        assert timeout == 25 and 'JAVA_TOOL_OPTIONS' not in env
        directories.append(cwd)
        (cwd / 'source.json').write_bytes(b' ' * 17)

    monkeypatch.setattr(subprocess, 'run', oversized)
    with pytest.raises(ValueError, match='page outside document'):
        odl.execute(fixture(), NAME, {'page': 3})
    with pytest.raises(ValueError, match='output_limit'):
        odl.execute(fixture(), NAME, {})
    assert len(directories) == 1 and not directories[0].exists()


@pytest.mark.skipif(os.getenv('PDF_INTEL_ODL') != '1', reason='set PDF_INTEL_ODL=1 with pinned CLI installed')
def test_native_page():
    assert NAME in odl.SCHEMAS, 'missing Java 17+ or pinned OpenDataLoader JAR'
    output = odl.execute(fixture(), NAME, {'page': 2})
    assert output['page'] == 2 and output['engine'] == 'opendataloader-pdf@2.7.0'
    encoded = json.dumps(output, allow_nan=False)
    assert 'Hidden' not in encoded and 'Private author' not in encoded
    assert '# Report' in output['markdown'] and '|One|Two|' in output['markdown']
    heading, paragraph, table = output['document']['kids']
    assert [item['type'] for item in (heading, paragraph, table)] == ['heading', 'paragraph', 'table']
    assert heading['heading level'] == 1 and paragraph['content'] == 'Body text goes here.'
    assert table['bounding box'] == pytest.approx([49.5, 59.5, 250.5, 160.5])
    assert table['rows'][0]['cells'][1]['kids'][0]['content'] == 'Beta'
    assert set(output) == set(odl.CONTRACTS[NAME][1]['required'])
