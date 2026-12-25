"""PaddleOCR DB detection and CTC decoding via CPU-only ONNX Runtime."""
from contextlib import closing
from functools import cached_property
from hashlib import sha256
from math import ceil
from unicodedata import normalize

from .read_geometry import inverse, raster, transform_box

_DET = 'PP-OCRv6_small_det_onnx/inference.onnx'
_REC = 'PP-OCRv6_small_rec_onnx/inference.onnx'
_DICT = 'PP-OCRv6_small_rec_onnx/inference.yml'
_FILES = {
    _DET: (9880512, 'd73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e'),
    _REC: (21159378, '5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634'),
    _DICT: (150579, 'ab078671bb49f06228eadccd34f1bb501e157f7a047095ffb943ba81512c77d1'),
}


def _read(root, name):
    size, digest = _FILES[name]
    with (root / name).open('rb') as stream:
        data = stream.read(size + 1)
    if len(data) != size or sha256(data).hexdigest() != digest:
        raise ValueError('unverified OCR asset')
    return data


def verified(root):
    try:
        for name in _FILES:
            _read(root, name)
        return True
    except (OSError, ValueError):
        return False


def _session(root, name):
    import onnxruntime as ort
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 1
    opts.inter_op_num_threads = 1
    return ort.InferenceSession(_read(root, name), opts, providers=['CPUExecutionProvider'])


def _run(session, pixels):
    import numpy as np
    tensor = np.ascontiguousarray(pixels.transpose(2, 0, 1)[None], dtype=np.float32)
    return session.run(None, {'x': tensor})[0][0]


def _components(scores):
    """Group touching horizontal runs in the DB mask with 8-connectivity."""
    import numpy as np
    rows, edges = np.nonzero(np.diff(np.pad(scores > .2, ((0, 0), (1, 1))), axis=1))
    if len(edges) > 100000:
        raise ValueError('OCR mask complexity limit')
    runs = []
    parents = []

    def root(i):
        while parents[i] != i:
            parents[i] = parents[parents[i]]
            i = parents[i]
        return i

    previous = 0
    for y, left, right in zip(rows[::2].tolist(), edges[::2].tolist(), edges[1::2].tolist()):
        i = len(runs)
        parents.append(i)
        while previous < i:
            row, _, end = runs[previous]
            if row == y or (row == y - 1 and end >= left):
                break
            previous += 1
        for j in range(previous, i):
            row, start, _ = runs[j]
            if row == y or start > right:
                break
            parents[root(j)] = i
        runs.append((y, left, right))
    groups = {}
    for i, (y, left, right) in enumerate(runs):
        group = groups.setdefault(root(i), [left, y, right, y + 1, 0., 0])
        group[0] = min(group[0], left)
        group[2] = max(group[2], right)
        group[3] = y + 1
        group[4] += float(scores[y, left:right].sum())
        group[5] += right - left
    if len(groups) > 3000:
        raise ValueError('too many OCR candidates')
    return groups.values()


def _regions(image, detector):
    import numpy as np
    scale = min(1, 1536 / max(image.size))
    w, h = (max(32, round(n * scale / 32) * 32) for n in image.size)
    bgr = np.asarray(image.resize((w, h)), dtype=np.float32)[:, :, ::-1] / 255
    scores = _run(detector, (bgr - (.485, .456, .406)) / (.229, .224, .225))[0]
    boxes = []
    for left, top, right, bottom, total, count in _components(scores):
        dx, dy = right - left, bottom - top
        if min(dx, dy) < 3 or total / count < .45:
            continue
        # Rectangular approximation to DB polygon expansion for horizontal lines.
        pad = 1.4 * dx * dy / (2 * (dx + dy))
        boxes.append((max(0, int((left - pad) * image.width / w)),
                      max(0, int((top - pad) * image.height / h)),
                      min(image.width, ceil((right + pad) * image.width / w)),
                      min(image.height, ceil((bottom + pad) * image.height / h))))
    if len(boxes) > 256:
        raise ValueError('too many OCR lines')
    return sorted(boxes, key=lambda b: (b[1], b[0]))


def _decode(image, recognizer, alphabet):
    import numpy as np
    width = min(1600, max(1, ceil(48 * image.width / image.height)))
    pixels = np.zeros((48, max(320, width), 3), dtype=np.float32)
    pixels[:, :width] = np.asarray(image.resize((width, 48)))[:, :, ::-1] / 127.5 - 1
    scores = _run(recognizer, pixels)
    ids = scores.argmax(axis=1)
    keep = (ids != 0) & np.r_[True, ids[1:] != ids[:-1]]
    if not keep.any():
        return '', 0.0
    text = ''.join(alphabet[i] for i in ids[keep]).strip()
    return normalize('NFC', text), float(scores[keep, ids[keep]].mean())


class Models:
    """Load verified assets lazily and reuse sessions within a single operation."""
    def __init__(self, root):
        self.root = root

    @cached_property
    def detector(self):
        return _session(self.root, _DET)

    @cached_property
    def recognizer(self):
        import yaml
        chars = yaml.safe_load(_read(self.root, _DICT))['PostProcess']['character_dict']
        return _session(self.root, _REC), ['', *chars, ' ']


def recognize(data, models, number, region, minimum, check_text):
    import pypdfium2 as pdfium
    with closing(pdfium.PdfDocument(data)) as doc, closing(doc[number - 1]) as page:
        bounds = list(page.get_bbox())
        rotation = page.get_rotation()
        area = region or bounds
        if not (bounds[0] <= area[0] < area[2] <= bounds[2] and bounds[1] <= area[1] < area[3] <= bounds[3]):
            raise ValueError('region outside page')
        if check_text:
            with closing(page.get_textpage()) as tp:
                if tp.count_chars():
                    return None
        image, transform = raster(page, 2.5, region)
    back = inverse(transform)
    boxes = _regions(image, models.detector)
    elements = []
    if boxes:
        rec, alphabet = models.recognizer
        for bounds_px in boxes:
            text, confidence = _decode(image.crop(bounds_px), rec, alphabet)
            if text and confidence >= minimum:
                i = len(elements) + 1
                x, y, u, v = transform_box(bounds_px, back)
                bbox = [max(x, area[0]), max(y, area[1]), min(u, area[2]), min(v, area[3])]
                elements.append(dict(page=number, bbox=bbox, text=text, confidence=confidence,
                                     type='line', source='ocr', reading_order=i, element_id=f'p{number}-ocr-{i}'))
    return dict(page=number, bbox=area, rotation=rotation, engine='PP-OCRv6_small',
                text='\n'.join(e['text'] for e in elements), elements=elements)
