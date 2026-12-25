"""Lossy privacy operations. Only fresh RGB pixels cross the document boundary."""

from collections import defaultdict
from contextlib import closing
from io import BytesIO
from math import ceil, isfinite
from zlib import compress

import pikepdf as q
import pypdfium2 as pdfium
from pypdf import PdfReader

from .engine_models import Region


def visible(page):
    if page.get('/UserUnit', 1) != 1:
        raise ValueError('nonstandard UserUnit unsupported')
    media, crop = list(map(float, page.mediabox)), list(map(float, page.cropbox))
    left, bottom = max(media[0], crop[0]), max(media[1], crop[1])
    right, top = min(media[2], crop[2]), min(media[3], crop[3])
    if not (all(isfinite(v) and abs(v) <= 100000 for v in media + crop) and left < right and bottom < top):
        raise ValueError('invalid page bounds')
    return left, bottom, right, top


def check_box(page, box):
    left, bottom, right, top = visible(page)
    if not (left <= box[0] < box[2] <= right and bottom <= box[1] < box[3] <= top):
        raise ValueError('bbox outside visible page')


def _render(page):
    # Neutralize rotation on both passes. PDFium maps the full extent to integer pixels.
    rotation = (-page.get_rotation()) % 360
    with closing(page.render(scale=2, rotation=rotation, draw_annots=True, may_draw_forms=False)) as bitmap:
        return bitmap.to_pil().convert('RGB')


def _pixels(size, bounds, box):
    width, height = size
    left, bottom, right, top = bounds
    sx, sy = width / (right - left), height / (top - bottom)
    # Round outward and include a guard band for antialiasing and float rounding.
    return (
        max(0, int((box[0] - left) * sx) - 3),
        max(0, int((top - box[3]) * sy) - 3),
        min(width, ceil((box[2] - left) * sx) + 3),
        min(height, ceil((top - box[1]) * sy) + 3),
    )


def _verify(data, masks):
    reader = PdfReader(BytesIO(data), strict=True)
    if len(reader.pages) != len(masks):
        raise ValueError('page count mismatch')
    with pdfium.PdfDocument(data) as doc:
        for i, page in enumerate(reader.pages):
            if page.extract_text() or '/Annots' in page or '/Font' in page['/Resources']:
                raise ValueError('unexpected content in reconstructed PDF')
            if not masks[i]:
                continue
            with closing(doc[i]) as rendered:
                image = _render(rendered)
                for x, y, right, bottom in masks[i]:
                    # Exclude only the outermost pixel of the guard band.
                    if right > image.width or bottom > image.height or image.crop(
                        (x + 1, y + 1, right - 1, bottom - 1)
                    ).getbbox() is not None:
                        raise ValueError('redaction pixel verification failed')


def _geometry(pdf):
    budget = 64_000_000
    for page in pdf.pages:
        bounds = visible(page)
        left, bottom, right, top = bounds
        width, height = right - left, top - bottom
        pixels = ceil(width * 2) * ceil(height * 2)
        budget -= pixels
        if pixels > 16_000_000 or budget < 0 or min(width, height) < 3 or max(width, height) > 14400:
            raise ValueError('raster budget exceeded')
        angle = page.get('/Rotate', 0)
        if not isinstance(angle, int) or angle % 90:
            raise ValueError('invalid rotation')
        yield bounds, angle % 360


def _append(clean, image, bounds, angle):
    left, bottom, right, top = bounds
    width, height = right - left, top - bottom
    target = clean.add_blank_page(page_size=(width, height))
    target.obj.MediaBox = list(bounds)
    target.obj.Rotate = angle
    stream = clean.make_stream(
        compress(image.tobytes()), Type=q.Name.XObject, Subtype=q.Name.Image,
        Width=image.width, Height=image.height, ColorSpace=q.Name.DeviceRGB,
        BitsPerComponent=8, Filter=q.Name.FlateDecode,
    )
    target.obj.Resources = q.Dictionary(XObject=q.Dictionary(Im=stream))
    commands = f'q {width:.8f} 0 0 {height:.8f} {left:.8f} {bottom:.8f} cm /Im Do Q'
    target.obj.Contents = clean.make_stream(commands.encode())


def reconstruct(pdf: q.Pdf, regions: list[Region]) -> bytes:
    if '/XFA' in pdf.Root.get('/AcroForm', {}) or any(
        a.get('/Subtype') == q.Name.Widget for page in pdf.pages for a in page.get('/Annots', [])
    ):
        raise ValueError('flatten form widgets before rasterization')
    boxes = defaultdict(list)
    for region in regions:
        if region.page > len(pdf.pages):
            raise ValueError('page out of range')
        check_box(pdf.pages[region.page - 1], region.bbox)
        boxes[region.page - 1].append(region.bbox)
    geometry = list(_geometry(pdf))
    source = BytesIO()
    pdf.save(source)
    masks = []
    with pdfium.PdfDocument(source.getvalue()) as doc, q.Pdf.new() as clean:
        if len(doc) != len(geometry):
            raise ValueError('inconsistent page count')
        for i, (bounds, angle) in enumerate(geometry):
            with closing(doc[i]) as page:
                if page.get_rotation() != angle or any(
                    abs(a - c) > 0.01 for a, c in zip(bounds, page.get_bbox(), strict=True)
                ):
                    raise ValueError('inconsistent rendering geometry')
                image = _render(page)
            masks.append([_pixels(image.size, bounds, box) for box in boxes[i]])
            for rect in masks[-1]:
                image.paste((0, 0, 0), rect)
            _append(clean, image, bounds, angle)
        output = BytesIO()
        clean.save(output)
        _verify(output.getvalue(), masks)
        return output.getvalue()
