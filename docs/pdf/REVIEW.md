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
