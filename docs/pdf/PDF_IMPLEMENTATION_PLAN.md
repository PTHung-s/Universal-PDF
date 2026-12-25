# PDF workspace delivery plan

The standalone repository starts with the PDF changes through `50979b4` from the VNoteMate integration branch. It uses a separate local identity, database and Next.js server. Keep the host application independent. No automatic document upload. Match published capabilities and avoid copying competing implementations.

1. Audit existing storage, auth, AI providers and PDFium tests. Inventory local-pdf-toolkit 3242d19, Stirling-PDF 8e6dbb2 and pdfcraft 545df89. Record licenses and baseline measurements.
2. Mount EmbedPDF in a lazy workspace. Host WASM locally. Establish snapshot, command and revision interfaces before wiring the tools.
3. Provide local page management, editing and conversions in workers. Keep the input immutable. Record edits, undo, redo and opt-in autosave.
4. Gate backend processing on explicit action and authenticated ownership. Isolate native engines, enforce limits and compare expected revisions. Use qpdf via pikepdf and PDFBox for supported transformations.
5. Add selective page extraction, region coordinates, OCR and structured exports. Only enable installed, audited engines. Expose validated schemas and approval-gated AI proposals with page references.
6. Verify real files, hostile inputs, signed/encrypted files, long documents, multi-user requests, saved edits, static build and release notices. Compare capabilities again. Publish the isolated branch with measured results and limitations.
