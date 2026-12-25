# PDF workspace architecture

Standalone startup runs one [index consumer](INDEX_JOBS.md) alongside foreground work. An explicit request persists derived text and geometry tied to one revision. Other tool invocations remain request-scoped.

PDF Studio runs at `/{locale}/pdf`. A user can work on a browser copy, then explicitly sync a snapshot for server processing. This workspace has its own revision store, separate from library ingestion and note collaboration.

```mermaid
flowchart TD
    A["Local file"] --> B["EmbedPDF viewer and local history"]
    B --> C["Browser edits, batch and conversion"]
    C --> B
    B -->|Sync| D["Authenticated FastAPI routes"]
    D --> E["SQL metadata and private PDF files"]
    D --> F["Single-job Python worker"]
    F -->|Page excerpts via API| G["Optional loopback model"]
    G -->|Suggestions| H["Human review"]
    F -->|Preview bytes| H
    H -->|Approved PDF via PUT| D
```

## Browser state

The [workspace](../../client/src/features/pdf/workspace.tsx) coordinates the [viewer](../../client/src/features/pdf/viewer.tsx), local operations, conversions and batch jobs. EmbedPDF loads PDFium WASM from the same origin. Browser workers handle local and batch operations. The [file check](../../client/src/features/pdf/history.ts) accepts files up to 128 MiB and looks for signature markers. Server limits are lower.

Undo and redo use file snapshots. Appending after undo discards the redo branch. Pruning retains the original and newest copies, removing intermediate entries above 18 snapshots or 192 MiB. Two retained files may exceed this budget. [Draft recovery](../../client/src/features/pdf/draft.ts) uses IndexedDB and a tab session key. A recovered draft contains file bytes, without server revision history.

The [server panel](../../client/src/features/pdf/server/index.tsx) compares its synchronized revision with the local edit counter. Local changes require resync. A preview remains separate until acceptance. The panel sends accepted bytes to the server and the workspace applies them locally. Rejection drops the candidate. Downloading a history entry to restore locally requires a separate sync to publish it. The HTTP restore route can append a copy directly.

## Server execution

[Routes](../../src/api/pdf_workspace.py) resolve the active user, check ownership and compare expected versions. The [store](../../src/core/pdf/store.py) serializes writes per owner, stores SQL receipts and publishes immutable files through SQL commit. Reads verify file length and digest. Appending a revision resets the whole document's expiry. See [storage and recovery](STORAGE.md).

The [registry](../../src/core/pdf/registry.py) combines read, export, native edit, PDFBox and intelligence schemas. Selection is by requested operation. Optional capabilities depend on installed assets and configuration. The [runner](../../src/core/pdf/runner.py) passes a JSON header and PDF bytes to a separate [worker](../../src/core/pdf/worker.py). It returns a tagged JSON result, PDF or failure. Preview commands execute sequentially in memory. Stored comparisons frame two owner-checked PDFs in a single binary payload with the first length in the header. Each input is limited to 32 MiB. The assistant context worker tries optional OCR on textless pages and eligible scans with native margins. [Saved page indexing](INDEX_JOBS.md) has a persistent queue with one API consumer. Interactive tools run per request.

Selected read results below 128 KiB are cached per API process for 180 seconds, up to 128 entries. Keys include owner, document, content digest and command digest. Sync, restore and delete invalidate local entries. Concurrent replicas keep independent caches and admission limits.

The optional [assistant](../../src/core/pdf/assistant.py) consumes page excerpts after extraction. It has no write channel. The host must review any proposals through the same preview path. Concurrency uses full snapshots and conflict detection. Simultaneous changes require reconciliation by the caller. See [API](PDF_API.md), [agent tools](PDF_AGENT_TOOLS.md), [security](PDF_SECURITY.md) and [deployment](PDF_DEPLOYMENT.md).
