"""Native glyph runs and document resources. Semantic labels are heuristics."""

import ctypes as ct
import re
from statistics import median

from pypdf.generic import ContentStream
from pypdfium2 import raw

from .read_geometry import box, png, union


def element(page, kind, index, bounds, text=None, **extra):
    return dict(page=page, element_id=f'p{page}-{kind}-{index}', type=kind, text=text, bbox=bounds,
                source='native', confidence=None, reading_order=None, font_family=None, font_size=None,
                color=None) | extra


def style(tp, i):
    name = ct.create_string_buffer(512)
    size = raw.FPDFText_GetFontInfo(tp, i, name, len(name), None)
    family = name.value.decode('utf8', 'replace') if 1 < size <= len(name) else None
    channels = [ct.c_uint() for _ in range(4)]
    color = None
    if raw.FPDFText_GetFillColor(tp, i, *channels):
        color = '#' + ''.join(f'{c.value:02x}' for c in channels[:3])
    return dict(font_family=family, font_size=raw.FPDFText_GetFontSize(tp, i) or None, color=color)


def blocks(tp, page):
    lines, spans, glyphs = [], [], []
    count = 0

    def flush():
        nonlocal count
        if not glyphs:
            return
        count += 1
        if count > 5000:
            raise ValueError('Too many text spans')
        i = glyphs[0][0]
        spans.append(element(page, 'span', i, union(g[2] for g in glyphs), ''.join(g[1] for g in glyphs), **style(tp, i)))
        glyphs.clear()

    def newline():
        flush()
        if spans:
            first = spans[0]
            text = ''.join(s['text'] for s in spans).strip()
            lines.append(element(page, 'paragraph', len(lines), union(s['bbox'] for s in spans), text,
                                 spans=spans.copy(), **{k:first[k] for k in ('font_size', 'font_family', 'color')}))
            spans.clear()

    previous = None
    space = False
    for i in range(tp.count_chars()):
        code = raw.FPDFText_GetUnicode(tp, i)
        char = chr(code) if 0 < code <= 0x10ffff and not 0xd800 <= code <= 0xdfff else '\ufffd'
        if char in '\r\n':
            newline()
            previous = None
            space = False
            continue
        if char.isspace():
            space = True
            continue
        bounds = box(tp.get_charbox(i))
        obj = raw.FPDFText_GetTextObject(tp, i)
        key = ct.cast(obj, ct.c_void_p).value
        if previous:
            old, old_key = previous
            size = max(1, raw.FPDFText_GetFontSize(tp, i))
            if bounds[0] - old[2] > max(5, size * .8) or (old_key != key and abs(bounds[1] - old[1]) > size * .65):
                newline()
            elif old_key != key:
                flush()
        glyphs.append((i, (' ' if space and (spans or glyphs) else '') + char, bounds))
        previous, space = (bounds, key), False
    newline()
    typical = median([line['font_size'] for line in lines if line['font_size']] or [12])
    for i, line in enumerate(lines):
        text = line['text']
        if re.match(r'^(?:[-•▪]|\d+[.)])\s+', text):
            line['type'] = 'list_item'
        elif re.search(r'[∫∑√≈≤≥]|\w\s*=\s*[-+\w(]', text):
            line['type'] = 'formula'
        elif (line['font_size'] or 0) >= 1.25 * typical:
            line['type'] = 'heading'
        line['reading_order'] = i + 1
    return lines


