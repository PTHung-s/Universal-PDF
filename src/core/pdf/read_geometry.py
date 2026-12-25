"""Absolute PDF user-space coordinates, including CropBox offsets."""

import base64
import io
import math
from contextlib import closing


def box(values):
    x, y, u, v = map(float, values)
    if not all(math.isfinite(n) for n in (x, y, u, v)):
        raise ValueError('Invalid PDF coordinates')
    return [min(x, u), min(y, v), max(x, u), max(y, v)]


def union(boxes):
    a, b, c, d = zip(*boxes)
    return [min(a), min(b), max(c), max(d)]


def matrix(bounds, rotation, scale=1):
    x, y, u, v = bounds
    transform = {0: (1, 0, 0, -1, -x, v), 90: (0, 1, 1, 0, -y, -x),
                 180: (-1, 0, 0, 1, u, -y), 270: (0, -1, -1, 0, v, u)}[rotation]
    return [value * scale for value in transform]


def inverse(transform):
    a, b, c, d, e, f = transform
    det = a * d - b * c
    return [n / det for n in (d, -b, -c, a, c * f - d * e, b * e - a * f)]


def transform_box(bounds, transform):
    x, y, u, v = bounds
    a, b, c, d, e, f = transform
    return box((a * x + c * y + e, b * x + d * y + f, a * u + c * v + e, b * u + d * v + f))


def geometry(page, number):
    bounds = box(page.get_bbox())
    rotation = page.get_rotation()
    m = matrix(bounds, rotation)
    return dict(page=number, bbox=bounds, media_box=box(page.get_mediabox()), crop_box=box(page.get_cropbox()),
                rotation=rotation, pdf_to_view=m, view_to_pdf=inverse(m))


def encode(data):
    if len(data) > 4_000_000:
        raise ValueError('Export too large, select a smaller region or lower scale')
    return base64.b64encode(data).decode('ascii')


def png(image):
    stream = io.BytesIO()
    image.save(stream, 'PNG')
    return dict(width=image.width, height=image.height, mime_type='image/png', data_base64=encode(stream.getvalue()))


def raster(page, scale, region=None):
    bounds = box(page.get_bbox())
    w, h = (math.ceil(n * scale) for n in page.get_size())
    if min(w, h) < 1 or max(w, h) > 16384 or w * h > 8_000_000:
        raise ValueError('Page exceeds raster budget')
    m = matrix(bounds, page.get_rotation(), scale)
    # PDFium maps the full extent onto integer device dimensions.
    for i in range(6):
        m[i] *= (h if i % 2 else w) / (page.get_size()[i % 2] * scale)
    with closing(page.render(scale=scale, draw_annots=True)) as bitmap:
        image = bitmap.to_pil().convert('RGB')
    if region:
        x, y, u, v = transform_box(region, m)
        left, top, right, bottom = max(0, math.floor(x)), max(0, math.floor(y)), min(w, math.ceil(u)), min(h, math.ceil(v))
        if left >= right or top >= bottom:
            raise ValueError('Region outside page')
        image = image.crop((left, top, right, bottom))
        m[4] -= left
        m[5] -= top
    return image, m
