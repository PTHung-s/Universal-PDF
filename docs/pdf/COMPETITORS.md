# PDF workspace competitor inventory

This comparison uses three local Git snapshots and the workspace brief. Links pin the inspected commits. **Documented** means an upstream guide describes the behavior. **Registered** means a tool definition, editor entry or controller exists. Neither establishes runtime quality, deployment availability or feature parity. No competitor was run and no implementation or assets were imported.

## Implementation priorities

These are proposed acceptance checks against the brief, not a status report on concurrent branch work. Follow the [delivery plan](PDF_IMPLEMENTATION_PLAN.md) for sequencing.

| Priority | Gap to close | Observable check |
|---|---|---|
| P0 | One revision and coordinate convention across viewer, extraction and agent edits (§§7–8, 17) | Select text on a rotated, cropped page. Round-trip the selection through page coordinates and preview it at another zoom. Reject an edit against a stale revision. Undo, save and reopen without duplicate marks. |
| P0 | Export integrity and confidentiality (§§7.2–7.5, 18) | Warn before changing signed bytes, preserve protection unless removal was authorized and keep the original immutable. Independently extract and render the output. Check prior revisions, form values, metadata, attachments and mixed image/text pages for surviving secrets. Block a permanent-redaction claim on incomplete verification. |
| P1 | Selective Vietnamese and English OCR with evidence (§§3, 8, 16) | On a scan with a digital footer, retain the footer once, recognize the image region and return page, box and revision for each citation. Invalidate cached results after edits. Keep processing local unless the user opts in. |
| P1 | Human review of agent operations (§§8, 16–17) | Discover only available tools. Validate both schemas, show a page-level preview and require approval before applying a proposed mutation. Test denial, cross-user access and version restoration. |
| P2 | Longer workflows beyond the initial editor (§§7, 19) | Start with label-aware page organization, form data exchange and repeatable batches with per-file errors. Add imposition, measurement and archival workflows when demand and independent validation justify them. |

The host application’s separate PDF text ingestion and page vision pipeline are relevant to retrieval. A cached reading of an uploaded file cannot by itself establish the current editor revision, region geometry or permission to process a new file.

## Local PDF Toolkit · gary1381/local-pdf-toolkit · 3242d19

