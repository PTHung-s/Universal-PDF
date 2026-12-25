# Annotation review

The isolated PDF worker exposes one reporting operation and three preview edits. The identifiers match the current PDF's one-based page and zero-based `/Annots` array index. Recheck indices after editing or switching versions. A report skips unsupported entries, so its row number can differ from its annotation index.

| Operation | Example input | Behavior |
| --- | --- | --- |
| `pdf.review_summary` | `{}` or `{"page":1}` | Returns `sha256`, `count`, plain `text`, `mime_type` set to `text/csv` and `data_base64` containing a UTF-8 CSV with BOM. |
| `pdf.reply_annotation` | `{"page":1,"index":0,"contents":"Please confirm the date.","author":"Reviewer"}` | Appends a text note with an internal `/IRT` reference and `/RT /R`. Replies can receive further replies. |
| `pdf.set_review_status` | `{"page":1,"index":0,"status":"completed","author":"Reviewer"}` | Appends a hidden text note with `/StateModel (Review)` and a standard `/State`. Earlier decisions remain in the file. |
| `pdf.lock_annotation` | `{"page":1,"index":0}` | Adds Locked and LockedContents flags while preserving existing flags. There is no unlock option. |

Available status values are `accepted`, `rejected`, `cancelled`, `completed` and `none`. The last records a reset and preserves earlier history. Optional authors are unverified display names of up to 128 characters. Reply text accepts up to 4,096 characters. No rich text, external destinations or actions are added.

Reports follow annotation array order and include individual history entries. `parent_index` identifies a same-page parent, with `?` for unresolved references. The `protected` column reflects the item's own flags. Writes additionally check the ancestor chain. Reports flatten control characters to spaces, omit links, widgets, attachments and scripts, and prefix formula-like CSV cells with an apostrophe. Treat all supplied text as untrusted. Empty reports contain a CSV header.

Supported markup includes notes, highlights, underlines, strikeouts, squiggles, rectangles, circles, lines, ink, free text, stamps, polygons, polylines and carets. Writes require an indirect annotation on the selected page. Unsupported groups, status targets, ambiguous or cyclic threads, ReadOnly, Locked and LockedContents prevent edits. Flags rely on viewer cooperation and provide no cryptographic protection. Review edits preserve unrelated document content and cannot sanitize a file.

The worker accepts up to 2,000 annotations per page. Reporting limits include 20,000 scanned entries, 8,192 characters per field and 1 MiB of summary text. Writes check up to 64 thread nodes. Encrypted input is rejected. Signed documents can be summarized only. Each edit uses the existing engine source guards, validates output size and reopens the PDF for syntax and page-count checks.

## Viewer annotation exchange

In the viewer footer choose **Annotations → XFDF** (Vietnamese **Chú thích → XFDF**) and select **Export** or **Import**. JSON remains the default SDK format for broader annotation support, including stamps and ink. Both formats use the active document's SDK permissions. Export requires copying and import requires annotation editing. Import adds annotations to the active PDF. Save a PDF copy to keep them. Match the document and page layout yourself before importing. The viewer checks page numbers and duplicate IDs, without comparing file identities.

The local XFDF subset accepts an Adobe XFDF `xfdf` root with a single `annots` section. It supports text notes, same-page replies within the batch, note states, squares, circles, highlights, underlines, squiggles and strikeouts. It carries plain text, author, subject, flags, RGB colors and opacity. Shapes use solid outlines, and text markup requires axis-aligned quads in top-left, top-right, bottom-left, bottom-right order. Dates, custom appearances and advanced styles are omitted. Page indices start at zero. Coordinates use PDF user space, with conversion for crop offsets and page rotation.

XFDF export reports the number of skipped unsupported annotations and fails for an empty result or unresolved replies. Import validates the batch before calling the SDK. It rejects mixed form data, file references, unsupported elements, DTDs, rich content, missing or cyclic reply parents, and collisions with existing IDs. Both formats limit transfers to 16 MiB and 10,000 annotations. This workflow does not support binary FDF. For field values use [form exchange](FORM_EXCHANGE.md).
