# PDF Studio progress

The workspace supports local tool search in Vietnamese and English, multi-file drop, thumbnail selection, touch and keyboard page ordering, cropping by corners and point placement. A phone sheet keeps the document in view. EmbedPDF uses the workspace theme and automatic zoom. Annotation file exchange lives in a disclosure. Local forms stay mounted while switching tools within a revision. Applying a new version reloads the viewer and resets local forms. The workspace preserves explicit upload and preview approval for server edits.

The [browser verification report](PDF_TEST_REPORT.md) includes desktop and mobile screenshots. OCR can use a server-rendered region and page transforms. Review Vietnamese diacritics against the original scan. See [OCR measurements](OCR_BENCHMARK.md). Live AI inference and physical phone verification remain open.

See the [acceptance checklist](ACCEPTANCE.md) for remaining work. Camera or album input supports four-corner correction, grayscale and contrast. Scans stay in browser memory until saved or shared. Each JPEG, PNG or WebP input is limited to 24 MiB and 32 MP. Working images use a maximum edge of 2400 pixels. A scan holds up to 30 JPEG pages totaling 64 MiB. Camera selection depends on the device. Revision comparisons accept up to 12 pages such as `1-3, 5`, with a printable report and a 16 MiB encoded preview cap.

The standalone API supports [saved page indexes](INDEX_JOBS.md), [checked archival conversion](ARCHIVAL.md), [signature integrity](SIGNATURES.md) and [substring replacement](PDFBOX.md). The [Docling](DOCLING.md) and [OpenDataLoader](ODL.md) experiments are disabled in normal installations.

Universal-PDF is an independent snapshot of the PDF module through `50979b4` with a personal local server. Host integration and its original verification are recorded separately. No production deployment or production database migration was performed. The [implementation plan](PDF_IMPLEMENTATION_PLAN.md) describes the intended phases. The [matrix](PDF_CAPABILITY_MATRIX.md) inventories source coverage and differences from the three reference projects.

| Status | Current evidence and remaining limits |
| --- | --- |
| Implemented and verified | Local transformation, conversion and batch functions tested with Node. Python engine, reading, formats, PDFBox, private revisions, transient preparation, version conflicts and API authorization tested on synthetic data. Local OCR and layout tests passed separately with pinned assets. Static exports verified in both locales. See [tests](PDF_TEST_REPORT.md) and [benchmark](PDF_BENCHMARKS.md). |
| Implemented but unverified | Interactive browser session, safe outline picker, touch navigation, encrypted draft recovery, visual comparison and live loopback model responses. PostgreSQL migration and multi-instance expiry behavior need staging checks. |
| Partially implemented | AI suggestions use a restricted operation set with preview. Snapshots unify document bytes but the activity logs differ. Office and e-book exports have fidelity limits. OCR works per page or region with limited language validation. Resource limits do not isolate the host. |
| Blocked | Browser tester model unavailable (403). Commercial distribution pending [license review](LICENSE_AUDIT.md). Live assistant verification needs an operator-approved running model. OpenDataLoader and Docling adapters await dependency review. |
| Not started | Full Office import, certificate trust validation, distributed durable job queue, real-time coediting, complete PDF/A remediation and full competitor parity. See the [matrix](PDF_CAPABILITY_MATRIX.md) for additional gaps. |

Use [deployment](PDF_DEPLOYMENT.md) for isolated development and [security](PDF_SECURITY.md) before running native tools on untrusted documents. Do not treat a passing build as approval to publish a production bundle.

## Standalone additions

