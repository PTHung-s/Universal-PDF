# AcroForm data exchange and tab order

These operations accept flat AcroForms with 1–500 uniquely named fields, each merged with a single widget. Signed, certified, encrypted, XFA and hierarchical forms are rejected. Data files are limited to 1 MiB decoded, encoded as UTF-8 and transported as standard base64. The PDF stays separate from the form data.

## Export

Call `pdf.export_form_data` with `{"format":"xfdf"}`. The read result contains `sha256` of the source PDF, `mime_type` and `data_base64`.

| Format | MIME type | Contents |
| --- | --- | --- |
| `csv` | `text/csv` | Quoted `name,value` header and one row per field |
| `xml` | `application/xml` | `form` root containing `fields`, then `field` elements with `name` and one `value` child |
| `xfdf` | `application/vnd.adobe.xfdf` | `xfdf` root in the Adobe XFDF namespace containing the same flat field structure |

Exports include current text values, a single selected choice from a simple string list, and checkbox appearance state names such as `Yes` or `Off`. Password, file selection, rich text, radio, push button, multi-select, signature and NoExport fields cause export to fail. Treat exported values as sensitive document data.

CSV cells starting with an apostrophe, tab, carriage return, line feed or a formula marker after optional whitespace get an apostrophe prefix. The importer reverses this convention. Use XFDF when external spreadsheet tools might reinterpret cells.

## Import

Call `pdf.import_form_data` with `{"format":"csv","data_base64":"bmFtZSx2YWx1ZQp3aG8sQWRh"}` to set the text field `who` to `Ada`. The equivalent `xfdf` payload before base64 encoding is

```xml
<xfdf xmlns="http://ns.adobe.com/xfdf/">
  <fields><field name="who"><value>Ada</value></field></fields>
</xfdf>
```

Supply at least one field. Names must be unique and match existing fields. Use the target checkbox's actual appearance state name. Existing indexed choices with `/I` are rejected on import because the fill operation updates only the value. Import validates all rows and calls `pdf.fill_form` once. Read-only fields fail the operation. Omitted fields and reset defaults stay unchanged.

The importer accepts CSV or fields-only XFDF. Generic XML is export-only. The XFDF subset excludes DTDs, entity declarations, comments, file references, annotations, nested fields and rich text. No external resources are loaded.

## Tab order

Call `pdf.set_tab_order` with `{"page":1,"fields":["who","agree"]}`. List every widget on the selected one-based page once. The output uses PDF 2.0 `/Tabs /A` and rearranges widget references in the page annotation array. Non-widget annotation slots, other pages and the form's field array retain their positions. Viewers that ignore PDF 2.0 annotation order may navigate differently.

## Verification

From the platform directory run

```powershell
$env:PYTHONPATH = 'src'
.venv\Scripts\python.exe -m pytest --noconftest -q tests/test_pdf_form_exchange.py
```

The tests inspect the decoded exports, round-trip CSV and XFDF through the fill engine, read back the resulting fields and annotation references with pypdf, and check rejection of invalid payloads and protected documents.
