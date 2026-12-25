# Prepare a PDF before upload

Sign in, expand **Repair or unlock a PDF**, choose an action and a file, then select **Send and open a copy**. This sends the PDF and, for unlocking, its owner password to the server. The editor opens the returned copy locally. Keep the original and review the pages before saving. Repair is best effort and may lose damaged content. An unlocked copy contains unencrypted data.

Both actions require an active account and use the PDF router's request quota and isolated preview worker. Neither action creates a document, revision, or cached result. Normal uploads still require strict inspection. Signed and certified PDFs cannot be rewritten.

## HTTP contract

Send a POST with an accurate `Content-Length` over HTTPS. The PDF must start with `%PDF-` and fit within 32 MiB. The server selects a single operation based on the route.

| Route | Content-Type | Body |
| --- | --- | --- |
| `/api/pdf/documents/prepare/repair` | `application/pdf` | Raw unencrypted PDF for `pdf.repair` |
| `/api/pdf/documents/prepare/decrypt` | `application/octet-stream` | One unsigned byte N, then N UTF-8 bytes of owner password, then the encrypted PDF for `pdf.decrypt` |

N must be 1–127. NUL is invalid. The engine requires an owner-password match. A reader-only password fails. No password belongs in the URL, headers, filename or logs. Disable request and response body capture for these endpoints in proxies and monitoring systems. The runner logs operation names and timing metadata.

Success returns an `application/pdf` attachment with `Cache-Control: private, no-store`. Invalid input or refusal to rewrite returns 422. Missing length, oversized bodies and unsupported content types return 411, 413 and 415 respectively. A busy worker or exceeded quota returns 429.
