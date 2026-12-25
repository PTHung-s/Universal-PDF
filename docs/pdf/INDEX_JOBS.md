# Saved page indexes

Sync the current copy, open Tools and select the pages to index. Indexing is optional. Use the download action for plain text or delete the index to cancel processing and discard its checkpoints. The local model is unnecessary for indexing. The assistant can reuse ready pages when configured, and extracts any missing requested pages separately.

## Authenticated routes

Relative to `/api/pdf/documents/{doc_id}`. Page numbers start at one. Store the returned job ID and version together.

| Request | Behavior |
| --- | --- |
| `POST /index` with `{"expected_version":1,"pages":[2,1]}` | Returns HTTP 202 with `id`, `version`, `pages`, `ocr`, `completed` and `status`. Accepts 1–64 distinct pages in the order specified. |
| `GET /index` | Returns the current status object or JSON null. No text is included. |
| `GET /index/text?job_id=UUID&expected_version=1` | Returns JSON containing `text` with form feeds between pages. Requires `ready`. |
| `DELETE /index?job_id=UUID&expected_version=1` | Cancels the matching job or removes its result. Late worker replies cannot recreate the row. |

The same request reuses a queued, running or ready job. Delete it before changing pages or OCR configuration. Stale versions and conflicting selections return 409. Missing jobs or inaccessible documents return 404 when addressed by ID. At most four jobs per owner may be queued or running (429). A failed job can be replaced by a new POST. Check the page range and OCR installation, try fewer pages or delete other indexes to release space.

## Storage and recovery

Use one API process. One consumer resumes queued and interrupted work at startup and commits up to four pages per checkpoint. Native text takes precedence. Configured OCR handles textless pages and [eligible scans with native margins](INTELLIGENCE.md). Delete and recreate older indexes to pick up this change. Invalid pages, extraction failures and oversized results discard partial text and mark the job failed. Serialized text and geometry are limited to 4 MiB per job and 32 MiB across live documents per owner. Only complete indexes supply evidence. Changes to a synced revision or document deletion invalidate the index in the same transaction.

Extracted text, coordinates and page selections are sensitive. Protect the SQLite database and backups like the PDFs. Logical deletion does not guarantee physical erasure or remove downloaded files. Independent on-demand page caches can live for 180 seconds in memory. No question or model response is stored in the index.

Standalone startup creates missing tables. Alembic users apply `0023_pdf_indexes` after `0022_pdf_workspace`. Stop all writers before changing versions. Downgrading to `0022_pdf_workspace` discards derived indexes and pending jobs while retaining document revisions and users. Rebuild indexes after re-upgrade. Avoid overlapping old and new writers.
