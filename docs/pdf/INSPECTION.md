# Read-only PDF inspections

Run these operations in the isolated PDF worker. Each accepts `{}` and returns a JSON report with the input `sha256`. All four use the existing pikepdf parser. They inspect PDF dictionaries and references without rendering, following links, executing actions or reading embedded file payloads.

| Operation | Interpretation |
| --- | --- |
| `pdf.list_attachments` | Counts reachable file specifications with an embedded stream, including annotation and associated file references. Returns `attachments`, `count` and `truncated`. Optional integer `limit` defaults to 100 and ranges from 1 to 500. Each row has a display `name`, `mime_type`, `declared_bytes` and `encoded_bytes`. Missing sizes are null. |
| `pdf.audit_hidden_content` | Counts known action types and structural indicators such as JavaScript, open and additional actions, optional content, hidden annotations, embedded files, XFA, rich media and metadata. No script bodies, destinations or form values are returned. |
| `pdf.audit_accessibility` | Checks for a document information title, catalog language, marked flag and structure tree with a child entry. Counts image streams and standard Figure tags with missing or blank alternate text. |
| `pdf.audit_space_usage` | Groups reachable streams by type or first reference. Each category reports `streams` and `encoded_bytes` from declared lengths. `remaining_bytes` includes syntax, cross-reference information, object storage, prior revisions and other unclassified file bytes. Shared streams count once. |

Treat attachment labels as untrusted display text. They are limited to 255 characters, with nonprinting characters replaced. Never use them as paths. Each file specification contributes its preferred stream, starting with `/UF` and `/F`. Distinct specifications can share a payload.

The walk starts at the current trailer, visits each indirect object once and includes nested direct dictionaries. It excludes unreachable objects and previous revision graphs. The worker rejects encrypted inputs and applies the standard file and page limits. Exceeding 200,000 visits or 64 levels of nesting fails the inspection with `output_limit` instead of returning incomplete counts.

A quiet audit cannot establish safety or secure redaction. This scan does not analyze drawing commands, hidden text, overlays or script behavior. Accessibility results require manual review of reading order, text alternatives, role mapping, contrast and keyboard usability. They cannot certify PDF/UA compliance. Storage estimates depend on PDF length declarations and do not predict compression savings.
