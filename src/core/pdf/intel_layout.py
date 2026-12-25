"""Bounded native table extraction and recursive whitespace reading order."""
from io import BytesIO

from .read_geometry import inverse, matrix, transform_box, union


def _ordered(items, depth=0):
    # A gutter separates columns. A spanning heading requires a horizontal cut first.
    if len(items) > 1 and depth < 16:
        for axis, threshold in ((0, 18), (1, 4)):
            ordered = sorted(items, key=lambda item: item['bbox'][axis])
            end = ordered[0]['bbox'][axis + 2]
            split = None
            for i, item in enumerate(ordered[1:], 1):
                gap = item['bbox'][axis] - end
                if gap > threshold:
                    threshold, split = gap, i
                end = max(end, item['bbox'][axis + 2])
            if split:
                return _ordered(ordered[:split], depth + 1) + _ordered(ordered[split:], depth + 1)
    return sorted(items, key=lambda item: (round(item['bbox'][1] / 3), item['bbox'][0]))


def _lines(words):
    line = []
    for word in words:
        if line and (abs(word['top'] - line[-1]['top']) > 3 or
                     word['x0'] - line[-1]['x1'] > 16 or word['x0'] < line[-1]['x0']):
            yield _line(line)
            line = []
        line.append(word)
    if line:
        yield _line(line)


def _line(words):
    return dict(type='line', text=' '.join(w['text'] for w in words),
                bbox=union((w['x0'], w['top'], w['x1'], w['bottom']) for w in words))


def extract(data, number, region):
    import pdfplumber
    from pdfminer.pdftypes import resolve1

    with pdfplumber.open(BytesIO(data), pages=[number]) as doc:
        page = doc.pages[0]
        media = list(map(float, page.page_obj.mediabox))
        m = matrix(media, page.rotation)
        # pdfplumber adds its displayed MediaBox offset to PDFMiner coordinates.
        m[4] += page.bbox[0]
        m[5] += page.bbox[1]
        back = inverse(m)
        crop = list(map(float, resolve1(page.page_obj.attrs.get('CropBox', media))))
        bounds = [f(a, b) for f, a, b in zip((max, max, min, min), media, crop)]
        area = region or bounds
        if not (bounds[0] <= area[0] < area[2] <= bounds[2] and bounds[1] <= area[1] < area[3] <= bounds[3]):
            raise ValueError('region outside page')
        view = page.crop(tuple(transform_box(area, m)))
        if len(view.chars) > 50000 or len(view.edges) > 1000:
            raise ValueError('layout complexity limit')
        tables = view.find_tables()
        if sum(len(t.cells) for t in tables) > 2000 or len(tables) > 64:
            raise ValueError('table limit')
        items = []
        for table in tables:
            rows = table.rows
            if len(rows) * len(rows[0].cells) > 4096:
                raise ValueError('table grid limit')
            cells = [[transform_box(cell, back) if cell else None for cell in row.cells] for row in rows]
            items.append(dict(type='table', bbox=table.bbox, rows=table.extract(), cell_bboxes=cells))
        words = []
        for word in view.extract_words():
            x = (word['x0'] + word['x1']) / 2
            y = (word['top'] + word['bottom']) / 2
            if not any(a <= x <= c and b <= y <= d for a, b, c, d in (t.bbox for t in tables)):
                words.append(word)
        items.extend(_lines(words))
        if len(items) > 5000:
            raise ValueError('element limit')
        elements = _ordered(items)
        for i, item in enumerate(elements, 1):
            item.update(page=number, bbox=transform_box(item['bbox'], back), reading_order=i,
                        element_id=f'p{number}-complex-{i}', source='pdfplumber')
        return dict(page=number, bbox=area, elements=elements, engine='pdfplumber')
