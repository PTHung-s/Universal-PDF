"""Calibrated page measurements, CSV reports and printable vector markup."""

import csv
import json
from base64 import b64encode
from copy import deepcopy
from decimal import ROUND_HALF_UP, Decimal
from hashlib import sha256
from io import BytesIO, StringIO
from math import dist, fsum
from typing import Annotated, Literal
from uuid import uuid4

import pikepdf as q
from pydantic import Field, model_validator

from . import MAX_BYTES
from .engine import _save, _source
from .engine_models import Coordinate, PageNumber, Params
from .engine_raster import visible
from .read_geometry import inverse, matrix, transform_box, union
from .worker import inspect

_UNITS = {'pt': 1, 'in': 1 / 72, 'ft': 1 / 864, 'mm': 25.4 / 72, 'cm': 2.54 / 72, 'm': 0.0254 / 72}
_MICRO = 1_000_000
Point = Annotated[list[Coordinate], Field(min_length=2, max_length=2)]


class Measurement(Params):
    """Measure distance or a closed polygon in unrotated PDF points and export a CSV report."""

    page: PageNumber
    kind: Literal['distance', 'perimeter', 'area']
    points: list[Point] = Field(min_length=2, max_length=256, description='Two endpoints or ordered polygon vertices')
    unit: Literal['pt', 'in', 'ft', 'mm', 'cm', 'm'] = 'pt'
    scale: float = Field(default=1, ge=0.000001, le=1e9, description='Real length / paper length. Use 50 for 1:50.')
    snap_grid: float | None = Field(default=None, ge=0.001, le=100000, description='Grid spacing in PDF points from visible lower left')

    @model_validator(mode='after')
    def cardinality(self):
        if (self.kind == 'distance') != (len(self.points) == 2):
            raise ValueError('distance requires two points and polygons require at least three')
        return self


class MarkMeasurement(Measurement):
    """Add a printable ink annotation with the calibrated measurement and its outline."""


READ_SCHEMAS = {'pdf.measure': Measurement}
SCHEMAS = {'pdf.mark_measurement': MarkMeasurement}


def describe(name: str) -> tuple[str, dict]:
    from .contracts import BASE64, INDEX, NUMBER, TEXT, const, nullable, result

    fields = READ_SCHEMAS[name].model_json_schema()['properties']
    schema = result(page=INDEX, kind=fields['kind'], points=fields['points'], unit=TEXT, scale=NUMBER,
                    snap_grid=nullable(NUMBER), value=NUMBER, raw_value=NUMBER, raw_unit=TEXT,
                    mime_type=const('text/csv'), data_base64=BASE64)
    return Measurement.__doc__, deepcopy(schema)


def _cross(a, b, c):
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def _intersect(a, b, c, d):
    for k in (0, 1):
        if max(min(a[k], b[k]), min(c[k], d[k])) > min(max(a[k], b[k]), max(c[k], d[k])):
            return False
    return _cross(a, b, c) * _cross(a, b, d) <= 0 and _cross(c, d, a) * _cross(c, d, b) <= 0


def _snap(value, origin, step):
    # Decimal arithmetic keeps half-step ties deterministic with fractional crop offsets.
    coordinate, start, spacing = (Decimal(str(v)) for v in (value, origin, step))
    steps = ((coordinate - start) / spacing).to_integral_value(rounding=ROUND_HALF_UP)
    return float(start + steps * spacing)


def _resolve(args, bounds):
    left, bottom, right, top = bounds
    vertices = []
    for x, y in args.points:
        if not (left <= x <= right and bottom <= y <= top):
            raise ValueError('point outside visible page')
        if step := args.snap_grid:
            x = _snap(x, left, step)
            y = _snap(y, bottom, step)
        # Integer micro-points keep orientation and shoelace predicates exact after quantization.
        p = round(x * _MICRO), round(y * _MICRO)
        if not (left <= p[0] / _MICRO <= right and bottom <= p[1] / _MICRO <= top):
            raise ValueError('snapped point outside visible page')
        vertices.append(p)
    if args.kind != 'distance' and vertices[-1] == vertices[0]:
        vertices.pop()
    if len(set(vertices)) != len(vertices) or (args.kind != 'distance' and len(vertices) < 3):
        raise ValueError('duplicate or collapsed vertices')
    edges = list(zip(vertices, vertices[1:]))
    if args.kind != 'distance':
        edges.append((vertices[-1], vertices[0]))
        for i, (a, b) in enumerate(edges):
            for j in range(i + 2, len(edges)):
                if not i and j == len(edges) - 1:
                    continue
                if _intersect(a, b, *edges[j]):
                    raise ValueError('self-intersecting polygon')
        twice_area = abs(sum(a[0] * b[1] - a[1] * b[0] for a, b in edges))
        if not twice_area:
            raise ValueError('degenerate polygon')
    area = args.kind == 'area'
    raw = twice_area / (2 * _MICRO**2) if area else fsum(dist(a, b) for a, b in edges) / _MICRO
    suffix = '^2' if area else ''
    return dict(page=args.page, kind=args.kind, points=[[x / _MICRO, y / _MICRO] for x, y in vertices],
                raw_value=raw, raw_unit='pt' + suffix, scale=args.scale, snap_grid=args.snap_grid,
                value=raw * (args.scale * _UNITS[args.unit]) ** (2 if area else 1), unit=args.unit + suffix)


