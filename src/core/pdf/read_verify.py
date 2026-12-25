"""Read-only structural, textual and raster diagnostics."""

import base64
import io
from contextlib import ExitStack, closing
from hashlib import sha256

import pikepdf
import pypdfium2 as pdfium
from PIL import Image, ImageChops

from .worker import inspect
from .read_geometry import box, geometry, inverse, png, raster, transform_box, union


def validate(data):
    try:
        with pikepdf.open(io.BytesIO(data), attempt_recovery=False) as pdf:
            if pdf.is_encrypted:
                return dict(valid=None, encrypted=True)
            issues = pdf.check_pdf_syntax() + pdf.get_warnings()
            return dict(valid=not issues and bool(len(pdf.pages)), page_count=len(pdf.pages),
                        issues=[str(issue)[:512] for issue in issues[:64]], truncated=len(issues) > 64)
    except pikepdf.PasswordError:
        return dict(valid=None, encrypted=True)
    except pikepdf.PdfError:
        return dict(valid=False, issues=['PDF failed structural validation'])


def text_of(tp):
    if tp.count_chars() > 100000:
        raise ValueError('Too many characters on page')
    return tp.get_text_range().replace('\r\n', '\n') if tp.count_chars() else ''


def matches(tp, number, params):
    with closing(tp.search(params.query, match_case=params.case_sensitive, match_whole_word=params.whole_word)) as search:
        while hit := search.get_next():
            start, count = hit
            rects = [box(tp.get_rect(i)) for i in range(tp.count_rects(start, count))]
            yield dict(page=number, char_index=start, char_count=count, bboxes=rects, bbox=union(rects) if rects else None,
                       text=tp.get_text_range(start, count))


def difference(before, after, scale, preview):
    a, ma = raster(before, scale)
    b, mb = raster(after, scale)
    size = max(a.width, b.width), max(a.height, b.height)
    if size[0] * size[1] > 8000000:
        raise ValueError('Comparison exceeds pixel limit')
    if a.size != b.size:
        a, b = a.crop((0, 0, *size)), b.crop((0, 0, *size))
    red, green, blue = ImageChops.difference(a, b).split()
    mask = ImageChops.lighter(ImageChops.lighter(red, green), blue).point([0] + [255] * 255)
    rect = mask.getbbox()
    changed = mask.histogram()[255]
    result = dict(changed_pixels=changed, pixel_count=size[0] * size[1],
                  before_bbox=transform_box(rect, inverse(ma)) if rect else None,
                  after_bbox=transform_box(rect, inverse(mb)) if rect else None)
    if preview:
        result['diff'] = png(Image.composite(Image.new('RGB', size, 'red'), b, mask))
    return result


def compare(data, doc, params, operation):
    other = base64.b64decode(params.other_base64, validate=True)
    return compare_bytes(data, doc, other, params, operation)


def compare_bytes(data, doc, other, params, operation):
    info = inspect(other)
    changes = []
    with pdfium.PdfDocument(other) as target:
        count = max(len(doc), len(target))
        if len(target) != info['page_count'] or (params.page and params.page > count) or (not params.page and count > 32):
            raise ValueError('Select a valid single page for large comparisons')
        for number in ([params.page] if params.page else range(1, count + 1)):
            if number > min(len(doc), len(target)):
                changes.append(dict(page=number, status='added' if number > len(doc) else 'removed'))
                continue
            with ExitStack() as stack:
                a, b = [stack.enter_context(closing(d[number - 1])) for d in (doc, target)]
                old, new = [text_of(stack.enter_context(closing(p.get_textpage()))) for p in (a, b)]
                change = dict(page=number, text_changed=old != new, geometry_changed=geometry(a, number) != geometry(b, number))
                if operation == 'inspect_changes' and old != new:
                    i = next((i for i, (x, y) in enumerate(zip(old, new)) if x != y), min(len(old), len(new)))
                    change.update(first_difference=i, before=old[i:i + 256], after=new[i:i + 256])
                change.update(difference(a, b, params.scale, operation == 'visual_diff'))
                change['status'] = 'changed' if change['text_changed'] or change['geometry_changed'] or change['changed_pixels'] else 'unchanged'
                changes.append(change)
        return dict(identical_bytes=data == other, other_sha256=sha256(other).hexdigest(),
                    other_page_count=len(target), changes=changes)
