"""Native annotation dictionaries and AcroForm updates."""
from uuid import uuid4

import pikepdf as q
from pikepdf.form import CheckboxField, ChoiceField, Form, RadioButtonGroup, TextField

from .engine_models import Annotation, DeleteAnnotation, Fill, Highlight, UpdateAnnotation
from .engine_raster import check_box

SUBTYPES = {
    'highlight': q.Name.Highlight, 'underline': q.Name.Underline, 'strikethrough': q.Name.StrikeOut,
    'rectangle': q.Name.Square, 'circle': q.Name.Circle, 'line': q.Name.Line, 'arrow': q.Name.Line,
    'ink': q.Name.Ink, 'note': q.Name.Text,
}


def annotate(pdf: q.Pdf, p: Highlight | DeleteAnnotation):
    if p.page > len(pdf.pages):
        raise ValueError('page out of range')
    page = pdf.pages[p.page-1]
    annotations = q.Array(page.get('/Annots', []))
    uid = str(uuid4())
    if isinstance(p, DeleteAnnotation):
        if p.index >= len(annotations):
            raise ValueError('annotation out of range')
        old = annotations[p.index]
        if old.get('/Subtype') not in SUBTYPES.values() or old.get('/F', 0) & (64 | 128 | 512):
            raise ValueError('locked or unsupported annotation')
        if '/Popup' in old or '/IRT' in old or any(a.get('/IRT') is not None and a.IRT.objgen == old.objgen for a in annotations):
            raise ValueError('threaded annotation unsupported')
        uid = str(old.get('/NM', uid))
        del annotations[p.index]
        if not isinstance(p, UpdateAnnotation):
            page.obj.Annots = annotations
            return
    check_box(page, p.bbox)
    kind = p.kind if isinstance(p, Annotation) else 'highlight'
    width = p.thickness if isinstance(p, Annotation) else 1
    rgb = [int(p.color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    x, y, r, t = p.bbox
    item = q.Dictionary(Type=q.Name.Annot, Subtype=SUBTYPES[kind], Rect=p.bbox, C=rgb, CA=p.opacity,
                      Contents=p.contents, F=4, NM=uid, P=page.obj, BS=q.Dictionary(W=width, S=q.Name.S))
    if kind in {'highlight', 'underline', 'strikethrough'}:
        item.QuadPoints = [x, t, r, t, x, y, r, y]
        # Supply an appearance for viewers that do not synthesize text markup.
        w, h = r-x, t-y
        stripe = h if kind == 'highlight' else min(width, h)
        offset = (h-stripe) / 2 if kind == 'strikethrough' else 0
        blend = q.Dictionary(ca=p.opacity, BM=q.Name.Multiply if kind == 'highlight' else q.Name.Normal)
        color = ' '.join(f'{v:.6f}' for v in rgb)
        commands = f'q /GS gs {color} rg 0 {offset:.6f} {w:.6f} {stripe:.6f} re f Q'
        item.AP = q.Dictionary(N=pdf.make_stream(commands.encode(), Type=q.Name.XObject, Subtype=q.Name.Form,
                         BBox=[0, 0, w, h], Resources=q.Dictionary(ExtGState=q.Dictionary(GS=blend))))
    elif kind in {'line', 'arrow'}:
        item.L = p.bbox
        if kind == 'arrow':
            item.LE = [q.Name('/None'), q.Name.OpenArrow]
    elif kind == 'ink':
        item.InkList = [[v for point in p.points for v in point]]
    elif kind == 'note':
        item.Name = q.Name.Comment
    obj = pdf.make_indirect(item)
    if isinstance(p, UpdateAnnotation):
        annotations = q.Array([*list(annotations)[:p.index], obj, *list(annotations)[p.index:]])
    else:
        annotations.append(obj)
    page.obj.Annots = annotations


def forms(pdf: q.Pdf, p):
    if '/AcroForm' not in pdf.Root or '/XFA' in pdf.Root.AcroForm:
        raise ValueError('requires a non-XFA AcroForm')
    if isinstance(p, Fill):
        form = Form(pdf)
        for key, value in p.fields.items():
            if key not in form:
                raise ValueError('unknown field')
            field = form[key]
            if isinstance(field, list) or field.is_read_only:
                raise ValueError('ambiguous or read-only field')
            if isinstance(field, CheckboxField) and isinstance(value, bool):
                field.checked = value
                actual = field.checked
            elif isinstance(field, RadioButtonGroup) and isinstance(value, str):
                selected = q.Name('/' + value.lstrip('/'))
                if selected not in field.states or selected == q.Name.Off:
                    raise ValueError('unknown radio choice')
                field.value = selected
                actual = str(field.value).lstrip('/')
                value = value.lstrip('/')
            elif isinstance(field, (TextField, ChoiceField)) and isinstance(value, str):
                if isinstance(field, TextField) and int(field.flags) & (8192 | 1048576 | 33554432):
                    raise ValueError('unsupported text field')
                if isinstance(field, ChoiceField) and int(field.flags) & 2097152:
                    raise ValueError('multi-select unsupported')
                field.value = value
                actual = field.value
            else:
                raise ValueError('unsupported field or value type')
            if actual != value:
                raise ValueError('field value mismatch')
        pdf.generate_appearance_streams()
        return
    pdf.generate_appearance_streams()
    for page in pdf.pages:
        for a in page.get('/Annots', []):
            if a.get('/Subtype') != q.Name.Widget or '/N' not in a.get('/AP', {}):
                raise ValueError('flatten requires widgets with appearances and no other annotations')
    pdf.flatten_annotations()
    if any(page.get('/Annots') for page in pdf.pages):
        raise ValueError('incomplete flattening')
    if '/AcroForm' in pdf.Root:
        del pdf.Root.AcroForm
