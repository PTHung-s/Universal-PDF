"""Static HTML and EPUB 3. PDF input is only interpolated as escaped text."""

import re
from datetime import datetime, timezone
from html import escape
from io import BytesIO
from uuid import uuid4
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile


def xml_text(text):
    return escape(re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]', '\ufffd', text))


def html(pages):
    header = (
        '<!doctype html><html><head><meta charset="utf-8">'
        '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; base-uri \'none\'; form-action \'none\'">'
        '<title>PDF export</title></head><body>'
    )
    sections = ''.join(f'<section><h2>Page {n}</h2><pre>{xml_text(text)}</pre></section>' for n, text in pages)
    return (header + sections + '</body></html>').encode()


def _xhtml(title, content):
    return (
        '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">'
        f'<head><title>{title}</title></head><body>{content}</body></html>'
    )


def epub(pages):
    stream = BytesIO()
    with ZipFile(stream, 'w', ZIP_DEFLATED) as archive:
        archive.writestr('mimetype', 'application/epub+zip', compress_type=ZIP_STORED)
        archive.writestr('META-INF/container.xml',
                         '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
                         '<rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/>'
                         '</rootfiles></container>')
        items, spine, links = [], [], []
        for n, text in pages:
            path = f'p{n}.xhtml'
            body = '<br/>'.join(xml_text(text).split('\n'))
            archive.writestr(path, _xhtml(f'Page {n}', f'<h1>Page {n}</h1><p>{body}</p>'))
            items.append(f'<item id="p{n}" href="{path}" media-type="application/xhtml+xml"/>')
            spine.append(f'<itemref idref="p{n}"/>')
            links.append(f'<li><a href="{path}">Page {n}</a></li>')
        nav = '<nav epub:type="toc"><h1>Pages</h1><ol>' + ''.join(links) + '</ol></nav>'
        archive.writestr('nav.xhtml', _xhtml('Pages', nav))
        modified = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
        archive.writestr('book.opf', (
            '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">'
            '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
            f'<dc:identifier id="id">urn:uuid:{uuid4()}</dc:identifier>'
            '<dc:title>PDF export</dc:title><dc:language>und</dc:language>'
            f'<meta property="dcterms:modified">{modified}</meta></metadata>'
            '<manifest><item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>'
            + ''.join(items) + '</manifest><spine>' + ''.join(spine) + '</spine></package>'
        ))
    return stream.getvalue()


def rtf(pages, limit):
    """Write only literal text and page breaks. Unicode escapes use signed UTF-16 units."""
    from struct import iter_unpack
    out = BytesIO(br'{\rtf1\ansi\uc1 ')
    out.seek(0, 2)
    escapes = {92: br'\\', 123: br'\{', 125: br'\}', 10: br'\par ', 9: br'\tab '}
    for index, (_, text) in enumerate(pages):
        if index:
            out.write(br'\page ')
        normalized = text.replace('\r\n', '\n').replace('\r', '\n')
        for (unit,) in iter_unpack('<h', normalized.encode('utf-16-le')):
            if unit in escapes:
                out.write(escapes[unit])
            elif 32 <= unit <= 126:
                out.write(bytes([unit]))
            elif unit < 0 or unit > 127:
                out.write(br'\u%d?' % unit)
            if out.tell() >= limit:
                raise ValueError('output_limit')
    out.write(b'}')
    if out.tell() > limit:
        raise ValueError('output_limit')
    return out.getvalue()
