# Native PDF transformations

`core.pdf.engine.SCHEMAS: dict[str, type[BaseModel]]` maps each operation to its strict Pydantic input model. Use `SCHEMAS[name].model_json_schema()` for the exact JSON contract. `execute(data: bytes, operation: str, params: dict) -> bytes` returns one rewritten PDF. Invalid parameters raise `ValidationError` or `ValueError`. The isolated worker maps failures to public error codes. Never log raw commands, validation errors, passwords or document bytes.

Run in the single-job worker. The caller handles authorization for every document, version checks, human approval and retention. No input is interpreted as a filesystem path or fetched from the network. The shared page and byte limits apply to inputs and outputs. The engine reopens every result with recovery disabled and checks qpdf syntax. Structural validation alone cannot guarantee visual fidelity. Review the preview before acceptance.

Page numbers and insert positions start at 1. `pages` contains unique integers. Boxes use `[left,bottom,right,top]` in absolute unrotated PDF points. Keep the original origin, including any nonzero page offset. Boxes must fit the intersection of MediaBox and CropBox. Geometry operations require standard UserUnit. Width and height are unrotated points.

## Operations

| Name | Parameters and behavior |
| --- | --- |
| `pdf.create` | Empty input bytes only. Optional `count`, `width`, `height` default to one 612 × 792 blank page. |
| `pdf.add_page` | Optional `position`, `width`, `height`. Appends by default. |
| `pdf.delete_pages` | `pages` to omit. Must leave at least one page. |
| `pdf.duplicate_pages` | `pages` to duplicate immediately after each original. Requires unannotated pages. |
| `pdf.reorder_pages` | `pages` must be a permutation of all pages in the desired order. |
| `pdf.extract_pages`, `pdf.split` | `pages` in desired order. One output per call. Submit each split separately against the same source. |
| `pdf.merge` | `documents` holds 1–16 additional authorized PDFs encoded as standard base64, up to 4 million characters total. Appends in order. qpdf may rename colliding fields. |
| `pdf.rotate_pages` | `pages`, `degrees` clockwise relative to current rotation, multiples of 90 from −270 to 270. |
| `pdf.crop_pages` | `pages`, `bbox`. Reduces visible area only. |
| `pdf.resize_pages` | `pages`, `width`, `height`. Fits and centers the previous visible area proportionally. Requires unannotated pages. |
| `pdf.highlight` | `page`, `bbox`, optional `color` as `#RRGGBB`, `opacity` in (0,1], `contents`. Defaults to translucent yellow. |
| `pdf.add_annotation` | Highlight fields plus `kind` and optional `thickness`. Kinds are `highlight`, `underline`, `strikethrough`, `rectangle`, `circle`, `line`, `arrow`, `note`, `ink`. Lines run from lower left to upper right. Ink requires `points` as one stroke of `[x,y]` pairs in the box. |
| `pdf.update_annotation` | Full replacement using add fields plus zero-based `index` in the current page's Annots array. Preserves the annotation name. |
| `pdf.delete_annotation` | `page`, `index`. Re-read after deletion. Locked, threaded and unsupported annotations are rejected. |
| `pdf.fill_form` | `fields` maps qualified AcroForm names to text, checkbox booleans, radio state names or single-choice export values. No XFA, signatures, read-only, rich text or password fields. Rendering depends on form fonts and appearances. |
| `pdf.flatten_form` | `{}`. Requires widget appearances and no other annotations. Check the preview for unsupported fonts. |
| `pdf.redact` | `regions` is a nonempty array of objects containing `page` and `bbox`. Permanently rebuilds every page as described below. |
| `pdf.sanitize` | `{}`. Same raster rebuild without black regions. Visible information remains. |
| `pdf.remove_metadata` | `{}`. Clears Info and object Metadata references. Does not guarantee removal of private information elsewhere. |
| `pdf.encrypt` | `password` sets both open and owner password using qpdf AES-256 revision 6. Use as the last operation. |
| `pdf.decrypt` | `password` must match the owner password. Requires a trusted caller authorized to remove protection. |
| `pdf.compress`, `pdf.optimize` | `{}`. Remove unused resources, recompress Flate streams and generate object streams. Size reduction varies. |
| `pdf.linearize` | `{}`. Rewrite for progressive viewing and verify linearization. |
| `pdf.repair` | `{}`. Allow qpdf structural recovery on input. Reject invalid output. |

## Privacy and limits

Only `pdf.decrypt` accepts encrypted input, including files readable with an empty password. Detected signed or certified documents are rejected to avoid invalidation. The normal upload preflight may reject encrypted or damaged files before engine dispatch. Empty-input creation, recovery and decryption require appropriate caller support. These are engine capabilities, with no implied public endpoint.

Cropping, deleting pages, extraction, metadata removal and annotations are unsuitable for secrets. Other objects or revisions may retain data. For permanent removal, supply every affected occurrence to `pdf.redact` in a single call.

```python
from core.pdf.engine import execute

clean = execute(source, 'pdf.redact', {
    'regions': [{'page': 1, 'bbox': [35, 225, 95, 245]}],
})
```

PDFium renders each visible page at 144 dpi with rotation neutralized. The engine rounds masks outward with a three-pixel margin, overwrites RGB samples, then creates a new document from lossless image streams and page geometry alone. It preserves display rotation. pypdf independently checks for extractable text on every output page. PDFium renders the final bytes and checks black pixels inside every mask. Failure aborts the operation. The raster budget is 16 million pixels per page and 64 million per job.

Reconstruction discards vector detail, searchable text, signatures, attachments, interactive features, bookmarks and hidden layers. Visible annotations can become pixels. Raster operations reject unflattened widgets and XFA. Flatten supported forms first to preserve field appearances. Check coverage visually, including repeated text, images and margin content. Neither tool recognizes sensitive data outside requested regions or erases source versions.

## Focused proof

From the platform directory run `.venv/Scripts/python.exe -B -m pytest -p no:cacheprovider -q tests/test_pdf_engine.py`. The suite generates local synthetic inputs using fpdf2 and pikepdf. It exercises page order and geometry, appearance streams, protection, malformed input, metadata, forms and independent extraction and rendering checks.
