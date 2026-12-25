"""Edit a single isolated image placement, leaving its XObject and all other draws intact."""

from copy import deepcopy
from dataclasses import dataclass
from decimal import Decimal
from hashlib import sha256

import pikepdf as q
from pydantic import Field

from . import MAX_BYTES
from .engine import _save, _source
from .engine_models import Coordinate, Dimension, PageNumber, Params
from .engine_raster import check_box, visible


class ListElements(Params):
    """List supported standalone image placements on one editable page in PDF user coordinates."""

    page: PageNumber


class Remove(ListElements):
    """Remove one image placement listed by pdf.list_elements. Image data remains. Not secure redaction."""

    element_id: str = Field(pattern=r'^image-[0-9a-f]{64}$')


class Move(Remove):
    """Translate a listed image placement by dx and dy in unrotated PDF points (positive up)."""

    dx: Coordinate
    dy: Coordinate


class Resize(Remove):
    """Resize a listed image to width and height in points, keeping its lower-left corner fixed."""

    width: Dimension
    height: Dimension


READ_SCHEMAS = {'pdf.list_elements': ListElements}
SCHEMAS = {'pdf.remove_content': Remove, 'pdf.move_element': Move, 'pdf.resize_element': Resize}


def describe(name: str) -> tuple[str, dict]:
    from .contracts import BOX, INDEX, array, const, obj, result

    model = READ_SCHEMAS[name]
    item = obj(element_id=Remove.model_json_schema()['properties']['element_id'], type=const('image'), bbox=BOX)
    return model.__doc__, deepcopy(result(page=INDEX, elements=array(item)))


@dataclass(frozen=True)
class _Placement:
    element_id: str
    start: int
    end: int
    name: bytes
    matrix: tuple

    @property
    def bbox(self):
        w, h, x, y = self.matrix
        return [float(v) for v in (x, y, x + w, y + h)]


class _Tokens(q.TokenFilter):
    """Index byte offsets in qpdf's decoded content. Never reserialize unrelated instructions."""

    def __init__(self):
        super().__init__()
        self.tokens = []
        self.offset = 0

    def handle_token(self, token):
        kind = token.type_
        raw = token.raw_value
        if kind in (q.TokenType.bad, q.TokenType.inline_image) or token.error_msg:
            raise ValueError('unsupported page content')
        if self.offset + len(raw) > 8 << 20 or len(self.tokens) >= 100_000:
            raise ValueError('output_limit')
        if kind not in (q.TokenType.space, q.TokenType.comment, q.TokenType.eof):
            self.tokens.append((self.offset, kind, raw))
        self.offset += len(raw)
        return token


def _candidate(tokens, i, resources, version, bounds):
    # Only q width 0 0 height x y cm /Resource Do Q. Strings containing operators never match.
    block = tokens[i:i + 11]
    if len(block) != 11 or [block[k][2] for k in (7, 9, 10)] != [b'cm', b'Do', b'Q']:
        return None
    if block[8][1] != q.TokenType.name_ or any(
        kind not in (q.TokenType.real, q.TokenType.integer) or len(raw) > 20 for _, kind, raw in block[1:7]
    ):
        return None
    name = block[8][2]
    obj = resources.get(q.Object.parse(name))
    if (not isinstance(obj, q.Stream) or obj.get('/Subtype') != q.Name.Image or obj.get('/ImageMask')
            or any(key in obj for key in ('/OC', '/Alternates', '/F', '/OPI'))):
        return None
    w, b, c, h, x, y = (Decimal(raw.decode('ascii')) for _, _, raw in block[1:7])
    left, bottom, right, top = bounds
    if b or c or not (left <= x < x + w <= right and bottom <= y < y + h <= top):
        return None
    start = block[0][0]
    uid = 'image-' + sha256(f'{version}:{start}'.encode()).hexdigest()
    return _Placement(uid, start, block[-1][0] + 1, name, (w, h, x, y))


def _scan(page, version):
    bounds = tuple(Decimal(str(n)) for n in visible(page))
    resources = page.resources.get('/XObject', q.Dictionary())
    if '/Contents' not in page.obj or not resources:
        return b'', []
    index = _Tokens()
    content = page.get_filtered_contents(index)
    if len(content) != index.offset:
        raise ValueError('ambiguous stream offsets')
    placements = []
    depth = marked = text = 0
    default_state = True
    for i, (_, kind, op) in enumerate(index.tokens):
        if kind != q.TokenType.word:
            continue
        if op == b'q':
            if default_state and not (depth or marked or text):
                candidate = _candidate(index.tokens, i, resources, version, bounds)
                if candidate:
                    placements.append(candidate)
            depth += 1
        elif op == b'Q':
            depth -= 1
        elif op in (b'BMC', b'BDC'):
            marked += 1
        elif op == b'EMC':
            marked -= 1
        elif op == b'BT':
            text += 1
        elif op == b'ET':
            text -= 1
        elif not depth and op in (b'cm', b'gs', b'W', b'W*', b'Tr'):
            # An inherited transform, clip or graphics state would invalidate page-space geometry.
            default_state = False
        if min(depth, marked, text) < 0 or text > 1:
            raise ValueError('unbalanced page contents')
    if depth or marked or text:
        raise ValueError('unbalanced page contents')
    if len(placements) > 1000:
        raise ValueError('output_limit')
    return content, placements


def _replacement(page, placement, args):
    w, h, x, y = placement.matrix
    if isinstance(args, Move):
        x += Decimal(str(args.dx))
        y += Decimal(str(args.dy))
    elif isinstance(args, Resize):
        w, h = Decimal(str(args.width)), Decimal(str(args.height))
    else:
        return b' '
    if (w, h, x, y) == placement.matrix:
        raise ValueError('unchanged placement')
    if any(len(f'{v:f}') > 20 for v in (w, h, x, y)):
        raise ValueError('unsupported placement precision')
    check_box(page, [float(v) for v in (x, y, x + w, y + h)])
    matrix = f'q {w:f} 0 0 {h:f} {x:f} {y:f} cm '.encode()
    return matrix + placement.name + b' Do Q'


def execute(data: bytes, name: str, params: dict) -> dict | bytes:
    model = READ_SCHEMAS.get(name) or SCHEMAS.get(name)
    if model is None:
        raise ValueError('unsupported_operation')
    args = model.model_validate(params)
    try:
        with _source(data) as pdf:
            if args.page > len(pdf.pages):
                raise ValueError('page out of range')
            page = pdf.pages[args.page - 1]
            digest = sha256(data).hexdigest()
            content, entries = _scan(page, f'{digest}:{args.page}')
            if name in READ_SCHEMAS:
                elements = [dict(type='image', element_id=p.element_id, bbox=p.bbox) for p in entries]
                return dict(page=args.page, sha256=digest, elements=elements)
            placement = next((p for p in entries if p.element_id == args.element_id), None)
            if placement is None:
                raise ValueError('stale or unsupported image placement')
            draw = _replacement(page, placement, args)
            # Replace this page's reference only. Other pages may share both Contents and XObjects.
            page.obj.Contents = pdf.make_stream(content[:placement.start] + draw + content[placement.end:])
            result = _save(pdf)
        if len(result) > MAX_BYTES:
            raise ValueError('output_limit')
        with _source(result) as check:
            if check.check_pdf_syntax():
                raise ValueError('PDF output validation failed')
        return result
    except (q.PdfError, q.PasswordError, ArithmeticError, RuntimeError, IndexError, KeyError, TypeError, AttributeError) as exc:
        raise ValueError('invalid or unsupported PDF image placement') from exc
