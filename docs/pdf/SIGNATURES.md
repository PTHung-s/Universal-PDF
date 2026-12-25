# Detached signature integrity

Run the read operation `pdf.verify_signatures` with `{}` on the original PDF bytes. The report includes the file SHA-256, a count and one item for each reachable signature dictionary or dictionary with `/ByteRange`. An empty list means no candidates were found in the current object graph. Earlier revisions and unreachable objects are outside this inventory.

OpenSSL 3 `CMS_verify` checks detached CMS signatures and signed attributes using the embedded signer certificates. The worker never fetches certificates or contacts timestamp or revocation services. `trust_checked` and `timestamps_checked` are always false. A self-signed certificate can produce `intact`. Signer identity, certificate validity, permitted changes, historical revision boundaries, rendering safety and PAdES conformance require separate assessment.

| Status | Interpretation |
| --- | --- |
| `intact` | The CMS check succeeded over the declared byte ranges. Check `unsigned_tail_bytes` before relying on the current file. Any positive value means that many final bytes lie outside this signature. |
| `failed` | CMS decoding, padding or cryptographic verification failed. An unsupported algorithm or missing signer certificate may also cause this result. |
| `invalid_range` | The declared ranges or signature contents could not be matched to the supported layout. |
| `unsupported` | Unsupported subfilter, document timestamp, encapsulated CMS or oversized signature gap. |
| `unavailable` | The OpenSSL 3 API or memory BIO was unavailable. |

The accepted subfilters are `adbe.pkcs7.detached` and `ETSI.CAdES.detached`. Two ordered, nonempty ranges must start at byte zero and exclude exactly the matching contiguous hex string, including delimiters. The CMS value can include trailing zero padding. The gap limit is 1 MiB decoded and the report limit is 32 signatures. Standard PDF size, page count, encryption and traversal limits apply. No PDF bytes are rewritten.

The worker loads the CPython installation's `DLLs/libcrypto-3.dll` on Windows, `libcrypto.so.3` on Linux or `libcrypto.3.dylib` on macOS. Use a maintained OpenSSL 3 installation. No library is bundled by this feature. If distributing OpenSSL, review its Apache-2.0 license and applicable notices before release.

Run `python -m pytest tests/test_pdf_signatures.py` in the project environment. The fixture uses an ephemeral RSA key and the existing `cryptography` package. The positive and tamper checks require OpenSSL 3.