| Area | Evidence and limits |
| --- | --- |
| File import and color filters | [Conversion tests](../../client/src/features/pdf/convert/convert.test.mjs) exercise RTF, PPTX and XLSX reflow, inversion and RGB replacement. Slide notes and hidden slides are skipped. XLSX reads stored cell values including hidden columns, skips hidden sheets and rows, and does not evaluate formulas. Filters affect raster exports. |
| Page automation | [Automatic links and naming](../../client/src/features/pdf/local/automatic.test.mjs) use selectable text. [Page labels and initial view](../../client/src/features/pdf/local/catalog.test.mjs) write catalog settings whose display depends on reader support. |
| Exchange | [Local attachments](../local-attachments.md) handles catalog entries. [XFDF](REVIEW.md) covers selected annotations. Validate interoperability with third-party viewers separately. |
| AI and version history | [Region tests](../../tests/test_pdf_workspace.py) check that partially enclosed blocks, unrelated cached text and unrestricted edit schemas stay out of the model input. Geometry tests cover four rotations. [Report tests](../../client/src/features/pdf/server/comparison.test.mjs) cover one-page printable HTML output and escaped filenames. |
| OCR | [Batch OCR](INTELLIGENCE.md) processes up to eight selected pages, skipping those with existing text. A scanned image on a page with a native footer still requires separate region recognition. |

## Additional workflows

- Implemented and verified in focused tests — [review](REVIEW.md), [measurements](MEASURE.md), [form exchange](FORM_EXCHANGE.md), EPUB text import, offline image HTML, poster tiles and manual removal of structurally empty pages.
- Partially implemented — selected-page lexical retrieval and revision-scoped reuse. See [context limits](PDF_AGENT_TOOLS.md). Task-wide quality routing and durable indexing remain open.
- Implemented but unverified in a live browser — command palette, keyboard focus and new file pickers. Unit tests exercise command selection and page/bookmark matching.

## Evidence by brief section

| Sections | Evidence | Remaining work |
| --- | --- | --- |
| 1–2 Objectives and integration | [Architecture](PDF_ARCHITECTURE.md), [production build](PDF_TEST_REPORT.md) | Verify the two locale routes with the surrounding app in a browser. The original host dashboard is outside this repository. |
| 3–4 Technology and licensing | [Engine](ENGINE.md), [PDFBox](PDFBOX.md), [OCR](INTELLIGENCE.md), [audit](LICENSE_AUDIT.md) | Review redistribution terms and excluded models before release. |
| 5 Architecture | [Storage](STORAGE.md), [API](PDF_API.md) | Durable queue, strong sandbox and cross-instance coordination. |
| 6–7 Viewer and editor | [Matrix](PDF_CAPABILITY_MATRIX.md), [form editing](FORM_EDIT.md), [image placements](OBJECT_EDIT.md), [structure](STRUCTURE_EDIT.md), [exports](FORMATS.md) | Check actual interactions and conversion fidelity. DOCX input preserves body text only. Removal of image placements leaves resources intact. |
| 8–9 Agent and document model | [Tool matrix](PDF_CAPABILITY_MATRIX.md#tool-coverage-against-8), [contracts](CONTRACTS.md), [reading](READING.md) | The 59 requested names span worker operations, preparation, optional OCR and document history. The assistant has a narrower allowlist. Layout and image placement IDs differ. |
| 10–12 Collaboration, context and routing | [Assistant](ASSISTANT.md), [review protocol](PDF_AGENT_TOOLS.md), [API tests](../../tests/test_pdf_workspace.py) | Verify live inference and token use. Synthetic mixed scan routing passed. Rebuild older indexes for [hybrid OCR](INTELLIGENCE.md). |
| 13–15 Performance, scaling and security | [Measurements](PDF_BENCHMARKS.md), [controls](PDF_SECURITY.md), [inspection](INSPECTION.md) | Measure actual viewer latency and load. Structural audits cannot certify safety. |
| 16–17 UX and state | [History commands](PDF_API.md#saved-history-commands), [viewer](../../client/src/features/pdf/viewer.tsx) | Verify draft recovery, mobile navigation, before/after review and saved history controls in browser. |
| 18–21 Validation and delivery | [Results](PDF_TEST_REPORT.md), [plan](PDF_IMPLEMENTATION_PLAN.md), [deployment](PDF_DEPLOYMENT.md), [competitor coverage](COMPETITORS.md) | Open checks above prevent production sign-off and a claim of feature parity. |
