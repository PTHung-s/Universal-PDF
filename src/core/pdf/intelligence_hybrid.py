"""Recognize missing scan text without overwriting native headers or footers."""
from contextlib import closing

from .intel_ocr import recognize
from .read_geometry import inverse, matrix, transform_box


def _body(page, number, native, region):
    from .read_layout import images

    bounds = page.get_bbox()
    view = matrix(bounds, page.get_rotation())
    width, height = page.get_size()
    top, bottom = 0, height
    for line in native:
        _, y, _, end = transform_box(line['bbox'], view)
        if end <= height * .15:
            top = max(top, end + 2)
        elif y >= height * .85:
            bottom = min(bottom, y - 2)
        else:
            return None  # native body text or an earlier OCR layer

    # Require one large visible image. Small logos must not trigger inference.
    for image in images(page, number):
        x, y, right, end = transform_box(image['bbox'], view)
        w = max(0, min(width, right) - max(0, x))
        h = max(0, min(height, end) - max(0, y))
        if w * h >= .5 * width * height:
            break
    else:
        return None
    x, y, right, end = transform_box(region or bounds, view)
    y, end = max(y, top), min(end, bottom)
    if y >= end:
        return None
    return transform_box([x, y, right, end], inverse(view))


def missing_text(data, models, number, region=None, minimum=.5, native=None):
    import pypdfium2 as pdfium
    from .read_layout import blocks

    if native is None or native:
        with closing(pdfium.PdfDocument(data)) as doc, closing(doc[number - 1]) as page:
            if native is None:
                with closing(page.get_textpage()) as tp:
                    if tp.count_chars() > 256:
                        return None
                    native = blocks(tp, number)
            if native:
                if sum(len(line['text']) for line in native) > 256:
                    return None
                if region:
                    x, y, u, v = page.get_bbox()
                    if not (x <= region[0] < region[2] <= u and y <= region[1] < region[3] <= v):
                        raise ValueError('region outside page')
                region = _body(page, number, native, region)
                if region is None:
                    return None
    return recognize(data, models, number, region, minimum, False)


def index_blocks(data, models, number, native):
    result = missing_text(data, models, number, native=native)
    if not native:
        return result['elements'], 'ocr'
    if not result or not result['elements']:
        return native, 'native'
    view = matrix(result['bbox'], result['rotation'])

    def order(line):
        x, y, _, _ = transform_box(line['bbox'], view)
        return y, x

    return sorted(native + result['elements'], key=order), 'hybrid'
