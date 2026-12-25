"""Offline PDF release inventory. Run from platform with the project interpreter."""
import argparse
import base64
import hashlib
import json
import re
import subprocess
import sys
from collections import defaultdict
from importlib.metadata import distribution
from pathlib import Path
from urllib.parse import quote

from fontTools.ttLib import TTFont
from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / 'docs/pdf'
LOCK = 'client/package-lock.json'
PINS = {'pikepdf': '10.19.0', 'pypdf': '6.16.2', 'pypdfium2': '5.13.0', 'fpdf2': '2.8.7', 'openpyxl': '3.1.5'}
FONTS = {'.ttf', '.otf', '.woff', '.woff2', '.ttc', '.otc', '.eot', '.pfb', '.pfa'}


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def props(**values):
    return [{'name': 'pdf:' + k, 'value': str(v)} for k, v in values.items() if v is not None]


class Audit:
    def __init__(self):
        self.components = {}
        self.texts = defaultdict(list)
        self.wasm = {}
        self.font_sources = {}

    def add(self, ref, name, version=None, license_id=None, kind='library', data=None, **fields):
        item = {'type': kind, 'bom-ref': ref, 'name': name, 'properties': props(**fields)}
        if ref in self.components:
            raise ValueError(ref)
        if version:
            item['version'] = version
        if ref.startswith('pkg:'):
            item['purl'] = ref
        if license_id:
            item['licenses'] = [{'expression': license_id}]
        if data is not None:
            item['hashes'] = [{'alg': 'SHA-256', 'content': sha(data)}]
        self.components[ref] = item
        return item

    def notice(self, ref, path, text):
        text = '\n'.join(line.rstrip(' \t') for line in text.replace('\r\n', '\n').split('\n')).rstrip('\n')
        if not text.strip():
            raise ValueError(path)
        source = f'{ref} / {path}'
        if source in self.texts[text]:
            return
        self.texts[text].append(source)
        self.components[ref]['properties'] += props(notice=path + ' #' + sha(text.encode()))

    def font(self, path, label, parent=None):
        ref = 'font:' + label
        fields = {}
        if path.suffix.lower() in {'.ttf', '.otf', '.woff', '.woff2'}:
            with TTFont(path, lazy=True) as font:
                for key, index in [('copyright', 0), ('family', 1), ('licenseText', 13), ('licenseURL', 14)]:
                    fields[key] = font['name'].getDebugName(index)
                fields['fsType'] = font['OS/2'].fsType if 'OS/2' in font else None
        data = path.read_bytes()
        if parent:
            self.font_sources[sha(data)] = parent
        else:
            parent = self.font_sources.get(sha(data))
        ofl = parent and parent.startswith('pkg:npm/%40embedpdf/fonts-')
        self.add(ref, label, license_id='OFL-1.1' if ofl else None, kind='file', data=data,
                 parent=parent, review='verify embedding and provenance' if not ofl or fields.get('fsType') != 0 else None, **fields)
        if fields.get('copyright'):
            self.notice(ref, 'name ID 0', fields['copyright'])

    def npm(self, base, raw):
        # Scope is limited to the PDF engines and their supporting packages.
        packages = json.loads(raw)['packages']
        direct = packages['']['dependencies']
        for key, entry in sorted(packages.items()):
            package = key.split('node_modules/')[-1]
            if not (package.startswith(('@embedpdf/', '@pdf-lib/')) or package in {'pdf-lib', 'fflate', 'preact', 'pako', 'tslib'}):
                continue
            folder = ROOT / 'client' / key
            if not folder.resolve().is_relative_to((ROOT / 'client/node_modules').resolve()):
                raise ValueError(key)
            manifest = json.loads((folder / 'package.json').read_bytes())
            name, version = key.split('node_modules/')[-1], entry['version']
            if (manifest['name'], manifest['version']) != (name, version):
                raise ValueError('Installed release differs from lock: ' + key)
            ref = f'pkg:npm/{quote(name)}@{version}'
            license_id = entry.get('license')
            if not license_id and name == '@embedpdf/plugin-form' and (folder / 'LICENSE').read_bytes().startswith(b'MIT License'):
                license_id = 'MIT'
            if license_id not in ('MIT', 'OFL-1.1', '(MIT AND Zlib)', '0BSD'):
                raise ValueError('Review license: ' + key)
            item = self.add(ref, name, version, license_id, path=key, lockLicense=entry.get('license', 'missing'),
                            role='direct' if key == 'node_modules/' + name and name in direct else 'transitive',
                            resolved=entry['resolved'])
            item['hashes'] = [{'alg': 'SHA-512', 'content': base64.b64decode(entry['integrity'].removeprefix('sha512-'), validate=True).hex()}]
            for path in sorted(folder.iterdir()):
                if path.is_file() and re.search('licen[sc]e|notice|copyright', path.name, re.I):
                    self.notice(ref, path.name, path.read_text('utf8'))
            if name == 'pako':
                for js in sorted((folder / 'lib/zlib').glob('*.js')):
                    head = re.search(r'(?m)(?:^//[^\n]*\n)+', js.read_text('utf8'))
                    if head and 'Permission is granted' in head[0]:
                        self.notice(ref, js.name, head[0])
            if name in ('@pdf-lib/fontkit', '@pdf-lib/standard-fonts'):
                self.notice(ref, 'README.md (declaration only)', (folder / 'README.md').read_text('utf8').split('## License')[-1].strip())
            if name == '@pdf-lib/fontkit':
                item['properties'] += props(review='missing standalone MIT notice and bundled provenance')
            bundles = {'@pdf-lib/fontkit': 'fontkit.es.js', 'pdf-lib': 'pdf-lib.esm.js', '@embedpdf/snippet': '*.js'}
            if name in bundles:
                for js in sorted((folder / 'dist').glob(bundles[name])):
                    comments = re.findall(r'/\*.*?\*/|(?:^ *//[^\n]*\n)+', js.read_text('utf8'), re.S | re.M)
                    for block in sorted(set(c.strip() for c in comments)):
                        if 'copyright' in block.lower() and 'licens' in block.lower():
                            self.notice(ref, 'dist/' + js.name, block)
            if not any(p['name'] == 'pdf:notice' for p in item['properties']):
                raise ValueError('Missing notices: ' + key)
            for path in sorted(folder.rglob('*')):
                rel = path.relative_to(folder)
                if 'node_modules' in rel.parts:
                    continue
                label = key + '/' + rel.as_posix()
                if path.suffix.lower() in FONTS:
                    self.font(path, label, ref)
                if path.suffix == '.wasm':
                    data = path.read_bytes()
                    self.wasm[name] = sha(data)
                    self.add('wasm:' + label, label, kind='file', data=data, parent=ref,
                             review='BSD and Apache texts supplied, incomplete component mapping')
        if set(self.wasm) != {'@embedpdf/pdfium', '@embedpdf/snippet'} or len(set(self.wasm.values())) != 1:
            raise ValueError('Review changed PDFium copies')
        binary = (ROOT / 'client/node_modules/@embedpdf/pdfium/dist/pdfium.wasm').read_bytes()
        for item in self.components.values():
            if item['bom-ref'].startswith('wasm:'):
                adobe = re.search(rb'% Copyright [^\r]+Adobe Systems Incorporated\r% All Rights Reserved\.', binary)
                if not adobe:
                    raise ValueError('Review Adobe attribution')
                self.notice(item['bom-ref'], 'embedded PostScript', adobe[0].decode().replace('\r', '\n'))
                for marker in ('libpng', 'zlib', 'FREETYPE_PROPERTIES', 'openjpeg.h', 'ChromFixedOTF', 'Chrome Symbol',
                               'Chrom Sans OTF', 'Chrom Serif OTF', 'ChromDingbatsOTF', 'begincmap'):
                    if marker.encode() not in binary:
                        raise ValueError(marker)
                    item['properties'] += props(unverifiedString=marker)
        public = ROOT / 'client/public/pdfium.wasm'
        if public.exists() and public.read_bytes() != binary:
            raise ValueError('Public PDFium differs from installed WASM')

    def python(self):
        queue = list(PINS)
        seen = set()
        while queue:
            name = queue.pop(0)
            if name in seen:
                continue
            seen.add(name)
            dist = distribution(name)
            if name in PINS and dist.version != PINS[name]:
                raise ValueError('Unexpected release: ' + name)
            ref = f'pkg:pypi/{name}@{dist.version}'
            license_id = dist.metadata.get('License-Expression') or dist.metadata['License']
            if name == 'pypdfium2':
                license_id = 'Apache-2.0 OR BSD-3-Clause'
            if name == 'defusedxml':
                license_id = 'PSF-2.0'
            item = self.add(ref, name, dist.version, license_id, role='direct' if name in PINS else 'transitive',
                            location='venv' if Path(dist.locate_file('')).is_relative_to(sys.prefix) else 'inherited',
                            wheel=dist.read_text('WHEEL').strip())
            for raw in dist.requires or []:
                req = Requirement(raw)
                if req.marker is None or req.marker.evaluate({'extra': ''}):
                    dep = canonicalize_name(req.name)
                    if distribution(dep).version not in req.specifier:
                        raise ValueError(raw)
                    queue.append(dep)
                    item['properties'] += props(requires=raw)
            if name in ('pikepdf', 'pypdfium2') and 'win_amd64' not in dist.read_text('WHEEL'):
                raise ValueError('Review platform mapping: ' + name)
            if name == 'pikepdf':
                for lib, version, terms in [('qpdf', '12.4.4', 'Apache-2.0'), ('OpenSSL', '3.6.0', 'Apache-2.0'),
                                            ('zlib', '1.3.1', 'Zlib'), ('libjpeg-turbo', None, 'IJG AND BSD-3-Clause AND Zlib'),
                                            ('msvcp140', '14.x', None), ('veraPDF profiles', None, 'CC-BY-4.0'),
                                            ('pdfminer.six encoding table', None, 'MIT')]:
                    self.add('pikepdf:' + lib, lib, version, terms, parent=ref, evidence='Windows third-party-licenses/README.md')
            if name == 'lxml':
                for lib, terms in [('iconv', 'LGPL-2.1-only'), ('zlib', 'Zlib'), ('libxml2', 'MIT'), ('libxslt', 'MIT'), ('libexslt', 'MIT')]:
                    self.add('lxml:' + lib, lib, license_id=terms, parent=ref, evidence='LICENSES.txt binary wheels', review='confirm linkage and exact terms')
            credits = set()
            for f in sorted(dist.files or [], key=str):
                path = str(f)
                if '.dist-info/licenses/' in path or path.endswith(('.dist-info/LICENSE', '.LICENSE', '.dist-info/LICENCE.rst', '.dist-info/LICENCE.python')):
                    self.notice(ref, path, f.read_text(encoding='latin1' if f.name == 'freetype.txt' else 'utf8'))
                if '/BUILD_LICENSES/' in path:
                    lib = f.stem
                    key = 'native-pdfium:' + lib
                    if key not in self.components:
                        self.add(key, lib, parent='file:pypdfium2_raw/pdfium.dll')
                    self.components[key]['properties'] += props(evidence=path)
                if name == 'pypdfium2' and f.suffix == '.py':
                    credits.update(line for line in f.read_text(encoding='utf8').splitlines()[:12] if 'SPDX-' in line)
                if f.suffix in ('.dll', '.pyd', '.icc'):
                    version = None
                    if path == 'pypdfium2_raw/pdfium.dll':
                        v = json.loads(dist.locate_file('pypdfium2_raw/version.json').read_text('utf8'))
                        version = '.'.join(str(v[k]) for k in ('major', 'minor', 'build', 'patch'))
                    self.add('file:' + path, path, version, kind='file', data=f.read_binary(), parent=ref)
            if credits:
                self.notice(ref, 'source headers', '\n'.join(sorted(credits)))
            if not any(p['name'] == 'pdf:notice' for p in item['properties']):
                raise ValueError('Missing wheel notices: ' + name)

    def render(self, base):
        raw = (ROOT / LOCK).read_bytes()
        if sys.platform != 'win32' or sys.version_info[:2] != (3, 12):
            raise ValueError('This evidence mapping covers Windows CPython 3.12 wheels only')
        self.npm(base, raw)
        self.python()
        for path in sorted(set(git('ls-files', '-co', '--exclude-standard', '-z').decode().split('\0'))):
            if Path(path).suffix.lower() in FONTS and (ROOT / path).is_file():
                self.font(ROOT / path, path)
                if 'licenses' not in self.components['font:' + path]:
                    raise ValueError('Review unmatched local font: ' + path)
        notices = ['# PDF third-party notices', '', 'Generated from installed releases. See LICENSE_AUDIT.md for open issues before distribution.', '',
                   'This software is based in part on the work of the Independent JPEG Group.',
                   'This software uses the FreeType Project (www.freetype.org).',
                   'The TIFF LZW code includes software developed by the University of California, Berkeley.', '']
        for text, paths in self.texts.items():
            notices.extend(['## Notice ' + sha(text.encode()), '', *['- `' + p + '`' for p in paths], '', '````text', text, '````', ''])
        md = '\n'.join(notices)
        bom = {'bomFormat': 'CycloneDX', 'specVersion': '1.5', 'version': 1,
               'metadata': {'properties': props(base=base, lockSha256=sha(raw), noticesSha256=sha(md.encode()), review='incomplete')},
               'components': list(self.components.values())}
        return {'THIRD_PARTY_NOTICES.md': md, 'SBOM.cdx.json': json.dumps(bom, indent=2, ensure_ascii=False) + '\n'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--write', action='store_true', help='replace generated files instead of checking')
    args = parser.parse_args()
    base = 'standalone-pdf-packages'
    audit = Audit()
    for name, text in audit.render(base).items():
        path = DOCS / name
        if args.write:
            path.write_text(text, encoding='utf8', newline='\n')
        elif not path.exists() or path.read_text('utf8') != text:
            sys.exit('Missing or stale: ' + name)
    print(f'{len(audit.components)} entries, {len(audit.texts)} unique notices. Redistribution review remains open.')


if __name__ == '__main__':
    main()
