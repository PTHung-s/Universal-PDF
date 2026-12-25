# Local PDFBox adapter

Run from the platform directory with a HotSpot JDK 17 on PATH. Installation downloads only pinned build inputs, checks SHA-256 before use and compiles the worker. Reinstall after changing Java source and restart Python processes to refresh the registry. Keep the ignored build directory under administrator control. Do not distribute or commit local build output as source.

```powershell
.venv/Scripts/python.exe pdfbox/install.py
$env:PYTHONPATH = 'src'
.venv/Scripts/python.exe -m pytest -q -p no:cacheprovider tests/test_pdf_box.py
```

The tests use synthetic documents, pypdf, Pillow and PDFium. A missing build skips the integration tests. Check that tests actually ran. The installer reuses matching files offline. Maven Central supplies Apache PDFBox, FontBox and PDFBox IO 3.0.8 and Commons Logging 1.4.0 (Apache 2.0, keep each jar's META-INF licenses and notices). The Noto project supplies Noto Sans Regular under SIL OFL 1.1. Retain its downloaded LICENSE alongside the font. All digests and source URLs are in [install.py](../../pdfbox/install.py). No Maven, application package changes or external service are needed.

## Python contract

`core.pdf.box.SCHEMAS: dict[str, type[BaseModel]]` advertises edits only. Missing Java or a missing, stale or checksum-mismatched installation disables these schemas at import. `execute(data: bytes, operation: str, params: dict) -> bytes` validates strict inputs, rejects unknown fields and returns a new PDF. `inspect_signatures(data: bytes) -> dict` is a separate local read because the workspace registers every box schema as a write.

```python
from core.pdf import box

report = box.inspect_signatures(data)
updated = box.execute(data, "pdf.insert_text", {
    "page": 1, "bbox": [36, 48, 250, 80], "text": "Xin chào Việt Nam",
})
```

Pages start at 1. `bbox` is `[x0, y0, x1, y1]` in absolute, unrotated PDF points with the origin at bottom left. Keep the rectangle inside the crop box. Account for crop offsets and viewer rotation before calling. Text is one printable NFC line using embedded Noto Sans. Unsupported glyphs or overflowing text fail. `color` accepts `#RRGGBB` and defaults to black.

| Operation | Parameters and behavior |
| --- | --- |
| `pdf.insert_text` | `page`, `bbox`, `text`, optional `font_size` (12), `color`. Left aligned above the lower edge. |
| `pdf.insert_image` | `page`, `bbox`, `image_base64` containing raw PNG or JPEG base64. Stretches to the rectangle. Maximum 8 MiB encoded, 8192 per side and 12 million pixels. |
| `pdf.insert_link` | `page`, `bbox` and exactly one of `url` (HTTP or HTTPS without credentials) or `target_page`. The worker never follows links. |
| `pdf.add_watermark` | `text`, optional `opacity` (0.25), `font_size` (36), `color`, `pages`, `bbox`. Centered in the rectangle or crop box. |
| `pdf.add_page_numbers` | Optional `start` (1), `prefix`, `font_size` (12), `color`, `pages`, `bbox`. Centered in the rectangle or bottom center of the crop box. Both batch edits default to all pages. Numbering follows the specified unique page order. |
| `pdf.replace_text` | `page`, `old_text`, `new_text`, optional `occurrence`. Omit `occurrence` to require a unique exact substring. Set it to 1 for the first match, 2 for the second, etc. Matches include overlaps and follow page content stream order, which may differ from reading order. Each match must fit within one `Tj` string or one string element of `TJ` with explicit `Tf` in the text object. Supports round-trippable standard 14 fonts and subset Noto Sans Regular. A shorter replacement leaves the next glyph in position. Wider text, split glyphs, XObjects, inline images and graphics state overrides are rejected. This edit does not provide secure redaction. |
| `pdf.transform_content` | `page`, optional `scale` (1), `dx`, `dy` (0). Prepends a transformation matrix about the absolute origin. Page boxes stay fixed and may clip moved content. Rejects annotated or empty pages. |

Inspection returns `{"verified": false, "signatures": [{"byte_range": [0, 12, 40, 50]}]}` for an example signature. The entries reflect PDF signature fields and indirect dictionaries containing ByteRange. These are untrusted structural markers. No certificate, digest, trust chain or revocation verification takes place. Edits reject detected signatures, catalog permissions and encrypted inputs. Keep platform preflight and authorization in front of this adapter. Existing actions and attachments are not sanitized.

## Isolation and lifecycle

One lazy JVM per Python process handles serialized requests over inherited, length-prefixed pipes. The single-job workspace worker therefore amortizes JVM startup across commands in a batch. There is no listening port, caller-provided path, document persistence or runtime download. A child exits on parent exit. Each request uses a fresh PDF document. Limits include 32 MiB each way, 1500 pages, 250000 cross-reference entries, a 384 MiB JVM heap and separate 20 second queue and exchange deadlines. The workspace may impose lower limits, including its JSON envelope cap. A timeout terminates the child. A subsequent call starts a fresh one. Invalid edits raise `ValueError`, worker failure raises `RuntimeError` and a full queue raises `TimeoutError`.

Use OS resource limits, network isolation and least privilege in deployment. The process boundary alone is not an OS sandbox. Do not log document bytes, user strings or raw validation errors.
