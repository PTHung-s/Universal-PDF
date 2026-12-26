# PDF Studio verification

## Workspace redesign verification

Windows, local Next.js production build, Playwright Chromium and the loopback FastAPI service. Fixtures were generated locally with pdf-lib and synthetic images. The comparison starts at commit `6aecdc8`.

| Surface | Before | After |
| --- | --- | --- |
| Home | [Open](workspace-qa/before.png) | [Search and ten shortcuts](workspace-qa/home1366.png) |
| Edit at 1366 × 768 | [Merge](workspace-qa/before-tools.png) | [Merge](workspace-qa/merge-after.png) |
| Edit at 375 × 812 | [Side panel](workspace-qa/before-mobile.png) | [Bottom sheet](workspace-qa/phone-after.png) |

[Viewport matrix](workspace-qa/matrix.png) covers the Vietnamese home and rotate panel at 1920×1080, 1440×900, 1366×768, 1280×720, 1024×768, 768×1024, 430×932, 390×844, 375×812, 320×568 and 844×390. The checked outer elements had no horizontal overflow above two pixels. Reviewed the English local tool panels in dark mode at 320×568. Also inspected the [page grid](workspace-qa/tools1366.png), [dark mode](workspace-qa/dark.png) and [rotated crop](workspace-qa/rotated.png). The mobile run included a synthetic pinch, touch input, orientation change and a reduced viewport for keyboard space.

### Browser exercises across iterations

- Opened 1, 8 and 100 page files, invalid input, image-only pages and a fillable form. Checked drag feedback, three-file drop, thumbnails, navigation, search, fit width/page, highlighting a selection, reading mode, command dialog, Escape, keyboard movement and annotation export. A drawn test signature survived download and reopen. A highlight survived draft recovery after reload.
- Exercised all 30 local operations across generated documents. Merged, rotated, undid and redid, cropped, stamped, numbered, inserted, reordered, deleted and added text and an image. Downloaded a split ZIP and image ZIP. Reopened the 16-page PDF. Verified AcroForm text by reading the downloaded field. Ran batch processing to ZIP availability. Created PDFs from an image and from a grayscale scan with corner correction.
- A [font comparison](workspace-qa/font.png) showed missing glyphs with Noto Sans subsetting even when extraction succeeded. Full embedding produced the lower two lines. Verified the [rendered export](workspace-qa/edited.png) after the change. Full embedding increases file size per text edit.
- Ran region OCR on a synthetic image, previewed bookmarks, rejected and accepted separate server rotation previews and compared two pages across versions. Removed the generated server copies. The service reported AI disabled. Live proposals, citations against a model and answer quality remain unverified.
- Four open and close cycles of a 100-page fixture ended with zero live page workers and roughly 9–10 MiB JavaScript heap after forced collection. This short sample covers neither long sessions nor native GPU allocations.

### Checks and remaining scope

From `client`, set `PYTHON` to the standalone full environment's Python for PDFium. `npm.cmd test` passed 63 tests, including rotated watermark bounds and pixel coverage for inserted English and Vietnamese text. `node_modules/.bin/tsc.cmd --noEmit --incremental false` and `npm.cmd run build` passed. Backend code was unchanged. Backend coverage here is the browser integration run.

Physical cameras, native phone keyboards, assistive technology, other browser engines, exhaustive advanced operation combinations and a full WCAG audit remain open. The watermark preview estimates typography. Check the applied copy before distribution. OCR may lose Vietnamese accents.

## Citation regions

`npm test` passed 61 cases including four rotations at two scales, crop offsets and clipping. TypeScript and the production build passed. `python -m pytest tests/test_pdf_workspace.py tests/test_pdf_assistant.py tests/test_pdf_index_jobs.py -q` passed 50 cases with one AnyIO warning. A subsequent assistant-only run passed 29 cases including duplicate, oversized and non-string evidence lists. Counts overlap. Model traffic was intercepted. See [OCR results](OCR_BENCHMARK.md) for the language issue.

Tested on Windows 11 with Python 3.12, JDK 17, Node 24 and Next.js 16.1.1. Files were generated locally. The browser UI and public infrastructure remain unqualified. Run from the repository root after [setup](PDF_DEPLOYMENT.md). Use a disposable database and test credentials only.

## Camera scans, multi-page comparisons and hybrid OCR

The full OCR and layout run passed 430 tests with seven optional parser skips and one Starlette/AnyIO warning. A subsequent run of `tests/test_pdf_workspace.py` passed 18 cases after extending the highlight test. With model replies intercepted, the API preview preserved the original, approval saved the highlight, reopening returned the reviewed bytes, restoration recovered the original and a stale write returned 409. The real OCR model handled a synthetic scanned body with a native footer. The geometry tests include rotation and crop offsets.

`npm test` passed 60 client cases. TypeScript and the production build passed. Node tests cover perspective correction, filters, invalid corners, page selection and report generation. Camera capture, touch gestures, print output and live model inference still need manual validation. See the [acceptance checklist](ACCEPTANCE.md).

## Saved indexes and archival tools

The OCR and layout environment passed `pip check` and 424 pytest cases with one AnyIO deprecation warning. Seven cases skipped because optional parsers were disabled. Separate runs of `tests/test_pdf_docling.py` and `tests/test_pdf_odl.py` with the respective flags passed seven cases each, including those skips. Counts overlap. The client passed 53 Node tests, standalone TypeScript checking and the Next.js Webpack build. Browser interaction and live model inference remain unverified.

The suite covers SQLite upgrade and rollback, checkpoint restart, cancellation, quotas, revision invalidation, signature integrity and tampering, archived output validation and rejection of trailing edits. Discovery with OCR and layout returned 103 worker tools plus three history models covering the 59 requested names. Name coverage alone does not establish feature parity.

