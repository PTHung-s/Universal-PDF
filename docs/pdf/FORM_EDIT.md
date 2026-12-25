# AcroForm editing

Each operation takes one PDF and returns a rewritten PDF. Pass the returned document to the next operation. Use `pdf.fill_form` to change current values and `pdf.flatten_form` to turn supported widgets into page content.

## Field creation

`pdf.add_form_field` accepts one of the following parameter objects per call.

```json
[
  {"name":"person","kind":"text","page":1,"bbox":[40,650,240,675],"default":"Ada"},
  {"name":"approved","kind":"checkbox","page":1,"bbox":[40,610,60,630],"default":true},
  {"name":"city","kind":"dropdown","page":1,"bbox":[40,565,240,590],"options":["Paris","Hue"],"default":"Hue"}
]
```

Pages start at 1. Supply `[left, bottom, right, top]` in unrotated PDF points within the visible page. Both dimensions must be at least 6 points. Field names are unique, nonblank, and exclude periods and ASCII control characters.

| Kind | Default when omitted | Restrictions |
| --- | --- | --- |
| `text` | Empty string | Single line, up to 4096 printable ASCII characters |
| `checkbox` | Unchecked | Boolean default, with `/Yes` and `/Off` appearance states |
| `dropdown` | First option | 1–500 distinct printable ASCII strings, 1–256 characters each. The default must match one option. |

Creation sets the current and default values together. Each widget has a normal appearance stream. Text uses Helvetica and clips at the field edge. Allow enough room for the longest expected value.

## Reset and deletion

- `pdf.reset_form` with `{}` restores every supported field to its stored default. `{"fields":["approved","city"]}` limits the reset to the named fields. A missing default clears text or selection and switches a checkbox off. Missing, repeated, and unsupported targets fail the whole operation.
- `pdf.delete_form_field` with `{"name":"city"}` removes both the field and its page annotation. Other annotations and page content remain. Deletion does not securely erase data elsewhere in the document.

## Scope

Use simple flat AcroForms with a single merged widget per field. The editor rejects signed, certified, encrypted, XFA, nested, and calculation-order forms. Reset and deletion reject locked or read-only targets, radio groups, push buttons, list boxes, multi-select controls and widgets with additional actions. Reset redraws text and dropdown appearances in the editor's standard style. Custom appearance styling is not preserved on reset.

## Verification

The focused tests use synthetic documents, pypdf for independent field inspection and PDFium for rendering after flattening. From the platform directory in PowerShell run

```powershell
$env:PYTHONPATH = 'src'
.venv\Scripts\python.exe -m pytest --noconftest -q tests/test_pdf_form_edit.py
```
