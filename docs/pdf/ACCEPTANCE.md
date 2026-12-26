# Universal PDF acceptance matrix

**Partially implemented.** This maps the original `ideas.txt` to the standalone application. The [test report](PDF_TEST_REPORT.md) and [benchmarks](PDF_BENCHMARKS.md) supply historical run evidence. This review did not rerun the suites. Verification applies only to the named fixtures and environments. Host results through `50979b4` do not qualify the standalone application or a current host release.

| Key | Status | Meaning in this matrix |
|---|---|---|
| V | Implemented and verified | Recorded execution or direct inspection of a required document |
| U | Implemented but unverified | Source exists, execution evidence missing for this condition |
| P | Partially implemented | Evidence covers a narrower case |
| B | Blocked | Named prerequisite missing |
| N | Not started | No dedicated implementation or measurement found for this item |

Source names resolve under [client features](../../client/src/features/pdf/) or [Python engines](../../src/core/pdf/). Test names such as `engine` denote [tests](../../tests/)/`test_pdf_engine.py`. The benchmark is [pdf-benchmark.py](../../scripts/pdf-benchmark.py).

## §§1–17 Product and implementation

| Section | Status | Evidence and limit |
|---|---|---|
| 1 Objectives | P | [Workspace](../../client/src/features/pdf/workspace.tsx) and [API](../../src/api/pdf_workspace.py) support local use. Commercial operation at scale remains open. |
| 2 Host integration | P | [Architecture](PDF_ARCHITECTURE.md) records the extraction. Standalone auth and storage replace host services. |
| 3 Engines | P | `viewer.tsx` uses EmbedPDF/PDFium. `box.py` and `engine.py` cover PDFBox and qpdf via pikepdf. `intel_ocr.py` uses local Paddle models. [ODL](ODL.md) and [Docling](DOCLING.md) are opt-in experiments. See [client pins](../../client/package.json) for pdf-lib. No latest-version guarantee. |
| 4 Licensing | P | [SBOM](SBOM.cdx.json), [ODL inventory](ODL.cdx.json), [audit](LICENSE_AUDIT.md) and [notices](THIRD_PARTY_NOTICES.md) exist. Redistribution clearance remains blocked. |
| 5 Architecture | P | `runner.py`, `worker.py`, `registry.py`, `store.py` and `index_jobs.py` separate processing and storage. Browser and server command histories still differ. |
| 6 Viewer | U | `viewer.tsx`, `viewer-navigation.ts` and `viewer-commands.ts` expose navigation, viewing and search. Verify actual selection, Vietnamese, links and gestures in browsers. |
| 7.1–7.3 Annotation, content and pages | P | `review.py`, `object_edit.py`, `box.py` and `local/engine.ts` cover markup, constrained edits and page operations. [Replacement limits](PDFBOX.md) apply. |
| 7.4–7.6 Forms, protection and conversion | P | `form_edit.py`, `signatures.py`, `engine_raster.py` and `formats.py` cover selected workflows. Integrity checks exclude certificate trust. Raster removal loses structure. Office fidelity varies. |
| 8.1–8.4 Agent tools | P | [Operation map](PDF_CAPABILITY_MATRIX.md) covers reading, edits, checks and history. `registry.py`, `history_tools.py` and `contracts` tests cover discovery and validation. Model permissions are narrower. |
| 9 Document model | P | `read_geometry.py`, `read_layout.py`, `reading` and `server/region.test.mjs` cover boxes and transforms. Semantic extraction is heuristic. Browser round trips remain open. |
| 10 Collaboration | P | `server/Chat.tsx`, `assistant.py` and `workspace` tests cover citation and proposal boundaries, version conflicts and review. Live inference and UI review remain open. |
| 11 Token use | P | `retrieval.py` and `index_jobs.py` bound evidence and cache pages. No measured model token savings. |
| 12 Routing | P | `intelligence.py` and `ocr_pages` cover selective processing. No benchmark-calibrated automatic fallback across all engines. |
| 13 Performance | P | `local/local.worker.ts`, `batch/batch.worker.ts` and worker timings exist. Browser targets remain unmeasured. |
| 14 Scale | P | `index_jobs` tests cover checkpoints, cancellation and quotas. Local SQLite and one API process lack distributed load evidence. |
| 15 Security | P | [Security boundaries](PDF_SECURITY.md) and §18 below cover scoped checks. Host isolation and network confinement require deployment controls. |
| 16 UX | U | `workspace.css`, `viewer-vi.ts`, `server/Chat.tsx` and locale routing exist. Verify keyboard, accessibility, touch and bilingual layouts. |
| 17 State | P | `draft.ts`, `history.ts`, `store.py` and `index_jobs` tests cover snapshots and revision invalidation. Server history begins at explicit sync. |

