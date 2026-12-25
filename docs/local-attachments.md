# Local PDF attachments

In Batch, choose local PDFs and expand **Browse embedded files** (Vietnamese **Xem tệp đính kèm**). Select a source and list its attachments. Download an individual file, or check one or more items and download a new PDF without them. The source and batch recipe stay unchanged. Processing runs in a cancellable browser worker.

- The browser reads the catalog’s `EmbeddedFiles` name tree, including nested lists and portfolios. Annotation-only files and unrelated associated files are outside this list.
- Use unsigned, unencrypted documents without forms. Limits are 50 MiB per source PDF, 1,000 pages, 100 listed files and 50 MiB per decoded download. Downloads support uncompressed streams and simple Flate compression.
- The browser sanitizes and numbers filenames. It saves attachment bytes as binary downloads, appending `.bin` to extensions outside PDF, TXT, PNG and JPEG. Open files only from trusted sources. The tool does not scan attachments for malware.
- Removal updates catalog links and discards unreachable objects before saving. It refuses to remove files still referenced elsewhere. Removing the last listed item clears portfolio mode. The new PDF is reopened to check its page count and attachment list. This operation does not sanitize other content or remove duplicate copies embedded separately.