**Documented editor and REST behavior** comes from the [feature guide](https://github.com/gary1381/local-pdf-toolkit/blob/3242d196f438e41a8242ca377214aacee3b0fdf4/docs/FEATURES.md). The [MCP server](https://github.com/gary1381/local-pdf-toolkit/blob/3242d196f438e41a8242ca377214aacee3b0fdf4/engine/pdf_engine/server.py) defines the file tools below.

| Group | Capabilities and limits |
|---|---|
| Reader and sessions | Tabs, recents, thumbnails, single, facing, continuous and grid views, zoom, search, selection, copy, shortcuts, print preview, save or download. REST supports one-shot tasks and document IDs with revision restoration, page changes, byte retrieval and session deletion. |
| Editing | Add text separately from replacing a line, rewrapping a paragraph or reconstructing an area. Font reuse depends on glyph support. Replacement can leave vectors intact. Saved drawing layers and placement data allow reopening boxes. Callouts, highlight erasure, inserted images, existing AcroForms and flattening round out review. |
| Pages and media | Merge, split, extract, select or reorder, delete and rotate pages. Render a page, extract embedded images or assemble images into a PDF. |
| Reading and agents | Inspect metadata, outline, text layout and form fields. Find text, add notes or highlights and fill fields. Optional structure processing supplies ordered blocks, headings, tables and boxes. `pdf_export` writes Markdown or JSON with pictures. `pdf_extract` accepts a JSON Schema and optional candidate values. |
| Protection | Password encryption and authorized opening/removal. Drawn, typed or image signatures, certificate creation, PKCS#12 signing with optional visible placement and signature verification. `pdf_redact` accepts terms or rectangles in points from the top left, with optional OCR after reconstruction. Hidden text copies and a verification pass are separate from normal editing. |

**Difference from the brief.** The [release limitations](https://github.com/gary1381/local-pdf-toolkit/blob/3242d196f438e41a8242ca377214aacee3b0fdf4/README.md) identify English/Chinese OCR, optional math recognition and missed picture text on pages that also contain digital text. These matter for Vietnamese scans, formulas and permanent removal. Reopening editable placements and session restoration are useful tests for §§7 and 17. A local path-based MCP call alone does not satisfy multi-user authorization.

## Stirling-PDF · Stirling-Tools/Stirling-PDF · 8e6dbb2

The [editor registry](https://github.com/Stirling-Tools/Stirling-PDF/blob/8e6dbb291d4a9665b7dc9fe690578067b6e54180/frontend/src/editor/core/data/useTranslatedToolRegistry.tsx) identifies UI entries. The [core API controllers](https://github.com/Stirling-Tools/Stirling-PDF/tree/8e6dbb291d4a9665b7dc9fe690578067b6e54180/app/core/src/main/java/stirling/software/SPDF/controller/api) identify server operations. A controller can exist without a dedicated editor button.

| Group | Registered capabilities |
|---|---|
| Read and review | Reader, document information, comparison, annotations, comments, PDF text editor, inserted text and images, stamps, watermark, page numbers, metadata and table-of-contents editing. Remove annotations or images. Inspect JavaScript. |
| Organization | Merge, extract, remove, rearrange, crop, scale, rotate, automatic orientation, blank-page removal and automatic naming. Split by chapters, sections or size, plus automatic splitting. |
| Print and layout | Multi-page sheets, booklet imposition, poster tiling, one large page, PDF overlays, image overlays, printing, attachments and portfolio creation. |
| Capture and cleanup | Mobile scanning, splitting individual scans from an image, scanner effect, contrast, color replacement and inversion, OCR and language management. Extract images, embed fonts, flatten, compress, decompress or repair. |
| [Conversion](https://github.com/Stirling-Tools/Stirling-PDF/tree/8e6dbb291d4a9665b7dc9fe690578067b6e54180/app/core/src/main/java/stirling/software/SPDF/controller/api/converters) | Office conversion, image/PDF conversion, e-books to PDF, PDF to EPUB, Excel or video, and CSV extraction. Archive and accessibility entries also appear in the editor. |
| Forms and [security](https://github.com/Stirling-Tools/Stirling-PDF/tree/8e6dbb291d4a9665b7dc9fe690578067b6e54180/app/core/src/main/java/stirling/software/SPDF/controller/api/security) | Field detection, filling and unlocking forms. Passwords, permissions, sanitization and redaction. Visual, certificate and hardware signing, certificate signature removal, timestamping, signature validation, PDF verification and compliance checks. |
| Automation and editions | Multi-tool and automation entries, pipeline and filter controllers. The [separately licensed application tree](https://github.com/Stirling-Tools/Stirling-PDF/tree/8e6dbb291d4a9665b7dc9fe690578067b6e54180/app/proprietary) also contains document parsing, classification, math auditing, PDF creation and comment agents, tool recommendation, audit, team and usage controllers. Exclude these from any MIT-only baseline. |

**Difference from the brief.** §§7.3 and 7.6 specify ranges, bookmarks and common exports. Size splits, scanner cleanup, print imposition, portfolios, e-books and video expand the scope. Pipelines offer a benchmark for phase 6 batch work. A tool registry does not demonstrate §17 synchronization or the accuracy of converted layouts.

## PdfCraft · pdfcraft-desktop-app/pdfcraft · 545df89

The [desktop guide](https://github.com/pdfcraft-desktop-app/pdfcraft/blob/545df89cfa13fced96ac498c4ddfbe7877ca31e1/README.md) distinguishes future catalogue entries from available commands. The [automation schemas](https://github.com/pdfcraft-desktop-app/pdfcraft/blob/545df89cfa13fced96ac498c4ddfbe7877ca31e1/crates/automation/src/tools.rs) describe a wider surface. The snapshot lacks a root Cargo manifest, so treat schema coverage as declarations only.

| Group | Evidence and capabilities |
|---|---|
| Desktop reading | Documented tiled zoom, isolated page rendering, recovery from damage, complex scripts, RTL, vertical CJK, multi-column selection, search as you type, thumbnails, nested bookmarks, logical page labels, facing pages, Read mode, fullscreen, themes, layers, attachment opening/saving and a command palette. |
| Editing and history | Documented multi-selection, blank/file insertion, move, delete, rotate, undo and encrypted saves respecting owner permissions. Registered combine, split, replace, duplicate, page boxes, bookmark retargeting, initial view, headers, footers, backgrounds, watermarks, line/paragraph edits, image changes, URL-to-link conversion and revision reopening. |
| Review and forms | Threaded comments, phrase-based highlights, replies, status, locking, hiding and summaries. Field discovery, creation, properties, images, tab order, reset, actions and data merge. FDF/XFDF for comments or fields and XML/CSV/text for field export. Script tools are declared separately and would need isolation. |
| Technical review | Calibrated distance, perimeter and area, snapping and CSV export. `doc_compare` describes text changes with one-based pages and rectangles in points from the bottom left, plus separate report and markup tools. Accessibility checks, reports, title/language/tab-order fixes and figure alt text. |
| Output and batch | Blank and image-based creation, searchable OCR and batch OCR, text, page images, embedded images, DOCX, inline-image HTML and RTF. Sheet/booklet printing, space audit, reduction, optimization, flattening, PDF/A verification and best-effort 2b/3b fixes. `action_run` reports steps or errors per file. |
| Privacy and trust | Mark, clear and apply redactions with verification, hidden-information inspection and removal, password protection, visual fill-and-sign, signing identities including Windows and Keychain, trust and signing controls. |
| Agent interface | Documented `pdfcraft-cli run` scripts, embedded Rust calls and opt-in stdio MCP with optional directory confinement. Compact discovery uses `tool_search` and `tool_call`. Separate opt-in desktop control covers widget inspection, input and screenshots. Edits remain in memory until `doc_save`, with incremental same-file saves. |

**Difference from the brief.** Compact discovery supports the token budget. Page labels, measurement, review status, form authoring and accessibility repair go beyond basic annotation and filling. Text comparison covers only part of §8.3 visual verification. Incremental saves retain earlier bytes, so verify a separate rewritten export for permanent removal. Desktop UI control is outside the requested approval workflow.

## License boundaries

| Snapshot | Terms and implementation consequence |
|---|---|
| Local PDF Toolkit | [Apache-2.0](https://github.com/gary1381/local-pdf-toolkit/blob/3242d196f438e41a8242ca377214aacee3b0fdf4/LICENSE). Review [third-party notices](https://github.com/gary1381/local-pdf-toolkit/blob/3242d196f438e41a8242ca377214aacee3b0fdf4/THIRD-PARTY-NOTICES.md) separately. OCRmyPDF is MPL-2.0, outside the brief’s default list. Fonts and model weights need their own decisions. |
| Stirling-PDF | [Root MIT terms with exceptions](https://github.com/Stirling-Tools/Stirling-PDF/blob/8e6dbb291d4a9665b7dc9fe690578067b6e54180/LICENSE) exclude `app/{proprietary,saas}`, `engine`, `frontend/src/editor/{proprietary,desktop,saas,cloud}` and `frontend/src/processor`. Both [engine](https://github.com/Stirling-Tools/Stirling-PDF/blob/8e6dbb291d4a9665b7dc9fe690578067b6e54180/engine/LICENSE) and [proprietary application](https://github.com/Stirling-Tools/Stirling-PDF/blob/8e6dbb291d4a9665b7dc9fe690578067b6e54180/app/proprietary/LICENSE) specify a Stirling PDF User License for production. |
| PdfCraft | [Root license](https://github.com/pdfcraft-desktop-app/pdfcraft/blob/545df89cfa13fced96ac498c4ddfbe7877ca31e1/LICENSE) is MIT. The guide offers [MIT](https://github.com/pdfcraft-desktop-app/pdfcraft/blob/545df89cfa13fced96ac498c4ddfbe7877ca31e1/LICENSE-MIT) or [Apache-2.0](https://github.com/pdfcraft-desktop-app/pdfcraft/blob/545df89cfa13fced96ac498c4ddfbe7877ca31e1/LICENSE-APACHE) and references `NOTICE`, which is absent from this commit. Resolve the missing notices before considering reuse. |

Use these behaviors as independent test cases. The workspace still requires its own dependency, binary, asset and model audit under §4. To refresh this inventory, record each remote and `git rev-parse HEAD`, enumerate `git ls-files`, then compare the linked paths with `git show <commit>:<path>` and the pinned tree with `git ls-tree -r --name-only <commit>`.