### Competitor evidence

The [inventory](COMPETITORS.md) links upstream source and licensing at pinned commits. These are comparison inputs only. No competitor runtime was tested.

| Snapshot | Local comparison and open check |
|---|---|
| Local PDF Toolkit `3242d19` | `batch/process.test.mjs` and `ocr_pages` cover file operations and selected scans. Check real scan quality and batch recovery. |
| Stirling-PDF `8e6dbb2` | `engine` and `formats` cover structural edits and conversion. Check workflow breadth and excluded proprietary components. |
| PdfCraft `545df89` | `measure`, `review` and `form_exchange` cover technical markup. Desktop automation and certificate trust remain outside the tested scope. |

## §18 Testing and validation

Each status applies to the adjacent item. Generated PDFs exercise real readers. A Node unit test does not establish browser behavior.

| Compatibility item | Evidence and scope |
|---|---|
| Small V · Large P · 500+ pages V | Benchmark checks 3 and 501 sparse pages. Large byte sizes and dense graphics remain open. |
| Vietnamese V · Mixed language V | Benchmark checks English and Vietnamese native text on generated pages. |
| Academic papers N · Complex tables P · Math formulas P | `reading` and `intelligence` cover simple tables and a formula candidate. No representative academic corpus or math transcription score. |
| Scanned V · Mixed scanned/digital V | `intelligence` and `ocr_pages` use synthetic images, selected pages and optional local models. |
| Rotated V · Cropped V · Landscape V | `reading` transforms, `object_edit` placements and `measure` with a 320 × 240 page. |
| Password protected V · Digitally signed V · Forms V | `engine`, `signatures`, `form_edit` and `form_exchange` exercise credentials, tampering and supported fields. |
| Embedded fonts V · Missing fonts V · Corrupted PDFs V | Benchmark uses embedded TrueType, `reading` checks missing references, `workspace` rejects truncation and checks limited repair. |

| Functional item | Evidence and scope |
|---|---|
| Viewer rendering U · Selection accuracy P | Worker renders and `server/region.test.mjs` geometry checks leave visual selection open. |
| Annotation persistence P · Editing accuracy P | `review`, `box` and `object_edit` inspect output bytes. Browser save/reopen still needed. |
| Page manipulation V · Export validity V | `engine` and benchmark verify transformed fixtures, including strict pypdf reopen. |
| Undo and redo V · Version restoration V | `history.test.mjs` and `workspace` cover history branching, preview and restore. |
| OCR correctness P | `intelligence` and `ocr_pages` verify selected synthetic results and pixel preservation. No language accuracy benchmark. |
| AI tool calling P · AI edit previews P | `contracts`, `assistant` and `workspace` validate schemas and proposals with intercepted model calls. |
| Concurrent edits V · Cache invalidation V | `store` concurrent writers, `workspace` stale inference and `index_jobs` revision changes. |

| Security item | Evidence and scope |
|---|---|
| Cross-user authorization V · Expired access V | `workspace` uses injected identities. `store` checks expiry and cleanup. Standalone has one owner. |
| Invalid tool inputs V · Resource limits V | `contracts`, `engine` and `workspace` exercise validation, raster budget and upload size. |
| Redaction verification V | `engine` checks extracted text, attachments, metadata, PDFium pixels and rejection of unscrubbed output. Previous versions remain sensitive. |
| Prompt injection resistance P | `assistant` checks untrusted context and restricted outputs. No adversarial live-model evaluation. |
| Interrupted uploads P · Worker timeout V | `workspace` rejects truncated bytes and checks HTTP 504. `store` simulates write failure. Mid-stream disconnect remains open. |

| Performance item | Evidence and scope |
|---|---|
| Initial load N · First visible page N · Scroll responsiveness N | Browser E2E **B** in the recorded report due to unavailable browser tester. Worker render time excludes browser paint. |
| Memory P · CPU P · OCR speed P | [Three isolated worker runs](OCR_BENCHMARK.md) measured one scan. Concurrent and browser measurements remain open. |
| Extraction speed V · Export speed P | Benchmark measures last-page reads and rotated PDF generation. Persistence and download excluded. |
| Concurrent user throughput N · LLM token consumption N | Single sequential owner, no model invocation. |

