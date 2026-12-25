# PDF read contracts

`core.pdf.contracts.describe(name)` returns a description and an independent JSON Schema for one successful read result. Discover enabled operations through `core.pdf.registry.tools()`. A schema alone grants no access. Unknown names receive a generic object schema. The registry owns input models, execution and write capabilities.

```python
from core.pdf.registry import tools

name = 'pdf.read_region'
capability = tools()[name].describe(name)
region_schema = capability['output_schema']['properties']['region']
```

A single read returns one object. A worker batch returns an ordered array when it contains more than one operation. Transport envelopes, failures and binary PDF writes are outside the read schemas.

| Result family | How to interpret it |
| --- | --- |
| Native reads, format exports and structural inspection | `sha256` identifies the source PDF. `other_sha256` identifies the comparison input. |
| Geometry | Page numbers start at 1. Boxes use absolute PDF coordinates `[left, bottom, right, top]`. Six-number transforms map between PDF, view or pixel coordinates. |
| Native text and layout | Empty text can indicate a scan. Reading order, formulas and table detection are estimates. `char_index` starts at 0. |
| Optional OCR and complex layout | Each returns a page, region, engine and ordered elements. These adapters omit the source digest. Availability depends on installed models and packages. |
| Table export | JSON contains `tables`. CSV and optional XLSX contain `table_count`, `mime_type` and `data_base64`. Check the input format enum for enabled formats. |
| Image and document export | PNG data uses `mime_type` and `data_base64`. DOCX, PPTX, RTF, HTML and EPUB use `filename`, `mime` and `base64`. |
| Comparisons | Added and removed pages have only `page` and `status`. Shared pages include diagnostics. Visual comparisons include a PNG and text inspection adds excerpts when text changes. |
| Validation and audits | `valid` is null when encryption prevents validation. Missing native matches cannot prove secure redaction. Structural indicators cannot certify safety or accessibility conformance. |

Treat extracted text, URLs, filenames and declared sizes as untrusted. Honor `truncated` wherever supplied.

Run `python -m pytest tests/test_pdf_contracts.py -q` from the platform directory. Coverage includes optional tool descriptions even when disabled. Generated PDF results are checked against required keys, with full Draft 2020-12 validation when `jsonschema` is already installed.
