"""Optional OpenDataLoader native CLI. Never import the wheel or start a hybrid service."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory

from .engine_models import PageNumber, Params


class Extract(Params):
    page: PageNumber = 1


_NAME = 'pdf.extract_odl'
_ENGINE = 'opendataloader-pdf@2.7.0'
_SHA256 = '69c9a63964fee62f4894c09d8016126dadcfbf09d6e09799c8f14a31f630b08e'
_ROOT = Path(__file__).resolve().parents[3] / '.venv-odl'
_LIMIT = 4 << 20
CONTRACTS = {_NAME: (
    'Extract one digital page as Markdown and ordered native OpenDataLoader JSON with layout and tables. No OCR.',
    {'type': 'object', 'required': ['engine', 'page', 'markdown', 'document'], 'additionalProperties': False,
     'properties': {'engine': {'const': _ENGINE}, 'page': {'type': 'integer', 'minimum': 1},
                    'markdown': {'type': 'string'}, 'document': {
                        'type': 'object', 'required': ['kids'], 'additionalProperties': False,
                        'properties': {'kids': {'type': 'array', 'items': {'type': 'object'}}}}}},
)}


def _command():
    java = shutil.which('java')
    if not java:
        return ()
    try:
        release = Path(java).resolve().parents[1] / 'release'
        version = next(line for line in release.read_text().splitlines() if line.startswith('JAVA_VERSION="'))
        if int(version.split('"')[1].split('.')[0]) < 17:
            return ()
        packages = 'Lib/site-packages' if os.name == 'nt' else 'lib/python*/site-packages'
        jar, = _ROOT.glob(f'{packages}/opendataloader_pdf/jar/opendataloader-pdf-cli.jar')
        with jar.open('rb') as stream:
            if hashlib.file_digest(stream, 'sha256').hexdigest() != _SHA256:
                return ()
        return (java, '-Xmx384m', '-XX:+UseSerialGC', '-XX:-UsePerfData', '-XX:ActiveProcessorCount=2',
                '-XX:CompressedClassSpaceSize=64m', '-XX:ReservedCodeCacheSize=64m', '-XX:+ExitOnOutOfMemoryError',
                '-Djava.awt.headless=true', '-Djava.io.tmpdir=.', '-Duser.home=.', '-Dpdfbox.fontcache=.',
                '-jar', str(jar), '--quiet', '--hybrid', 'off', '--image-output', 'off', '--threads', '1',
                '--format', 'json,markdown', '--output-dir', '.')
    except (OSError, ValueError, StopIteration, IndexError):
        return ()


_COMMAND = _command() if os.environ.get('PDF_INTEL_ODL') == '1' else ()
SCHEMAS = {_NAME: Extract} if _COMMAND else {}


def _read(path: Path):
    with path.open('rb') as stream:
        raw = stream.read(_LIMIT + 1)
    if len(raw) > _LIMIT:
        raise ValueError('output_limit')
    return raw.decode('utf-8')


def execute(data: bytes, operation: str, params: dict) -> dict:
    from .worker import inspect
    if operation not in SCHEMAS:
        raise ValueError('unsupported_operation')
    page = Extract.model_validate(params).page
    if page > inspect(data)['page_count']:
        raise ValueError('page outside document')
    with TemporaryDirectory(prefix='odl-') as directory:
        root = Path(directory)
        (root / 'source.pdf').write_bytes(data)
        env = {k: v for k, v in os.environ.items() if k.upper() in {'SYSTEMROOT', 'WINDIR', 'LANG', 'LC_ALL'}}
        env.update(HOME=directory, TMPDIR=directory, TEMP=directory, TMP=directory)
        subprocess.run([*_COMMAND, '--pages', str(page), 'source.pdf'], cwd=root, env=env,
                       stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                       timeout=25, check=True)
        kids = json.loads(_read(root / 'source.json'))['kids']
        if not isinstance(kids, list) or any(not isinstance(k, dict) or k.get('page number', page) != page for k in kids):
            raise ValueError('invalid extraction')
        return {'engine': _ENGINE, 'page': page, 'markdown': _read(root / 'source.md'), 'document': {'kids': kids}}