## Earlier standalone baseline

| Check | Observed result |
| --- | --- |
| `python -m pytest -q tests -rs` with core requirements and PDFBox | 384 passed, seven optional tests skipped |
| Same command with both optional requirements, `PDF_OCR_MODEL_DIR` and `PDF_INTEL_LAYOUT=1` | 394 passed, no skips. Both runs emitted one AnyIO deprecation warning. The full environment passed `python -m pip check`. |
| `npm.cmd test` from the client | 53 passed, including geometry, printable comparison, attachment removal, page automation, color conversion, OOXML import and XFDF |
| `npm.cmd run build` | Webpack and TypeScript passed. The locale route is dynamic. |
| `python scripts/pdf-licenses.py` | 167 entries and 85 distinct notices verified. Redistribution review remains open. |
| Tool discovery | The full environment described 100 worker operations and exposed three history models in source. All 59 names in the brief are covered across these sets. Availability depends on installed runtimes, document state and route. Assistant permissions remain narrower. |

The regional assistant test intercepts the model call and inspects the actual selected blocks after worker extraction. It does not assess inference quality. The OCR batch test uses real local weights and compares rendered pixels after the searchable layer is applied. The Next.js build and server startup logs do not establish browser behavior. The browser tester could not start because its model was unavailable.

## VNoteMate integration baseline through `50979b4`

These results describe the original integration. Its RAG upload tests, dashboard and other host pages are outside the standalone distribution. See the [standalone checks](../../README.md) for this repository.

| Check | Outcome | Coverage |
| --- | --- | --- |
| Python PDF suites and existing RAG PDF upload tests | 396 passed, 6 skipped, 3 warnings | Markup threads, form exchange, calibrated measurement, page reuse, long-page retrieval, API with test identity and SQLite, subprocess processing, migration, owner boundaries, stale and idempotent revisions, restore, temporary creation, repair, owner-only decryption, formats, PDFBox, reading contracts, structural audits, form authoring, image placements, bookmark and label editing, owner-only recents, stored visual comparisons, history branching, model highlight geometry and concurrent revision rejection. Default configuration skips the six optional model/layout tests. |
| Optional intelligence suite | 15 passed, 1 pytest configuration warning | Separate environment with pinned layout libraries, verified PaddleOCR detector, recognizer and dictionary. Includes all six skipped tests and nine repeated tests. Full-page OCR context, synthetic region, invisible text and pixel preservation checks. No language accuracy claim. |
| Node tests | 33 passed | Command selection, poster tiles, blank review, offline HTML, EPUB and DOCX extraction, bookmark splits, navigation history, worker functions, real PDFium WASM, Vietnamese text, raster pixels, forms, ranges, ZIP, batch failure isolation, metadata, history branching, memory limits and signature hints. Node reported ES module detection warnings. |
| Webpack production export | Passed with one existing OpenUI warning | TypeScript and 70 static pages including `/vi/pdf` and `/en/pdf`. OpenUI references missing optional `ai` in existing visual components. Static path fix processed 187 payloads. The exported 4,646,932-byte PDFium file matched the installed SHA-256 `5e4cd023c3dad4a895b3571ca573d3fc51bac6de48360d95283134385b954eaa`. |
| Targeted ESLint | Passed | Workspace, locale entry and WASM route. |
| Dependency evidence | Reproduced | 165 scoped entries, 84 distinct notices. [Review remains open](LICENSE_AUDIT.md). |
| Synthetic worker benchmark | 57 timed operations passed | [Measured conditions and medians](PDF_BENCHMARKS.md). |

Discovery returned 95 worker operations with PDFBox installed and 98 in the optional environment. Three operations belong to preparation routes. Three additional history actions depend on the available undo and redo stacks. The catalog suppresses writes on signed markers. These counts describe registered operations, not full product coverage or the number of assistant actions.

## Reproduce

```powershell
$env:PYTHONPATH = 'src'
$python = '.\.venv\Scripts\python.exe'
$tests = (Get-ChildItem tests/test_*.py).FullName
& $python -m pytest -q $tests --tb=short -rs --disable-warnings
& $python scripts/pdf-licenses.py
& $python scripts/pdf-benchmark.py --repeats 3
```

For the isolated optional suite, use Python 3.12 and an empty model directory. Provision only approved public assets. The adapter never downloads at inference time.

```powershell
& $python -m venv .venv/intel-test
$intel = '.\.venv\intel-test\Scripts\python.exe'
& $intel -m pip install -r requirements.txt -r requirements-pdf-intel.txt -r requirements-pdf-intel-ocr.txt
$env:PDF_INTEL_LAYOUT = '1'
$env:PDF_OCR_MODEL_DIR = 'D:\pdf-models'
& $intel scripts/pdf-ocr-install.py $env:PDF_OCR_MODEL_DIR
& $intel -m pytest -q tests/test_pdf_intelligence.py -rs --tb=short
```

```powershell
Set-Location client
node --test src/features/pdf/*.test.mjs src/features/pdf/*/*.test.mjs
npm.cmd run build
```

## Release checks still open

The browser agent could not start because its model provider returned 403. No interactive browser result was obtained. Test both locales, keyboard and touch controls, selection, search, internal outline navigation, annotation editing, form persistence, rotate, undo, redo, encrypted draft reload and download/reopen on desktop and mobile. Check the network for unexpected transfers during local work. Test authenticated sync with two real staging accounts, preview acceptance and rejection, and live loopback inference. The assistant tests use controlled model responses. Test large graphics-heavy and degraded scanned files, worker containment on Linux, PostgreSQL, peak memory, concurrent load and existing app user journeys before release.
