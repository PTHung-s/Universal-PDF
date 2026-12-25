"""Reconstruct rectangular ruled grids and repeated borderless columns."""

import csv
import ctypes as ct
import io
import re
from bisect import bisect_right
from collections import defaultdict

from pypdfium2 import raw

from .read_geometry import encode, union
from .read_layout import element


def segments(page):
    count = 0
    for obj in page.get_objects(filter=[raw.FPDF_PAGEOBJ_PATH]):
        transform = obj.get_matrix()
        parent = obj.container
        while parent:
            transform = transform.multiply(parent.get_matrix())
            parent = parent.container
        previous = start = None
        for i in range(raw.FPDFPath_CountSegments(obj)):
            count += 1
            if count > 20000:
                raise ValueError('Too many path segments')
            segment = raw.FPDFPath_GetPathSegment(obj, i)
            x, y = ct.c_float(), ct.c_float()
            if not raw.FPDFPathSegment_GetPoint(segment, x, y):
                continue
            point = transform.on_point(x.value, y.value)
            kind = raw.FPDFPathSegment_GetType(segment)
            if kind == raw.FPDF_SEGMENT_MOVETO:
                start = point
            elif kind == raw.FPDF_SEGMENT_LINETO and previous:
                yield previous, point
            if start and raw.FPDFPathSegment_GetClose(segment):
                yield point, start
            previous = point


def cluster(values, tolerance=1.5):
    result = []
    for value in sorted(values):
        if not result or value - result[-1] > tolerance:
            result.append(value)
    return result


def grids(page):
    horizontal, vertical = [], []
    for (x, y), (u, v) in segments(page):
        if abs(x - u) < 1 and abs(y - v) > 4:
            vertical.append((x, min(y, v), max(y, v)))
        if abs(y - v) < 1 and abs(x - u) > 4:
            horizontal.append((y, min(x, u), max(x, u)))
    if not vertical or not horizontal:
        return
    if len(vertical) * len(horizontal) > 500000:
        raise ValueError('Grid complexity exceeded')
    # Join crossing rules into independent tables, even when rows have split borders.
    parents = list(range(len(vertical) + len(horizontal)))

    def root(i):
        while parents[i] != i:
            parents[i] = parents[parents[i]]
            i = parents[i]
        return i

    for i, (x, b, t) in enumerate(vertical):
        for j, (y, l, r) in enumerate(horizontal, len(vertical)):
            if l - 2 <= x <= r + 2 and b - 2 <= y <= t + 2:
                parents[root(i)] = root(j)
    groups = defaultdict(lambda: ([], []))
    for i, line in enumerate(vertical + horizontal):
        groups[root(i)][int(i >= len(vertical))].append(line)
    for vs, hs in groups.values():
        xs, ys = cluster(x for x, _, _ in vs), cluster(y for y, _, _ in hs)
        if len(xs) >= 3 and len(ys) >= 3:
            yield xs, ys, vs, hs


def center(item):
    x, y, u, v = item['bbox']
    return (x + u) / 2, (y + v) / 2


def borderless(items):
    rows = []
    for item in sorted(items, key=lambda a:-center(a)[1]):
        if not rows or abs(center(rows[-1][0])[1] - center(item)[1]) > 3:
            rows.append([])
        rows[-1].append(item)
    group = []
    for row in rows + [[]]:
        row.sort(key=lambda a:a['bbox'][0])
        if group and (len(row) < 2 or center(group[-1][0])[1] - center(row[0])[1] > 50 or
                      abs(row[0]['bbox'][0] - group[0][0]['bbox'][0]) > 8):
            if len(group) >= 2:
                anchors = cluster((i['bbox'][0] for r in group for i in r), 8)
                if len(anchors) <= 32 and len(anchors) == max(map(len, group)):
                    bounds = union(i['bbox'] for r in group for i in r)
                    xs = [bounds[0]] + [x - 1 for x in anchors[1:]] + [bounds[2]]
                    ys = [bounds[1]] + sorted((center(a[0])[1] + center(b[0])[1]) / 2 for a, b in zip(group, group[1:])) + [bounds[3]]
                    yield xs, ys, [], []
            group = []
        if len(row) >= 2:
            group.append(row)


