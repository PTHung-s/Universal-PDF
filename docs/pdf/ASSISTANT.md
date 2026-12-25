# PDF assistant

The assistant is disabled by default. To enable it, deploy a trusted offline inference server in the API process's network namespace. Preinstall a licensed local model. Disable cloud inference, tool execution, telemetry, prompt logging and outbound network access on that server. The API enforces loopback transport. It cannot verify what the receiving process does with prompts.

Set these environment variables on the API process and restart it.

| Variable | Meaning |
| --- | --- |
| `PDF_AI_ENABLED` | Set exactly `1` for explicit opt-in. |
| `PDF_AI_MODEL` | Required local model ID. Use 1–128 ASCII letters, digits, dots, underscores, colons or hyphens. Start with a letter or digit. IDs containing `cloud` are rejected. |
| `PDF_AI_PORT` | Optional TCP port, default `11434`. |
| `PDF_AI_MAX_TOKENS` | Optional output budget, default `1024`, range `128`–`4096`. |

`available()` checks configuration only. The model must accept OpenAI-compatible JSON chat completions at `http://127.0.0.1:<port>/v1/chat/completions` with `response_format` set to `json_object` and return a complete `stop` response. The local adapter uses `core.ai`'s provider interface and language catalog. It disables environment proxies and redirects, and makes one request with a 45-second deadline and a 64 KiB response limit. There is no remote fallback or recording in the assistant.

## API boundary

Call `await ask(user_id, question, pages, selection, schemas, lang)` only after authenticating the caller and verifying document access. Pass the current operation names mapped to their registry input schemas. Limit this set to writes appropriate for human review. Exclude passwords, file payloads and operations the user cannot perform.

The question is limited to 2,000 characters. Supply one-based page numbers mapped to compact text in relevance order. The worker prefixes each block with its element ID and rounded PDF box. It uses configured OCR for pages lacking native text. The API rejects highlight geometry absent from the supplied page and checks the revision again after inference. The assistant takes the first 12 entries, splits an 18,000-character budget evenly across them and takes at most 6,000 characters per entry. It uses at most 3,000 selection characters and accepts up to 32,768 compact schema characters. It sends no file bytes, user ID or chat history.

The result includes a plain-text `answer`, unique page numbers in `citations` and up to three `proposals` with `operation`, `params` and `label`. The assistant checks the allowlist, registry schema and supplied page references. It never executes proposals. Treat every response as untrusted. A model can still misinterpret instructions in document text or make unsupported claims. Render text safely, show the actual operation, parameters and preview, require approval, and recheck authorization and revision before applying changes.

`AssistantError` exposes only `assistant_unavailable`, `assistant_invalid_context`, `assistant_timeout` or `assistant_invalid_response`. Avoid logging prompts, documents, model replies and exception locals.

## Verification

Run `python -m pytest -q tests/test_pdf_assistant.py` from the backend root. The suite uses an in-memory HTTP transport and an isolated registry with the real rotation validator. It does not measure model accuracy or verify a live inference server.