def _report(data, row):
    csv_file = StringIO(newline='')
    values = dict(sha256=sha256(data).hexdigest(), **row)
    writer = csv.DictWriter(csv_file, fieldnames=list(values))
    writer.writeheader()
    writer.writerow(values | {'points': json.dumps(row['points'], separators=(',', ':'))})
    return values | dict(mime_type='text/csv', data_base64=b64encode(csv_file.getvalue().encode()).decode('ascii'))


def _mark(pdf, page, row, bounds):
    points = row['points']
    if row['kind'] != 'distance':
        points = points + points[:1]
    label = f"{row['kind'].capitalize()} {row['value']:.8g} {row['unit']}"
    # Lay out the label in view coordinates so it stays upright after page rotation.
    view = matrix(bounds, page.rotation % 360)
    back = inverse(view)
    _, _, width, height = transform_box(bounds, view)
    xs, ys = zip(*points)
    shape = [min(xs), min(ys), max(xs), max(ys)]
    x, y, r, t = transform_box(shape, view)
    size = min(10, (width - 6) / (len(label) * 0.6))
    if size < 4 or height < size + 6:
        raise ValueError('page too small for measurement label')
    w, h = len(label) * size * 0.6 + 6, size + 6
    u = max(0, min(width - w, (x + r - w) / 2))
    v = y - h - 3 if y >= h + 3 else min(height - h, t + 3)
    padded = [max(bounds[0], shape[0] - 2), max(bounds[1], shape[1] - 2),
              min(bounds[2], shape[2] + 2), min(bounds[3], shape[3] + 2)]
    rect = union([padded, transform_box([u, v, u + w, v + h], back)])
    path = ' '.join(f"{a:.6f} {b:.6f} {'l' if i else 'm'}" for i, (a, b) in enumerate(points))
    transform = ' '.join(f'{n:.6f}' for n in back)
    commands = (
        f'q 0.04 0.31 0.72 RG 1.5 w 1 J 1 j {path} S '
        f'{transform} cm 0.04 0.31 0.72 rg {u:.6f} {v:.6f} {w:.6f} {h:.6f} re f '
        f'1 g BT /F1 {size:.6f} Tf 1 0 0 -1 {u+3:.6f} {v+size+2:.6f} Tm ({label}) Tj ET Q'
    )
    font = q.Dictionary(Type=q.Name.Font, Subtype=q.Name.Type1, BaseFont=q.Name.Courier)
    appearance = pdf.make_stream(commands.encode('ascii'), Type=q.Name.XObject, Subtype=q.Name.Form,
                                 BBox=rect, Resources=q.Dictionary(Font=q.Dictionary(F1=font)))
    item = q.Dictionary(Type=q.Name.Annot, Subtype=q.Name.Ink, Rect=rect, F=4, NM=str(uuid4()), P=page.obj,
                        Contents=label, InkList=[[n for pair in points for n in pair]], C=[0.04, 0.31, 0.72],
                        BS=q.Dictionary(W=1.5, S=q.Name.S), AP=q.Dictionary(N=appearance))
    annotations = q.Array(page.get('/Annots', []))
    if len(annotations) >= 2000:
        raise ValueError('annotation limit')
    annotations.append(pdf.make_indirect(item))
    page.obj.Annots = annotations


def execute(data: bytes, name: str, params: dict) -> dict | bytes:
    model = READ_SCHEMAS.get(name) or SCHEMAS.get(name)
    if model is None:
        raise ValueError('unsupported_operation')
    args = model.model_validate(params)
    if not isinstance(data, bytes):
        raise ValueError('invalid_pdf')
    try:
        read = name in READ_SCHEMAS
        if read:
            inspect(data)
        with (q.Pdf.open(BytesIO(data), attempt_recovery=False) if read else _source(data)) as pdf:
            if args.page > len(pdf.pages):
                raise ValueError('page out of range')
            page = pdf.pages[args.page - 1]
            bounds = visible(page)
            row = _resolve(args, bounds)
            if read:
                return _report(data, row)
            _mark(pdf, page, row, bounds)
            result = _save(pdf, min_version='1.4')
        if len(result) > MAX_BYTES:
            raise ValueError('output_limit')
        with _source(result) as check:
            if check.check_pdf_syntax():
                raise ValueError('PDF output validation failed')
        return result
    except (q.PdfError, q.PasswordError, RuntimeError, IndexError, KeyError, TypeError, AttributeError, OverflowError) as exc:
        raise ValueError('invalid or unsupported PDF measurement') from exc
