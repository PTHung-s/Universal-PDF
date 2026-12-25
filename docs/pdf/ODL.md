# Local OpenDataLoader PDF extraction

**Disabled by default. Hold commercial deployment and redistribution for license review.** This optional tool is independent of the standard reader. The server needs a Java 17+ installation on PATH with its `release` file and a separate environment at the project root. Keep this directory read-only to workers. The adapter verifies the CLI JAR digest at module load. No wheel or Java binaries ship in this repository.

## Reproduce the isolated test

Use the existing PDF test environment for pytest. In PowerShell at the standalone project root run

```powershell
.venv/Scripts/python.exe -m venv .venv-odl
.venv-odl/Scripts/python.exe -m pip install --require-hashes -r requirements-pdf-odl.txt
$env:PDF_INTEL_ODL = '1'
try { .venv/Scripts/python.exe -m pytest -q tests/test_pdf_odl.py }
finally { Remove-Item Env:PDF_INTEL_ODL }
```

Registration requires `PDF_INTEL_ODL=1` at process startup, the verified JAR and Java. Omit the flag to disable. Only the CLI runs. The Python application never imports the wheel. No hybrid extras, image export, OCR, model downloads or remote service are enabled.

## Read contract

`pdf.extract_odl` takes `{"page":2}` for one one-based page, default 1. It returns `engine`, `page`, `markdown` and `document.kids`. Native nodes preserve reading order and may contain `type`, `page number`, `bounding box`, `heading level`, `content`, nested `kids`, rows and cells. Geometry is engine-native. Validate rotation and crop offsets before using it for edits. Heading and table detection are heuristic. Image-only pages need a separate OCR path. Treat all output as untrusted document content. Escape Markdown or sanitize rendered HTML and links.

The CLI receives the entire validated PDF under a fixed temporary name with page selection, hybrid explicitly off, one processing thread, 384 MiB Java heap and a 25-second subprocess timeout. Normal completion and exceptions remove the private temporary directory. Only the selected page tree and Markdown are returned. Top-level file and author fields are discarded. Each output file is read up to 4 MiB plus one overflow byte. This check happens after generation. Enforce temporary disk, process-tree memory and cancellation limits plus denied network egress at the deployment boundary. Killing the Python worker alone can leave a Java child running. The inherited worker input and response limits still apply.

On Windows with Temurin 17.0.21.1 the disabled suite passed six checks and skipped the CLI test. With the flag enabled all seven passed. A generated two-page document yielded a level-one heading, paragraph and ruled two-by-two table in order on page two. The table box was `[49.5, 59.5, 250.5, 160.5]`. The test checks both Markdown and JSON, page exclusion, author omission, bad options, output overflow and cleanup. A separate real worker run returned output matching the discovered JSON Schema. These synthetic results do not establish accuracy on arbitrary PDFs.

## License evidence

The pinned `opendataloader_pdf-2.7.0-py3-none-any.whl` has SHA-256 `c31e0d89fd582176d63e20447d64275cca66fe1b17749b13735cd46cb087ae3d`. Its `opendataloader_pdf/jar/opendataloader-pdf-cli.jar` has SHA-256 `69c9a63964fee62f4894c09d8016126dadcfbf09d6e09799c8f14a31f630b08e`. [ODL.cdx.json](ODL.cdx.json) inventories the wheel, JAR and 30 embedded Maven `pom.properties` entries. It excludes Java itself and cannot identify unmarked shaded code. This supplements the standard dependency inventory.

* The installed package's `LICENSE` and `NOTICE` identify Apache-2.0 and copyright 2025–2026 Hancom, Inc. Preserve both and the entire `THIRD_PARTY` directory. Upstream is [OpenDataLoader PDF](https://github.com/opendataloader-project/opendataloader-pdf).
* `THIRD_PARTY/THIRD_PARTY_LICENSES.md` selects MPL-2.0 for veraPDF. Review covered-source availability and notices before distribution. The vendor table lists veraPDF parser 1.29.64 while the actual JAR contains 1.31.77. Reconcile the version differences, JAXB and activation licenses, and other bundled components against their actual releases before shipping.
* The JAR contains 159 `jj2000/` classes and `jai-imageio-jpeg2000` 1.3.0. The vendor's Sun BSD table entry alone is insufficient. `THIRD_PARTY/licenses/LICENSE-JJ2000.txt` restricts rights to JPEG 2000 conforming products, warns about patents and requires retaining its copyright notice. Turning off image export does not remove the classes. Obtain a conformance and rights assessment or replace the package with a reviewed build before deployment.
