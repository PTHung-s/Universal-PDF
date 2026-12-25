# PDF revision storage

Universal-PDF initializes a personal SQLite database on startup. Keep it separate from any host database. The original host uses its own migration history and identity provider. Do not apply host migrations to a standalone installation.

Set `PDF_STORAGE_DIR` to a dedicated persistent directory writable only by the backend. The default is `data/` under the repository root. `workspace.sqlite3` and the owner directory live together. Choose a dedicated storage root on a private disk. Keep it outside static mounts and public uploads. Use restrictive filesystem ACLs, encrypted volumes and encrypted backups. Run one API process on a single machine. Do not reuse one directory across databases or environments.

## Data lifecycle

- Revision 1 holds the original bytes. Every edit or restore appends a full snapshot. History runs oldest first. The API or PDF worker validates file format and content before persistence. The store validates length and verifies SHA-256 on reads.
- A revision can hold 32 MiB. Each owner can have 100 live documents and 256 MiB of live snapshots in total. Each document can have 250 revisions. Export or delete before reaching a limit. Limits are backend defaults.
- New revisions extend the entire document's expiry to 30 days after the write. Reads and retries leave expiry unchanged. Expired and foreign IDs return 404. Deletes require the current version and remove all receipts and snapshots.
- Run `PYTHONPATH=src python -m core.pdf.store` daily from the application root with the same database and private directory as the API. This command removes expired rows and reconciles files after account deletion, failed unlinks or interrupted commits. Expiry blocks access even if this maintenance job is delayed. Monitor free space and cleanup failures. Physical usage can exceed live quotas until cleanup runs.

## Concurrency and recovery

Writers serialize by locking the owner row in PostgreSQL or obtaining a SQLite write transaction. A stale expected version returns 409. The same document and command ID can replay the original receipt only for the same operation, expected version and SHA-256 fingerprint. For nondeterministic output, pass a server-computed digest covering the full request and input parameters to both `replay` and `commit`. Otherwise `commit` fingerprints the output bytes.

The application writes and syncs an exclusive random file before SQL commit publishes its reference. A failed or ambiguous SQL commit may leave an unreferenced file until cleanup. Deletes commit before unlinking. Missing or damaged referenced files return 503. Restore metadata and files together from a consistent snapshot before running cleanup. Stop writers and maintenance before rolling back the schema. Downgrade drops the two tables and leaves private files in place, so back up first and explicitly handle retention.
