# PDF workspace HTTP API

See [index requests and cancellation](INDEX_JOBS.md) for saved page text. Tools include [archival validation and conversion](ARCHIVAL.md), [signature integrity](SIGNATURES.md) and [occurrence selection](PDFBOX.md). The worker rejects commands after archival conversion with `pdfa_must_be_last`.

The [FastAPI router](../../src/api/pdf_workspace.py) mounts at `/api/pdf/documents` in the local service. Use `Authorization: Bearer <UNIVERSAL_PDF_TOKEN>` with the configured secret. Everyone with the token has access to the same personal workspace. Keep the returned document UUID. The collection returns only live heads for the current owner. All paths below are relative to this base.

| Method and path | Input | Success |
| --- | --- | --- |
| `POST /prepare/create` | JSON with optional `count`, `width`, `height` in points, default one 612 × 792 page | PDF attachment, no stored revision |
| `POST /prepare/repair` | Raw `application/pdf` for structural recovery | PDF attachment, no stored revision |
| `POST /prepare/decrypt` | `application/octet-stream` with owner password and encrypted PDF | Decrypted PDF attachment, no stored revision |
| `GET` at base | None | Up to 100 latest revision receipts, newest first, without filenames or paths |
| `GET /{id}/compare` | Query `version`, `expected_version`, `page` | Visual difference from stored version to current head at the same page index. Added or removed pages return status only. |
| `POST` at base | Raw `application/pdf` | 201, revision 1 receipt plus `page_count` and `signed` |
| `GET /{id}/tools` | None | `version`, `ai`, `page_count`, `signed`, `tools` with JSON schemas |
| `POST /{id}/run` | JSON read command plus `expected_version` | Operation-specific JSON object |
| `POST /{id}/preview` | JSON with `expected_version` and 1–12 write `commands` | PDF attachment, no persisted revision |
| `POST /{id}/ask` | JSON question below | `answer`, `citations`, `proposals`, `version`, [evidence](PDF_AGENT_TOOLS.md), `sources` mapping page numbers to `native`, `ocr` or `hybrid` |
| `PUT /{id}` | Raw `application/pdf`, query `expected_version` and `command_id` | Sync receipt plus `page_count` and `signed` |
| `GET /{id}/history` | None | Receipts oldest first |
| `GET /{id}/file` | Optional query `version`, defaults to latest | PDF attachment |
| `POST /{id}/restore` | Empty body, query `version`, `expected_version`, `command_id` | Receipt for appended copy of the selected revision |
| `DELETE /{id}` | Query `expected_version` | 204, removes entire document history |

Use positive integer versions. A receipt contains `id`, `version`, `size` in bytes, `sha256`, `operation`, `command_id` (null for upload), `created_at` and `expires_at` in UTC. `signed` indicates a `/ByteRange` marker only. For authorized decryption, send one byte indicating the UTF-8 owner password length (1–127 bytes), followed by those password bytes and the PDF bytes. The combined limit is 32 MiB plus 128 bytes. Use TLS, omit credentials from URLs and disable request body logging. Inspect preparation results before separately uploading them. Repair and decryption require a `%PDF-` header on the PDF portion.

Regular upload and sync bodies must start with `%PDF-`, be unencrypted, pass inspection and have 1–1500 pages. Do not wrap in multipart data.

POST and PUT require decimal `Content-Length`, including `0` for restore. Maximum PDF size is 32 MiB. JSON requires `application/json` and fits within 4 MiB including any Base64. A second 4 MiB limit applies to the reserialized worker command header. Worker JSON output is capped at 16 MiB. Extra command fields are rejected. `params` defaults to `{}` and accepts at most 60 keys, subject to the tool schema.

## Example requests on revision 1

Send each object as a separate body. The first goes to `/run`, the second to `/preview` and the third to `/ask`.

```json
{"expected_version":1,"operation":"pdf.read_page","params":{"page":1}}
```

```json
{"expected_version":1,"commands":[{"operation":"pdf.rotate_pages","params":{"pages":[1],"degrees":90}}]}
```

```json
{"expected_version":1,"pages":[1],"question":"Which dates are listed?","selection":"","lang":"en"}
```

Questions accept 1–12 page numbers, 1–2000 question characters, optional selection up to 3000 characters and `vi` (default) or `en`. For a single page, supply `region` as `[x0,y0,x1,y1]` in absolute, unrotated PDF points with positive area and omit `selection`. Use `pixels_to_pdf` from `pdf.render_page` to map corners. Only whole indexed blocks inside this box enter ranking. Empty regions return HTTP 422 before inference. The only permitted regional proposal is a highlight with a supplied box. See [agent tools](PDF_AGENT_TOOLS.md) for proposal handling.

Review the preview before sending its exact bytes to `PUT /{id}?expected_version=1&command_id={uuid}`. Generate a new UUID for each intended change. Retry an uncertain PUT or restore with the original UUID, expected version and identical payload or restore source. A matching replay returns the original receipt even if later revisions exist. Initial POST has no replay key. Reload history after an ambiguous result. On conflict, reconcile with the latest bytes and request another review before writing.

## Saved history commands

`GET /{id}/tools` adds `pdf.undo`, `pdf.redo` and `pdf.restore_version` according to saved history. Submit one history command alone to `/preview`. Undo and redo take `{}`. Restore takes `{"version": 1}` for revision one. To accept, send the exact preview bytes with the usual PUT parameters plus `history_action=pdf.undo`, `history_action=pdf.redo` or `history_action=pdf.restore_version&target_version=1`. A mismatch returns 422. Ordinary sync and restore start a new branch and clear redo. History receipts remain readable until deletion or expiry. Refresh discovery after every commit. These commands use stored revisions and leave local unsynced undo to the browser.

## Failure handling

| HTTP status | Action |
| --- | --- |
| 401 / 403 | Check the application session and account access. |
| 404 | Check service enablement and ownership, expiry or missing revision. |
| 409 | Refresh history. Check for stale input or reuse of a command ID. |
| 411 / 413 / 415 | Correct length, size or storage quota, or content type. |
| 422 | Validate schema, direction, PDF and page ranges. Worker failures can be deliberately generic. |
| 429 | Back off. The busy worker response requests a two-second delay. |
| 499 / 504 | Client disconnected or worker timed out. Reduce the page range. |
| 502 / 503 | Check assistant configuration and availability or storage integrity. |

Parse errors by HTTP status before decoding successful binary responses. See [storage](STORAGE.md) for quotas and [deployment](PDF_DEPLOYMENT.md) for setup.

## Review, measurement and form exchange

Use `/run` for `pdf.review_summary`, `pdf.measure` and `pdf.export_form_data`. Each returns a downloadable `mime_type` and `data_base64` pair. See [review indices and states](REVIEW.md), [coordinates and scale](MEASURE.md) and [flat form formats](FORM_EXCHANGE.md). The preview route accepts `pdf.reply_annotation`, `pdf.set_review_status`, `pdf.lock_annotation`, `pdf.mark_measurement`, `pdf.import_form_data` and `pdf.set_tab_order`. Inspect the resulting bytes before saving. Annotation indices start at zero and page numbers start at one. These operations are outside the assistant proposal allowlist.
