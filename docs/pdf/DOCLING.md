# Local Docling Parse extraction

`pdf.extract_docling` is an optional read operation. It accepts one 1-based `page` from the current PDF. The worker passes bytes to Docling Parse in memory and decodes that page lazily. No input paths, URLs, external services, Torch, downloaded weights or model inference are used.

## Enable in an isolated environment

Run from the standalone project root in PowerShell with 64-bit Python 3.12. Package installation needs a package index or a local wheelhouse.

```powershell
py -3.12 -m venv .venv-docling
$python = '.\.venv-docling\Scripts\python.exe'
& $python -m pip install --only-binary=:all: -r requirements.txt -r requirements-pdf-docling.txt
& $python -m pip check
$env:PDF_INTEL_DOCLING = '1'
& $python -m pytest -q tests/test_pdf_docling.py
```

Launch the regular service with this interpreter and environment. The registry checks the flag, both Docling version pins and module availability at startup. Run the worker test on each target platform to catch native loading errors. For the default setup, omit the flag and optional packages.

## Result and limits

```json
{"operation":"pdf.extract_docling","params":{"page":1}}
```

The result contains the PDF SHA-256, engine `docling-parse`, page number, page bounding box, joined native text and ordered `elements`. Each line or image has an ID scoped to this result, source, page, reading order and bounding box in unrotated absolute PDF points. The workspace estimates reading order from whitespace in the rotated view. Bitmap locations have `text` set to null. No bitmap bytes are requested or returned.

The standard worker checks size (32 MiB), page count (1–1,500), encryption and page selection. The adapter rejects returned pages over 5,000 lines, 256 bitmap placements or 50,000 text characters before joining lines. Character, word and vector shape output is disabled. Native decoding can allocate memory before output checks. Retain worker timeouts and apply OS-level memory and network limits for untrusted documents, particularly on Windows.

Scans can yield empty text. Use a separate OCR operation where available. Lines may include hidden text, and clipping is not redaction. Complex columns, tables and equations may have imperfect order or grouping. This adapter provides low-level geometry and text only. It does not infer table structure, figure semantics or mathematical notation.

## License evidence and release limits

Inspected installed CPython 3.12 Windows wheels in the isolated environment. The following evidence comes from the distributions’ `METADATA`, `licenses/LICENSE` and bundled resources.

| Distribution | Evidence |
| --- | --- |
| [docling-parse 7.29.1](https://pypi.org/project/docling-parse/7.29.1/) | MIT expression and MIT text. Copyright line contains literal `[year] [fullname]`. Confirm attribution before packaging. |
| [docling-core 2.110.0](https://pypi.org/project/docling-core/2.110.0/) | MIT expression and text, copyright 2024 International Business Machines. |
| [doclang 0.11.0](https://pypi.org/project/doclang/0.11.0/) | Transitive dependency in the tested environment, Apache-2.0 expression and license text. |

**Hold redistribution pending review.** The parser wheel includes Adobe CMaps with separate redistribution conditions in `docling_parse/pdf_resources/cmap-resources/LICENSE.md`. Preserve the Adobe notice, conditions and disclaimer. Bundled font metrics include `Arial.afm` with a Monotype and Type Solutions all-rights-reserved notice. Verify permission for those data files, other resources, linked native libraries and the Windows GCC runtime DLLs before bundling. Review the resolved dependency set for each platform. The two direct pins do not lock all transitive versions or confer redistribution clearance.
