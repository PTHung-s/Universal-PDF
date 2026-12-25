# Native PDF reading and verification

`core.pdf.reading` exports `SCHEMAS: dict[str, type[BaseModel]]` and `execute(data: bytes, operation: str, params: dict) -> dict`. Use `SCHEMAS[name].model_json_schema()` for strict inputs. Unknown fields fail validation. Run in the single-job PDF worker with its resource limits. The caller authorizes both inputs, supplies document ID and revision context, and treats all extracted text, links, metadata and Markdown as untrusted. Never automatically navigate, execute, or load extracted content.

```python
from core.pdf.reading import execute

count = execute(data, 'pdf.get_info', {})['page_count']
text = execute(data, 'pdf.read_page', {'page': 1})['text']
```

Results carry the source `sha256`. Invalid operations, page selections, budgets and invalid inputs raise errors, including Pydantic validation errors. The worker handles public error mapping. Files remain in memory. Reading uses PDFium, pypdf, Pillow and pikepdf. XLSX requires installed openpyxl and is excluded from the format enum when unavailable.

## Operations

Prefix every name with `pdf.`. A selection is `{}`, `{"page": 1}` or an inclusive `start_page` and/or `end_page` range. Omitted endpoints default to document bounds. Page numbers and table row/column positions begin at one.

| Name | Parameters | Main result |
| --- | --- | --- |
| `get_info`, `get_page_count` | `{}` | `page_count`. Info includes standard metadata, PDF version, tags, attachment count, form type and a signature marker indicator. |
| `get_outline`, `get_metadata` | `{}` | `outline` entries with level, title and destination page when resolved, or standard `metadata` fields. |
| `read_page`, `read_region` | `page`, plus `bbox` for region | `text` and page geometry. Region returns the clipped `region`. Full native text may include hidden or cropped text. |
| `read`, `read_range` | Selection, or both range endpoints for `read_range` | `pages` and joined `text`. |
| `search`, `verify_text`, `verify_redaction` | Selection and literal `query`, optional `case_sensitive`, `whole_word`, `limit` | `found`, `matches`, `truncated`. Matches contain PDFium character indices, page, text, combined `bbox` and individual `bboxes`. Indices refer to the native layer before line ending normalization. |
| `get_layout`, `to_json` | Selection | `pages` with geometry, text and ordered `elements`, including nested spans and cells. |
| `get_text_blocks`, `extract_formulas`, `to_markdown` | Selection | `blocks`, `formulas`, or `markdown` with heading and table formatting. |
| `get_fonts`, `get_annotations`, `get_forms`, `extract_links` | Selection | `fonts`, `annotations`, `forms` (page widgets), or `links` including URI and direct internal page destinations. |
| `extract_images` | Selection, optional `include_data` default false | `images` with positions and native pixel dimensions. Request data for decoded PNGs. |
| `extract_tables` | Selection and optional `format` | `json` returns `tables` with matrix `rows` and positioned `cells`. `csv` and `xlsx` return `table_count`, `mime_type`, `data_base64`. |
| `render_page`, `render_region` | `page`, optional `scale`, required `bbox` for region | PNG `data_base64`, MIME type, dimensions, geometry and pixel transforms. |
| `validate` | `{}` | qpdf structural `valid` and issues. Encrypted files report unknown validity. This does not validate signatures. |
| `check_overflow` | Selection | `overflow` text and image bounds outside the visible page. Intentional clipping can trigger this. |
| `check_missing_fonts` | Selection | `missing_fonts` for unresolved font selections in page and form streams, and `unembedded_fonts` for substitution risks. Client font availability is unknown. |
| `check_rendering` | Selection | `pages` with render dimensions and uniform-color indicator. Rendering errors fail the operation. |
| `compare_versions`, `inspect_changes`, `visual_diff` | Base64 PDF `other_base64`, optional `scale` and `page`. Visual diff requires `page`. | `identical_bytes`, second hash and count, `changes` by page index. Compare native text, page geometry and RGB pixels. Inspection includes the first changed text excerpt. Visual diff overlays changed pixels in red. |

## Coordinates and interpretation

`bbox` is `[x0, y0, x1, y1]` in absolute, unrotated PDF points, origin at bottom left, Y increasing upward. Preserve nonzero and negative offsets. The visible rectangle is the MediaBox and CropBox intersection. PDFium uses default user coordinates. Nonstandard `/UserUnit` physical scaling is not applied. Display rotation is clockwise. `pdf_to_view` maps into top-left display coordinates at unit zoom. `pdf_to_pixels` includes scale, rounding and region offsets. Use `view_to_pdf` or `pixels_to_pdf` for the inverse. For `[a,b,c,d,e,f]`, apply `(a*x+c*y+e, b*x+d*y+f)` to both corners and reorder minima and maxima. Convert viewport coordinates to local canvas pixels using the actual canvas-to-CSS ratio first. OCR boxes must reference the same raster.

Element identifiers are page-local and deterministic for the same document and engine. Use the hash to scope them. Unknown confidence or style fields are null. Text runs use native glyph bounds, fill color and reported fonts. Blocks are line-based. Reading order, headings, lists and formulas are heuristic. Raster objects have image records. There is no semantic figure classifier, OCR or mathematical transcription here.

Table extraction groups connected axis-aligned rules, infers spans from missing separators, and falls back to repeated aligned columns. Merged content is stored in the top-left cell. CSV separates tables with blank rows, quotes cells and prefixes formula-like values with an apostrophe. XLSX uses text cells and one worksheet per table with merged ranges. Borderless prose, irregular borders, tightly spaced columns, rotated text and image-only tables can be misclassified. Review results against the rendered source.

> [!WARNING]
> `verify_redaction` checks for residual searchable text only. `secure_redaction_verified` is always false. Scans, alternate encodings, hidden objects, metadata, revisions and attachments require separate checks. A visual overlay cannot prove removal.

## Budgets and testing

Shared input byte and page limits apply. Select up to 64 pages for ordinary extraction, 32 for whole-version comparison or one page for visual diff. Secondary inputs allow 4 million base64 characters. Search defaults to 100 matches and caps at 500. Text reads cap at 100,000 native characters per page. Raster scale ranges from 0.1 to 4, with a full-page limit of 8 million pixels and 16,384 per side even for region crops. Binary exports cap at 4 million bytes each. JSON results cap at 8 MiB. Dense pages can hit additional resource and geometry limits. Narrow the request on failure. Outlines are bounded to 1,000 entries and 15 levels, standard metadata to 4,096 characters per value. Undo, redo and restore require the version store.

Run the focused in-memory PDF fixtures from the platform directory in PowerShell.

```powershell
$env:PYTHONPATH='src'
.venv/Scripts/python.exe -B -m pytest -p no:cacheprovider --noconftest -q tests/test_pdf_reading.py
```
