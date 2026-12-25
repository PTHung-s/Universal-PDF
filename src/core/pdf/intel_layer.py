"""Invisible, font-file-free Unicode text layer for scanned pages."""
from io import BytesIO
from itertools import groupby

import pikepdf as pdf

from . import MAX_BYTES


def _font(doc, chars):
    # Empty Type 3 glyphs with unit advance. Text is never interpolated into PDF syntax.
    glyph = doc.make_stream(b'1000 0 0 0 1000 1000 d1\n')
    names = [pdf.Name(f'/g{i}') for i in range(1, len(chars) + 1)]
    cmap = ['/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
            '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
            '/CMapName /OCR-UCS def /CMapType 2 def', '1 begincodespacerange <00> <FF> endcodespacerange',
            f'{len(chars)} beginbfchar']
    cmap.extend(f'<{i:02X}> <{c.encode("utf-16-be").hex()}>' for i, c in enumerate(chars, 1))
    cmap.append('endbfchar endcmap CMapName currentdict /CMap defineresource pop end end')
    return doc.make_indirect(pdf.Dictionary(
        Type=pdf.Name.Font, Subtype=pdf.Name.Type3, FontBBox=[0, 0, 1000, 1000],
        FontMatrix=[.001, 0, 0, .001, 0, 0], FirstChar=1, LastChar=len(chars),
        Widths=[1000] * len(chars), Resources=pdf.Dictionary(),
        CharProcs=pdf.Dictionary({str(name): glyph for name in names}),
        Encoding=pdf.Dictionary(Type=pdf.Name.Encoding, Differences=[1, *names]),
        ToUnicode=doc.make_stream('\n'.join(cmap).encode('ascii'))))


def overlay(data, *results):
    if not results or any(not row['elements'] for row in results):
        raise ValueError('no OCR text')
    with pdf.open(BytesIO(data), attempt_recovery=False) as doc:
        for row in results:
            _add_layer(doc, row)
        output = BytesIO()
        doc.save(output)
        if output.tell() > MAX_BYTES:
            raise ValueError('output_limit')
        return output.getvalue()


def _add_layer(doc, result):
    page = doc.pages[result['page'] - 1]
    chars = sorted(set(''.join(line['text'] for line in result['elements'])))
    codes = {}
    for start in range(0, len(chars), 100):
        chunk = chars[start:start + 100]
        name = page.add_resource(_font(doc, chunk), pdf.Name.Font, prefix='OCR')
        codes.update({c: (str(name), i) for i, c in enumerate(chunk, 1)})
    ops = ['q BT 3 Tr 0 Tc 0 Tw 100 Tz 0 Ts']
    for line in result['elements']:
        x, y, u, v = line['bbox']
        n = len(line['text'])
        w, h = u - x, v - y
        # Advance along the displayed baseline in unrotated PDF coordinates.
        tm = {0: (w/n, 0, 0, h, x, y), 90: (0, h/n, -w, 0, u, y),
              180: (-w/n, 0, 0, -h, u, v), 270: (0, -h/n, w, 0, x, v)}[result['rotation']]
        ops.append(' '.join(f'{a:.6f}' for a in tm) + ' Tm')
        for font, group in groupby((codes[c] for c in line['text']), key=lambda pair: pair[0]):
            encoded = bytes(i for _, i in group).hex()
            ops.append(f'{font} 1 Tf <{encoded}> Tj')
    ops.append('ET Q')
    page.contents_add(b'q\n', prepend=True)
    page.contents_add(('\nQ\n' + '\n'.join(ops) + '\n').encode('ascii'))
