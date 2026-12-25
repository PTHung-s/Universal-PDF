"""Bounded exchange of flat AcroForm values and explicit page widget ordering."""
import csv
import re
from base64 import b64decode, b64encode
from copy import deepcopy
from hashlib import sha256
from io import StringIO
from typing import Literal
from xml.etree import ElementTree as ET

import pikepdf as q
from pydantic import Field

from . import engine
from .engine_models import FieldName, Fill, PageNumber, Params

LIMIT = 1 << 20
NS = 'http://ns.adobe.com/xfdf/'
MIMES = {'csv': 'text/csv', 'xml': 'application/xml', 'xfdf': 'application/vnd.adobe.xfdf'}


class Export(Params):
    """Export flat AcroForm values to UTF-8 CSV, XML or XFDF."""

    format: Literal['csv', 'xml', 'xfdf']


class Import(Params):
    """Fill named fields from base64-encoded UTF-8 CSV or flat XFDF."""

    format: Literal['csv', 'xfdf']
    data_base64: str = Field(min_length=4, max_length=4 * ((LIMIT + 2) // 3))


class TabOrder(Params):
    """Order every widget on a one-based page by name using PDF 2.0 annotation order."""

    page: PageNumber
    fields: list[FieldName] = Field(min_length=1, max_length=500)


READ_SCHEMAS = {'pdf.export_form_data': Export}
SCHEMAS = {'pdf.import_form_data': Import, 'pdf.set_tab_order': TabOrder}


def describe(name: str) -> tuple[str, dict]:
    from .contracts import BASE64, result

    return READ_SCHEMAS[name].__doc__, deepcopy(result(mime_type={'enum': list(MIMES.values())}, data_base64=BASE64))


def _fields(pdf):
    form = pdf.Root.get('/AcroForm')
    if not form or '/XFA' in form or not isinstance(form.Fields, q.Array) or not 1 <= len(form.Fields) <= 500:
        raise ValueError('requires a flat AcroForm with 1 to 500 fields')
    fields = {}
    for widget in form.Fields:
        if (not widget.is_indirect or widget.Subtype != q.Name.Widget or '/Kids' in widget or '/Parent' in widget
                or not isinstance(widget.T, q.String) or not 1 <= len(str(widget.T)) <= 512
                or str(widget.T) in fields or '.' in str(widget.T)):
            raise ValueError('nested or ambiguous form field')
        fields[str(widget.T)] = widget
    return fields


def _convert(widget, text=None):
    flags = widget.get('/Ff', 0)
    if flags & 4 or widget.FT not in (q.Name.Tx, q.Name.Ch, q.Name.Btn):
        raise ValueError('unsupported or non-exportable field')
    if widget.FT == q.Name.Btn:
        if flags & (32768 | 65536) or not isinstance(widget.AP.N, q.Dictionary):
            raise ValueError('requires a checkbox')
        states = {key[1:] for key in widget.AP.N.keys()}
        current = widget.get('/V', q.Name.Off)
        if len(states) != 2 or 'Off' not in states or not isinstance(current, q.Name):
            raise ValueError('unsupported checkbox states')
        state = str(current)[1:] if text is None else text
        if state not in states:
            raise ValueError('unknown checkbox state')
        return state if text is None else state != 'Off'
    if widget.FT == q.Name.Tx and flags & (8192 | 1048576 | 33554432):
        raise ValueError('unsupported text field')
    if text is None:
        value = widget.get('/V', q.String(''))
        if not isinstance(value, q.String):
            raise ValueError('expected one string value')
        text = str(value)
    elif widget.FT == q.Name.Ch and '/I' in widget:
        # The fill path updates /V only. Do not leave conflicting selection indices.
        raise ValueError('indexed choice import unsupported')
    if len(text) > 8192:
        raise ValueError('field value too large')
    if widget.FT == q.Name.Ch:
        if (flags & 2097152 or not isinstance(widget.Opt, q.Array)
                or not all(isinstance(o, q.String) for o in widget.Opt) or text not in list(widget.Opt)):
            raise ValueError('unsupported choice or value')
    return text


def _escape(value):
    # Also escape a leading apostrophe, so import can reverse the prefix unambiguously.
    if value.startswith(("'", '\t', '\r', '\n')) or value.lstrip().startswith(('=', '+', '-', '@', '＝', '＋', '－', '＠')):
        return "'" + value
    return value


def _unescape(value):
    return value[1:] if value.startswith("'") and _escape(value[1:]) == value else value


def _export(data, fields, fmt):
    rows = {key: _convert(widget) for key, widget in fields.items()}
    Fill(fields=rows)
    if any(re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]', s) for pair in rows.items() for s in pair):
        raise ValueError('unsupported control character')
    if fmt == 'csv':
        output = StringIO(newline='')
        writer = csv.writer(output, quoting=csv.QUOTE_ALL)
        writer.writerow(['name', 'value'])
        writer.writerows((_escape(k), _escape(v)) for k, v in rows.items())
        raw = output.getvalue().encode()
    else:
        root = ET.Element('xfdf', xmlns=NS) if fmt == 'xfdf' else ET.Element('form')
        container = ET.SubElement(root, 'fields')
        for key, value in rows.items():
            ET.SubElement(ET.SubElement(container, 'field', name=key), 'value').text = value
        raw = ET.tostring(root, encoding='utf-8', xml_declaration=True).replace(b'\r', b'&#13;')
    if len(raw) > LIMIT:
        raise ValueError('form data too large')
    return dict(sha256=sha256(data).hexdigest(), mime_type=MIMES[fmt], data_base64=b64encode(raw).decode())


def _xfdf(text):
    # Parse only decoded UTF-8. Block declarations before the XML parser can expand entities.
    if text.count('<') > 2005 or '<!' in text or '\x00' in text or '<?' in re.sub(r'^<\?xml\s+[^?]*\?>', '', text):
        raise ValueError('unsupported XFDF declaration')
    root = ET.fromstring(text)
    prefix = '{' + NS + '}'
    if (root.tag != prefix + 'xfdf' or len(root) != 1 or root[0].tag != prefix + 'fields'
            or set(root.attrib) - {'{http://www.w3.org/XML/1998/namespace}space'} or root[0].attrib):
        raise ValueError('requires fields-only XFDF')
    for node in root.iter():
        if (node.tail or '').strip() or (node.tag != prefix + 'value' and (node.text or '').strip()):
            raise ValueError('unexpected XFDF content')
    for field in root[0]:
        if (field.tag != prefix + 'field' or set(field.attrib) != {'name'} or len(field) != 1
                or field[0].tag != prefix + 'value' or field[0].attrib or len(field[0])):
            raise ValueError('expected flat XFDF field')
        yield field.attrib['name'], field[0].text or ''


def _rows(p):
    raw = b64decode(p.data_base64, validate=True)
    if len(raw) > LIMIT or b'\x00' in raw:
        raise ValueError('invalid form data')
    text = raw.decode('utf-8-sig')
    if p.format == 'xfdf':
        yield from _xfdf(text)
        return
    rows = csv.reader(StringIO(text, newline=''), strict=True)
    if next(rows, None) != ['name', 'value']:
        raise ValueError('expected name,value header')
    for key, value in rows:
        yield _unescape(key), _unescape(value)


def _order(pdf, fields, p):
    page = pdf.pages[p.page - 1]
    annots = list(page.Annots)
    slots = [i for i, item in enumerate(annots) if item.Subtype == q.Name.Widget]
    if len(set(p.fields)) != len(p.fields) or not fields.keys() >= set(p.fields):
        raise ValueError('unknown or repeated field')
    ordered = [fields[k] for k in p.fields]
    if len(slots) != len(ordered) or {annots[i].objgen for i in slots} != {item.objgen for item in ordered}:
        raise ValueError('expected every widget on this page exactly once')
    for index, widget in zip(slots, ordered):
        annots[index] = widget
    page.obj.Annots = q.Array(annots)
    page.obj.Tabs = q.Name.A
    result = engine._save(pdf, min_version='2.0')
    with engine._source(result) as check:
        if check.check_pdf_syntax():
            raise ValueError('invalid tab order output')
    return result


def execute(data: bytes, name: str, params: dict) -> dict | bytes:
    schemas = READ_SCHEMAS | SCHEMAS
    if not isinstance(name, str) or name not in schemas or not isinstance(params, dict):
        raise ValueError('invalid form operation or parameters')
    p = schemas[name].model_validate(params)
    try:
        with engine._source(data) as pdf:
            fields = _fields(pdf)
            if isinstance(p, Export):
                return _export(data, fields, p.format)
            if isinstance(p, TabOrder):
                return _order(pdf, fields, p)
            updates = {}
            for key, value in _rows(p):
                if key not in fields or key in updates:
                    raise ValueError('unknown or duplicate field')
                updates[key] = _convert(fields[key], value)
        return engine.execute(data, 'pdf.fill_form', {'fields': updates})
    except (q.PdfError, q.PasswordError, RuntimeError, IndexError, KeyError, TypeError, AttributeError,
            OverflowError, ET.ParseError, csv.Error) as exc:
        raise ValueError('invalid or unsupported form exchange') from exc
