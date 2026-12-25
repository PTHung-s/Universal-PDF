# Read-only PDF exports and inspection

The isolated worker accepts a one-based `page` or inclusive `start_page` and `end_page`. An omitted endpoint defaults to the document boundary. The default is all pages. Select up to 64 pages per request. Additional properties are rejected. Existing PDF input limits and encrypted-document checks apply.

| Operation | Result and limits |
| --- | --- |
| `pdf.export` | Choose `format` from `docx`, `pptx`, `rtf`, `html` and `epub`. The dedicated operations use the same encoders. |
| `pdf.to_rtf` | Native text, page breaks, escaped RTF control characters and signed UTF-16 Unicode escapes. |
| `pdf.to_docx` | Editable WordprocessingML text, with a page break before each subsequent source page. Word may reflow long lines and pages. |
| `pdf.to_epub` | Reflowable EPUB 3 with a navigation document and one XHTML section per page. The language is unspecified (`und`). |
| `pdf.to_html` | UTF-8 static HTML with escaped text per page, a restrictive content security policy and no linked resources. Serve as an attachment. |
| `pdf.to_pptx` | One PNG per slide, rendered at up to 2 pixels per point and 1600 pixels on the long edge. The first page sets slide proportions within Office limits. Other images are centered to fit. |
| `pdf.get_page_labels` | `pages` contains `{page, label}` pairs. Missing or empty labels fall back to the one-based page number. Labels over 1024 characters are rejected. |
| `pdf.detect_blank_pages` | `blank_pages` lists all-white raster candidates. `pages_checked` gives the sample count. Rendering includes annotations at up to 1 pixel per point and 1024 pixels on the long edge. Review manually before deletion. Fine marks and hidden or interactive content may be missed. |

Downloads return `filename`, `mime`, and standard `base64`. All results include the source `sha256`. Binary output is capped at 10 MiB before Base64 encoding. The total worker JSON response limit also applies to batches. Split requests by page range when needed. Processing uses memory only.

Text exports use PDFium native text order with up to 100,000 characters per page. They omit images, formatting, and OCR. Scans without a text layer can export empty pages. Invisible text may be included. None of these operations verifies redaction. Slides are static and may omit dynamic form appearances. Conversion creates a separate download and leaves the source revision unchanged.

Focused proof uses `python -m pytest tests/test_pdf_formats.py` with `src` on `PYTHONPATH`. Tests independently open ZIP members, parse XML, resolve package relationships, decode slide images and exercise synthetic text, graphics, blank pages and page labels. Office desktop compatibility and EPUBCheck conformance require separate validation.