def reconstruct(number, index, items, xs, ys, vs, hs):
    nr, nc = len(ys) - 1, len(xs) - 1
    if nr * nc > 2000 or nr * nc * (len(vs) + len(hs)) > 2000000:
        raise ValueError('Table too large')
    values = defaultdict(list)
    for item in items:
        x, y = center(item)
        values[nr - bisect_right(ys, y), bisect_right(xs, x) - 1].append(item)
    rows = [[''] * nc for _ in range(nr)]
    cells, used = [], set()
    for r in range(nr):
        for c in range(nc):
            if (r, c) in used:
                continue
            end, bottom = c + 1, r + 1
            mid = (ys[nr - r] + ys[nr - r - 1]) / 2
            while vs and end < nc and not any(abs(x - xs[end]) <= 2 and b <= mid <= t for x, b, t in vs):
                end += 1
            while hs and bottom < nr and not any(abs(y - ys[nr - bottom]) <= 2 and l < xs[end] - 2 and u > xs[c] + 2 for y, l, u in hs):
                bottom += 1
            members = []
            for a in range(r, bottom):
                for b in range(c, end):
                    if (a, b) in used:
                        raise ValueError('Overlapping table spans')
                    used.add((a, b))
                    members.extend(values[a, b])
            text = '\n'.join(i['text'] for i in sorted(members, key=lambda i:(-center(i)[1], center(i)[0])))
            rows[r][c] = text
            cells.append(element(number, 'table_cell', f'{index}-{r}-{c}', [xs[c], ys[nr - bottom], xs[end], ys[nr - r]],
                                 text, row=r + 1, column=c + 1, row_span=bottom - r, column_span=end - c, reading_order=len(cells) + 1))
    return element(number, 'table', index, [xs[0], ys[0], xs[-1], ys[-1]], rows=rows, cells=cells,
                   method='ruled' if vs else 'aligned')


def tables(page, number, lines):
    remaining = list(lines)
    result = []
    for source in (grids(page), borderless(remaining)):
        for xs, ys, vs, hs in source:
            if len(result) >= 32:
                raise ValueError('Too many tables')
            inside, outside = [], []
            for item in remaining:
                x, y = center(item)
                (inside if xs[0] <= x <= xs[-1] and ys[0] <= y <= ys[-1] else outside).append(item)
            if inside:
                result.append(reconstruct(number, len(result), inside, xs, ys, vs, hs))
                remaining[:] = outside
    return result


def markdown(lines, grids):
    """Keep table contents in place once, using GFM's first-row header convention."""
    parts = []
    for line in lines:
        x, y = center(line)
        if any(left <= x <= right and bottom <= y <= top
               for left, bottom, right, top in (table['bbox'] for table in grids)):
            continue
        prefix = '# ' if line['type'] == 'heading' else ''
        parts.append((line['bbox'], prefix + line['text']))
    for table in grids:
        rows = []
        for row in table['rows']:
            values = [value.replace('\\', '\\\\').replace('|', '\\|').replace('\n', '<br>') for value in row]
            rows.append('| ' + ' | '.join(values) + ' |')
        rows.insert(1, '|' + ' --- |' * len(table['rows'][0]))
        parts.append((table['bbox'], '\n'.join(rows)))
    parts.sort(key=lambda pair: (-pair[0][3], pair[0][0]))
    return '\n\n'.join(text for _, text in parts)


def export(tables, fmt):
    if fmt == 'json':
        return dict(tables=tables)
    if not tables:
        raise ValueError('No tables detected')
    if fmt == 'csv':
        stream = io.StringIO(newline='')
        writer = csv.writer(stream, quoting=csv.QUOTE_ALL)
        for index, table in enumerate(tables):
            if index:
                writer.writerow([])
            for row in table['rows']:
                writer.writerow(["'" + v if v.lstrip().startswith(('=', '+', '-', '@')) or v.startswith(('\t', '\r', '\n')) else v for v in row])
        data = stream.getvalue().encode('utf-8-sig')
        mime = 'text/csv'
    else:
        from openpyxl import Workbook
        book = Workbook()
        book.remove(book.active)
        for i, table in enumerate(tables, 1):
            sheet = book.create_sheet(f"Page {table['page']} Table {i}")
            for cell in table['cells']:
                r, c = cell['row'], cell['column']
                value = re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', '', cell['text'])
                if len(value) > 32767:
                    raise ValueError('Cell exceeds XLSX limit')
                sheet.cell(r, c, value).data_type = 's'
                if cell['row_span'] > 1 or cell['column_span'] > 1:
                    sheet.merge_cells(start_row=r, start_column=c, end_row=r + cell['row_span'] - 1, end_column=c + cell['column_span'] - 1)
        output = io.BytesIO()
        book.save(output)
        data = output.getvalue()
        mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    return dict(table_count=len(tables), mime_type=mime, data_base64=encode(data))