def annotations(pdf_page, page):
    refs = pdf_page.get('/Annots', [])
    if len(refs) > 2000:
        raise ValueError('Too many annotations')
    result = []
    for i, ref in enumerate(refs):
        item = ref.get_object()
        subtype = str(item.get('/Subtype', '')).lstrip('/')
        kind = {'Link':'link', 'Widget':'form_field'}.get(subtype, 'annotation')
        record = element(page, kind, i, box(item['/Rect']) if '/Rect' in item else None,
                         str(item.get('/Contents', ''))[:4096], subtype=subtype)
        if kind == 'link':
            action = item['/A'] if '/A' in item else {}
            dest = item.get('/Dest', action.get('/D'))
            record['uri'] = str(action.get('/URI', ''))[:4096] or None
            record['destination'] = dest if isinstance(dest, str) else None
            record['target_page'] = None
            if isinstance(dest, list) and dest and hasattr(dest[0], 'idnum') and action.get('/S', '/GoTo') == '/GoTo':
                target = pdf_page.pdf.get_page_number(dest[0])
                if target is not None:
                    record['target_page'] = target + 1
        if kind == 'form_field':
            names = []
            field = item
            for _ in range(16):
                if '/T' in field:
                    names.insert(0, str(field['/T'])[:256])
                if '/FT' in field:
                    record.setdefault('field_type', str(field['/FT']).lstrip('/'))
                if '/V' in field and isinstance(field['/V'], (str, int, float)):
                    record.setdefault('value', str(field['/V'])[:4096])
                if '/Parent' not in field:
                    break
                field = field['/Parent']
            record['name'] = '.'.join(names)
        result.append(record)
    return result


def missing_fonts(pdf_page, number):
    """Resolve Tf operands in page streams and referenced Form XObjects."""
    missing, seen = set(), set()

    def visit(stream, resources, depth):
        if stream is None:
            return
        if depth > 12 or len(seen) > 512:
            raise ValueError('Too many nested forms')
        font_map = resources['/Font'] if '/Font' in resources else {}
        objects = resources['/XObject'] if '/XObject' in resources else {}
        for operands, operator in stream.operations:
            if operator == b'Tf' and operands:
                name = operands[0]
                if name not in font_map or not hasattr(font_map[name], 'get'):
                    missing.add(str(name))
            if operator == b'Do' and operands and operands[0] in objects:
                obj = objects[operands[0]]
                if obj.get('/Subtype') == '/Form':
                    nested = obj['/Resources'] if '/Resources' in obj else resources
                    if (id(obj), id(nested)) not in seen:
                        seen.add((id(obj), id(nested)))
                        visit(ContentStream(obj, pdf_page.pdf), nested, depth + 1)

    visit(pdf_page.get_contents(), pdf_page['/Resources'] if '/Resources' in pdf_page else {}, 0)
    return [dict(page=number, resource=name) for name in sorted(missing)]


def fonts(pdf_page, page):
    found, seen = [], set()

    def visit(resources, depth):
        if depth > 12 or len(seen) > 512:
            raise ValueError('Too many nested resources')
        if id(resources) in seen:
            return
        seen.add(id(resources))
        font_map = resources['/Font'] if '/Font' in resources else {}
        for key, ref in font_map.items():
            font = ref.get_object()
            desc = font['/DescendantFonts'][0].get_object() if font.get('/DescendantFonts') else font
            descriptor = desc['/FontDescriptor'] if '/FontDescriptor' in desc else {}
            embedded = any(k in descriptor for k in ('/FontFile', '/FontFile2', '/FontFile3')) or '/CharProcs' in desc
            found.append(dict(page=page, resource=str(key), name=str(font.get('/BaseFont', '')).lstrip('/') or None,
                              subtype=str(font.get('/Subtype', '')).lstrip('/'), embedded=embedded))
            if len(found) > 1000:
                raise ValueError('Too many fonts')
        if '/XObject' in resources:
            for ref in resources['/XObject'].values():
                obj = ref.get_object()
                if '/Resources' in obj:
                    visit(obj['/Resources'], depth + 1)
    if '/Resources' in pdf_page:
        visit(pdf_page['/Resources'], 0)
    return found


def images(page, number, include_data=False):
    records = []
    pixels = 0
    for i, obj in enumerate(page.get_objects(filter=[raw.FPDF_PAGEOBJ_IMAGE])):
        if i >= 256:
            raise ValueError('Too many images')
        width, height = obj.get_px_size()
        bounds = obj.get_bounds()
        parent = obj.container
        while parent is not None:
            bounds = parent.get_matrix().on_rect(*bounds)
            parent = parent.container
        record = element(number, 'image', i, box(bounds), width=width, height=height)
        if include_data:
            pixels += width * height
            if pixels > 4_000_000:
                raise ValueError('Image extraction budget exceeded')
            bitmap = obj.get_bitmap()
            try:
                record.update(png(bitmap.to_pil()))
            finally:
                bitmap.close()
        records.append(record)
    return records
