"""Edit simple, single-widget AcroForm fields in memory."""
from io import BytesIO
from typing import Annotated, Literal

import pikepdf as q
from pydantic import Field, model_validator

from . import MAX_BYTES
from .engine import _save, _source
from .engine_models import Params, Region
from .engine_raster import check_box

Name = Annotated[str, Field(min_length=1, max_length=512, pattern=r'^[^.\x00-\x1f\x7f]+$')]
Label = Annotated[str, Field(min_length=1, max_length=256, pattern=r'^[ -~]+$')]
COMBO = 1 << 17


class AddField(Region):
    """Add a flat AcroForm widget with an initial value equal to its reset default."""

    name: Name
    kind: Literal['text', 'checkbox', 'dropdown']
    default: Annotated[str, Field(max_length=4096, pattern=r'^[ -~]*$')] | bool | None = None
    options: list[Label] | None = Field(default=None, min_length=1, max_length=500)

    @model_validator(mode='after')
    def valid_field(self):
        if not self.name.strip():
            raise ValueError('blank field name')
        if self.kind == 'dropdown':
            if not self.options or len(set(self.options)) != len(self.options):
                raise ValueError('unique dropdown options required')
            if self.default is not None and self.default not in self.options:
                raise ValueError('unknown dropdown default')
        elif self.options is not None or (self.default is not None and
                                          isinstance(self.default, bool) != (self.kind == 'checkbox')):
            raise ValueError('invalid options or default for field type')
        return self


class ResetForm(Params):
    """Restore selected fields to their defaults. Omit fields to reset the whole form."""

    fields: list[Name] | None = Field(default=None, min_length=1, max_length=500)


class DeleteField(Params):
    """Remove a single field and its page widget by name."""

    name: Name


SCHEMAS = {'pdf.add_form_field': AddField, 'pdf.reset_form': ResetForm, 'pdf.delete_form_field': DeleteField}


def _appearance(pdf, width, height, commands, resources=None):
    w, h = width - 1, height - 1
    border = f'q 1 g 0 G .5 .5 {w:.6f} {h:.6f} re B Q\n'
    return pdf.make_stream((border + commands).encode('ascii'), Type=q.Name.XObject, Subtype=q.Name.Form,
                           BBox=[0, 0, width, height], Resources=resources or q.Dictionary())


def _font(pdf, form):
    if '/DR' not in form:
        form.DR = q.Dictionary()
    if '/Font' not in form.DR:
        form.DR.Font = q.Dictionary()
    fonts = form.DR.Font
    font = q.Dictionary(Type=q.Name.Font, Subtype=q.Name.Type1, BaseFont=q.Name.Helvetica, Encoding=q.Name.WinAnsiEncoding)
    index = 0
    key = '/VNMHelv'
    while key in fonts and fonts[key] != font:
        index += 1
        key = f'/VNMHelv{index}'
    if key not in fonts:
        fonts[key] = pdf.make_indirect(font)
    return key, q.Dictionary(Font=q.Dictionary({key: fonts[key]}))


def _reset(pdf, form, widget):
    if widget.FT == q.Name.Btn:
        state = widget.get('/DV', q.Name.Off)
        normal = widget.AP.N
        if not isinstance(state, q.Name) or not isinstance(normal, q.Dictionary) or str(state) not in normal:
            raise ValueError('invalid checkbox default')
        widget.V = widget.AS = state
        return
    value = widget.get('/DV', q.String(''))
    if not isinstance(value, q.String) or any(not ' ' <= c <= '~' for c in str(value)):
        raise ValueError('unsupported default text')
    if widget.FT == q.Name.Ch:
        if '/I' in widget:
            del widget.I
        # Single-select combos use /V alone. A redundant /I can go stale on fill.
        if '/DV' in widget and value not in list(widget.Opt):
            raise ValueError('unknown dropdown default')
    if '/DV' in widget:
        widget.V = value
    elif '/V' in widget:
        del widget.V
    x, y, r, t = map(float, widget.Rect)
    w, h = r - x, t - y
    if min(w, h) < 6:
        raise ValueError('field too small')
    key, resources = _font(pdf, form)
    size = min(12, h - 4)
    widget.DA = f'{key} {size:.6f} Tf 0 g'
    if '/DA' not in form:
        form.DA = widget.DA
    text = str(value).encode('ascii').hex()
    commands = (f'/Tx BMC q 2 2 {w-4:.6f} {h-4:.6f} re W n BT {widget.DA} '
                f'2 {(h-size*.7)/2:.6f} Td <{text}> Tj ET Q EMC')
    widget.AP = q.Dictionary(N=_appearance(pdf, w, h, commands, resources))