## §19 Phase gates

| Phase | Status | Evidence and remaining gate |
|---|---|---|
| 0 Audit | P | Architecture, SDK inventory and baseline exist. Resolve license and integration risks. |
| 1 Viewer | U | Verify rendering, navigation, search, selection and latency in browsers. |
| 2 Editing | P | Page, annotation, history and export checks exist. Verify autosave recovery and unified commands. |
| 3 Backend | P | PDFBox, qpdf, revisions and indexing tested locally. Qualify production storage and jobs. |
| 4 Intelligence | P | Optional parser, OCR and cache tests exist. Clear dependencies and validate routing quality. |
| 5 Agent | P | Structured tools, regions and approval checks exist. Exercise live citation, preview and rollback. |
| 6 Advanced | P | Scoped content, forms, redaction, signature checks, conversion and batch tests. Review fidelity and signing gaps. |
| 7 Hardening | P | Deployment notes and local checks exist. Browser, scale, accessibility, security and licensing gates remain open. |

## §20 Deliverables and commands

**V for document presence only.** [Architecture](PDF_ARCHITECTURE.md) · [Implementation plan](PDF_IMPLEMENTATION_PLAN.md) · [Capability matrix](PDF_CAPABILITY_MATRIX.md) · [API](PDF_API.md) · [Agent tools](PDF_AGENT_TOOLS.md) · [Deployment](PDF_DEPLOYMENT.md) · [Security](PDF_SECURITY.md) · [Benchmarks](PDF_BENCHMARKS.md) · [Test report](PDF_TEST_REPORT.md) · [License audit](LICENSE_AUDIT.md) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Progress](PDF_PROGRESS.md).

Use the [PowerShell setup](../../README.md) for `$python`, a fresh local token and separate terminals. Python commands run at repository root. npm commands run in [client](../../client/).

| Task | Command and boundary |
|---|---|
| Install | `py -3.12 -m venv .venv`, `& $python -m pip install -r requirements.txt`, `npm.cmd ci` |
| Start services and development server | `& $python src/main.py` starts API and indexing. `npm.cmd run dev` starts Next.js. |
| Migrations | [Standalone startup](../../src/db/models/__init__.py) creates missing tables. `& $python -m pytest -q tests/test_pdf_store.py -k migration` checks disposable SQLite. Host-only `alembic upgrade 0023_pdf_indexes` requires the host migration environment. No standalone Alembic configuration. |
| Automated tests | `& $python -m pytest -q tests -rs` and `npm.cmd test` |
| Benchmarks | `& $python scripts/pdf-benchmark.py --repeats 3` |
| Build and local deployment | `npm.cmd run build`, then `npm.cmd start` alongside the loopback API. Public deployment **B** pending §19 phase 7. |

## §21 Definition of done

| Condition | Status | Evidence or outstanding check |
|---|---|---|
| Open and interact with real PDFs | U | `viewer.tsx` needs a browser session. |
| Persist edits after save and reopen | P | `store` verifies revisions. Check downloaded annotations in a new session. |
| Valid exported PDFs | V | §18 independent checks on fixture outputs only. |
| Shared human and AI state | P | Synced revision checks exist. Unsynced edits stay local. |
| AI retrieves real content | P | `workspace` checks extracted region evidence before model invocation. |
| AI performs supported edits | P | Restricted proposals require human approval. Live model **B** pending a configured local endpoint. |
| AI preview and revert | P | The intercepted highlight flow covers approval, reopen, restore and stale write rejection. Verify the full browser workflow. |
| Unsupported operations clearly communicated | P | Catalog filtering and structured errors exist. Check messages in both locales. |
| Responsive large files | U | 501-page worker timings omit interactive latency. |
| User isolation | P | Owner checks tested with separate identities. One local token grants access to all local documents. |
| Existing website operational | B | Current host application and full regression suite are outside this checkout. |
| Relevant licenses audited | P | §4 inventory exists. Optional components and redistribution remain open. |
| Automated tests executed | V | [Recorded runs and skips](PDF_TEST_REPORT.md) distinguish local, optional and host suites. |
| Actual benchmarks documented | V | [Measured medians and conditions](PDF_BENCHMARKS.md) cover the worker only. |
