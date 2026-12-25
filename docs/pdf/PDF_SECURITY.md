# PDF workspace security boundaries

[Explicit page indexing](INDEX_JOBS.md) stores sensitive extracted content in the local database. Protect database copies and backups. [Signature integrity](SIGNATURES.md) does not establish signer identity. [Archival conversion](ARCHIVAL.md) requires affirmative consent to possible data loss.

Treat documents, extracted text, rendered links, model output and conversion results as untrusted. Use synthetic files for release checks. Review these controls before enabling the [server routes](../../src/api/pdf_workspace.py).

## Access and retention

* The local API has one identity behind a bearer token. Anyone with that token can read or delete the workspace. Keep both servers on loopback. Separate user accounts require host integration. Storage queries scope document UUIDs by owner and expiry. Foreign and expired records return 404. Revision reads check size and SHA-256. Protect both metadata and files, since an attacker able to change both can replace a digest.
* The browser's [draft store](../../client/src/features/pdf/draft.ts) uses AES-GCM with a random key stored in sessionStorage. Drafts expire after 24 hours and recovery sweeps expired records. Same-origin scripts with session access can read the key. Browser session restore and disk backups can prolong retention.
* Server files contain the uploaded bytes. Restrict the service account, use encrypted volumes and backups, and exclude the storage directory from static mounts. Each append extends all revisions for 30 days. Delete removes rows before attempting file removal. Run [cleanup](PDF_DEPLOYMENT.md) and set separate backup retention. Neither server deletion nor expiry clears local history, downloads or existing backups.
* The router marks successful responses private and no-store and serves PDFs as attachments with `nosniff`. Disable intermediary caching and body capture. Protect access logs, which can include document IDs. The runner logs owner, document, job kind, operation names and elapsed time. Never log passwords, bearer tokens, extracted text or raw validation failures.

Recent files expose only the authenticated owner's live revision receipts. Reopening checks the requested revision and verifies its SHA-256 digest in the browser. Stored comparisons resolve both versions under one owner and document ID. The API checks for a changed head again before returning worker reads, previews, comparisons and model answers.

A `/ByteRange` marker suppresses mutating tools and blocks the stored preview path. It does not validate a certificate or prevent a user from uploading new bytes. Image placement removal preserves resource bytes. Use the redaction workflow and review the result independently before sharing.

## Untrusted parsing and load

Require TLS and enforce actual request sizes at ingress. The router checks declared length, and raw PDF streaming also verifies actual size and header. JSON size checks rely on the declared length before parsing. Preflight opens PDFs with recovery disabled and rejects encrypted uploads. A successful inspection does not rule out hostile actions, embedded files or malformed downstream content.

The [runner](../../src/core/pdf/runner.py) launches isolated Python mode with a temporary working directory, filtered environment and a 50-second default deadline. On Linux the [worker](../../src/core/pdf/worker.py) caps CPU at 45 seconds, address space at 1536 MiB, individual file size at 64 MiB and core dumps at zero. These resource limits are Linux-specific. Python isolation still inherits OS permissions and network access. Restrict host files and network egress externally, maintain patched libraries, constrain the process tree and protect temporary storage. The only PDF-specific variables forwarded are `PDF_INTEL_LAYOUT` and `PDF_OCR_MODEL_DIR`.

Each API process admits four active worker jobs, at most one per owner. Its in-memory rate limiter allows 60 PDF requests and an additional ceiling of six assistant calls per owner per 60 seconds. Apply deployment-wide controls across replicas. Include body buffering and model inference in capacity planning.

## Review and disclosure

The [assistant](ASSISTANT.md) sends the question, selection, bounded page excerpts and allowed schemas to a loopback service. Verify the service's network, retention and logging policies. Prompt instructions and schema checks cannot guarantee factual correctness or resist every injection. Render results as text. Never grant untrusted model output direct access to the owner's authenticated session. The review step belongs to the client. An authenticated owner can PUT arbitrary preflight-valid bytes without a preview token.

Cropping, drawing over text, removing metadata and deleting pages can leave recoverable content. Use [raster redaction](ENGINE.md) for explicitly identified regions, then inspect every output page visually and test extraction independently. Rasterization discards searchable text and interactive data. `pdf.sanitize` preserves visible information. Earlier revisions retain source material. Share only the reviewed export. A signature marker is a warning, without certificate or trust validation. Preserve signed originals separately.

## Release checks

With two test users, verify foreign reads and writes fail, stale versions conflict, and replay cannot replace an existing receipt. Test encrypted and oversized uploads, worker cancellation, malicious document instructions and rejected proposals. Check that deleting a synthetic document removes history and that cleanup reconciles leftover files. Verify proxy and model logs contain no document content. These are operator checks, separate from automated unit tests.