def _add(pdf, form, p):
    page = pdf.pages[p.page - 1]
    check_box(page, p.bbox)
    x, y, r, t = p.bbox
    w, h = r - x, t - y
    if p.kind == 'checkbox' and min(w, h) < 6:
        raise ValueError('field too small')
    widget = pdf.make_indirect(q.Dictionary(Type=q.Name.Annot, Subtype=q.Name.Widget, Rect=p.bbox,
                                            T=p.name, P=page.obj, F=4, MK=q.Dictionary(BC=[0], BG=[1])))
    if p.kind == 'checkbox':
        widget.FT = q.Name.Btn
        widget.DV = q.Name.Yes if p.default else q.Name.Off
        mark = f'q 1.5 w 2 2 m {w-2:.6f} {h-2:.6f} l 2 {h-2:.6f} m {w-2:.6f} 2 l S Q'
        widget.AP = q.Dictionary(N=q.Dictionary(Off=_appearance(pdf, w, h, ''), Yes=_appearance(pdf, w, h, mark)))
    elif p.kind == 'dropdown':
        widget.FT, widget.Ff, widget.Opt = q.Name.Ch, COMBO, p.options
        widget.DV = p.options[0] if p.default is None else p.default
    else:
        widget.FT, widget.DV = q.Name.Tx, p.default or ''
    _reset(pdf, form, widget)
    form.Fields = q.Array([*form.Fields, widget])
    page.obj.Annots = q.Array([*page.get('/Annots', []), widget])


def _edit(pdf, p):
    if '/AcroForm' not in pdf.Root:
        if not isinstance(p, AddField):
            raise ValueError('missing form')
        pdf.Root.AcroForm = pdf.make_indirect(q.Dictionary(Fields=[]))
    form = pdf.Root.AcroForm
    if '/XFA' in form or form.get('/CO') or not isinstance(form.Fields, q.Array):
        raise ValueError('unsupported form')
    fields = {}
    for widget in form.Fields:
        if '/Kids' in widget or '/Parent' in widget or not isinstance(widget.T, q.String) or str(widget.T) in fields:
            raise ValueError('nested or ambiguous field')
        fields[str(widget.T)] = widget
    if isinstance(p, AddField):
        if p.name in fields:
            raise ValueError('duplicate field')
        return _add(pdf, form, p)
    names = [p.name] if isinstance(p, DeleteField) else p.fields or list(fields)
    if not names or len(names) != len(set(names)) or not fields.keys() >= set(names):
        raise ValueError('missing or duplicate fields')
    locations = {}
    for page in pdf.pages:
        for annotation in page.get('/Annots', []):
            locations.setdefault(annotation.objgen, []).append(page)
    for name in names:
        widget = fields[name]
        pages = locations.get(widget.objgen, [])
        if (not widget.is_indirect or len(pages) != 1 or widget.Subtype != q.Name.Widget
                or widget.FT not in (q.Name.Tx, q.Name.Btn, q.Name.Ch)
                or widget.get('/Ff', 0) & ~(6 | (COMBO if widget.FT == q.Name.Ch else 0))
                or (widget.FT == q.Name.Ch and not widget.Ff & COMBO)
                or widget.get('/F', 0) & (64 | 128 | 512) or '/AA' in widget):
            raise ValueError('unsupported or locked widget')
        page = pages[0]
        if isinstance(p, DeleteField):
            page.obj.Annots = q.Array([a for a in page.Annots if a.objgen != widget.objgen])
            form.Fields = q.Array([a for a in form.Fields if a.objgen != widget.objgen])
        else:
            check_box(page, list(map(float, widget.Rect)))
            _reset(pdf, form, widget)


def execute(data: bytes, name: str, params: dict) -> bytes:
    if not isinstance(name, str) or name not in SCHEMAS or not isinstance(params, dict):
        raise ValueError('invalid form operation or parameters')
    p = SCHEMAS[name].model_validate(params)
    try:
        with _source(data) as pdf:
            _edit(pdf, p)
            result = _save(pdf, min_version='1.4')
        if len(result) > MAX_BYTES:
            raise ValueError('output too large')
        with q.Pdf.open(BytesIO(result), attempt_recovery=False) as check:
            if check.check_pdf_syntax():
                raise ValueError('PDF output validation failed')
        return result
    except (q.PdfError, q.PasswordError, RuntimeError, IndexError, KeyError, TypeError, AttributeError, OverflowError) as exc:
        raise ValueError('invalid or unsupported PDF form') from exc
