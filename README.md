# Universal PDF

A Vietnamese and English PDF workspace for personal use. Open a PDF in your browser, edit a copy and download the result. Start the optional local API for saved revisions, server tools and reviewable AI suggestions.

| Workflow | Examples |
| --- | --- |
| Read | Search, thumbnails, bookmarks, keyboard commands with Ctrl/Cmd+K |
| Organize | Rotate, reorder, merge, split by bookmark, impose booklets, tile posters |
| Convert | Import images, DOCX body text and EPUB chapters. Export page images or offline HTML |
| Review | Annotate, reply, set review status, mark calibrated measurements, exchange flat form values |
| Protect | Preview changes, inspect hidden content, redact by raster reconstruction, restore saved versions |
| Local tools | [PDF/A validation and conversion](docs/pdf/ARCHIVAL.md), [signature integrity](docs/pdf/SIGNATURES.md), [substring replacement](docs/pdf/PDFBOX.md), [saved page indexes](docs/pdf/INDEX_JOBS.md) |
| Ask | Choose pages, reuse extracted text and review suggested edits with an optional local model |

See the [capability matrix](docs/pdf/PDF_CAPABILITY_MATRIX.md) for limits. The [architecture](docs/pdf/PDF_ARCHITECTURE.md) describes which operations use a server. Originals and old revisions can retain sensitive information after edits. Signature markers do not verify a signer's identity.

## Run the browser workspace

Use Node.js 24 and npm. From a clone of this repository, run the following in PowerShell.

```powershell
Set-Location client
npm.cmd ci
npm.cmd run dev
```

Open [Vietnamese](http://127.0.0.1:3000/vi/pdf) or [English](http://127.0.0.1:3000/en/pdf). For a compiled build, stop the development server, run `npm.cmd run build` and then `npm.cmd start` in the same folder.

## Enable personal server tools

Use Python 3.12. Open a second PowerShell window at the repository root. The following generates a fresh token locally. Keep it private. Anyone with the token and service access can modify or delete all documents in this installation.

```powershell
py -3.12 -m venv .venv
$python = '.\.venv\Scripts\python.exe'
& $python -m pip install -r requirements.txt
$env:UNIVERSAL_PDF_TOKEN = & $python -c "import secrets; print(secrets.token_urlsafe(32))"
$env:UNIVERSAL_PDF_TOKEN
& $python src/main.py
```

Paste the token from the second terminal into **Server access token** or **Mã truy cập máy chủ** without adding a `Bearer` prefix. Reloading clears the token from memory. The API listens on `127.0.0.1:8000`. Running the token generation step again changes the credential for the next launch. It does not create a separate account. Keep the API and web server on loopback. The local server is for one trusted user. Do not expose it as a multi-user service.

The `data/` directory contains `workspace.sqlite3` and PDF snapshots. Set `PDF_STORAGE_DIR` to an absolute private path before startup to choose another location. Back up the data directory as a unit with both services stopped. Use a separate directory for test installations. [Storage and retention](docs/pdf/STORAGE.md) describes expiry and cleanup.

Java, OCR and a local language model are optional. With a JDK 17 installation, run `& $python pdfbox/install.py` before starting the API for supported content edits. See [additional setup](docs/pdf/PDF_DEPLOYMENT.md), [security](docs/pdf/PDF_SECURITY.md) and [API reference](docs/pdf/PDF_API.md).

## Verification

Run the commands on Windows after both installations. The browser test suite uses the Python environment for independent PDF rendering checks.

```powershell
# From the repository root, after installation
$python = '.\.venv\Scripts\python.exe'
& $python -m pytest -q tests -rs
& $python scripts/pdf-benchmark.py --repeats 3
Set-Location client
npm.cmd test
npm.cmd run build
```

On Windows 11 the standalone Next.js build and 53 Node tests passed. A clean Python 3.12 environment with PDFBox passed 384 tests and skipped seven optional OCR and layout tests. A separate full run with the local OCR assets and layout libraries enabled passed 394 tests with no skips, including three additional tool contract cases. All 57 [benchmark operations](docs/pdf/PDF_BENCHMARKS.md) passed, including a synthetic 501-page document. These checks do not measure interactive browser performance.

The [integration report](docs/pdf/PDF_TEST_REPORT.md) records earlier host tests. Browser interactions, live model inference, production isolation and commercial redistribution still require review. See [progress](docs/pdf/PDF_PROGRESS.md), [dependency audit](docs/pdf/LICENSE_AUDIT.md) and [third-party notices](docs/pdf/THIRD_PARTY_NOTICES.md).
