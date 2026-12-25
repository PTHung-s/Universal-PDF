# Local deployment

Use a single API process for [checkpointed indexing](INDEX_JOBS.md). Standalone startup creates the index table. Hosts using Alembic need revision `0023_pdf_indexes`. Keep `PDF_INTEL_ODL` and `PDF_INTEL_DOCLING` unset pending [license review](LICENSE_AUDIT.md).

Follow the [standalone quick start](../../README.md) in a private working directory. Use a single API process. Bind both services to loopback and keep the token out of browser storage, shell history and Git. Set `$python` to the virtual environment interpreter and run the optional commands from the repository root.

## Optional capabilities

| Capability | Provision before starting the API |
| --- | --- |
| PDFBox content edits | Put HotSpot JDK 17 on PATH and run `& $python pdfbox/install.py`. Include verified build assets and Java in the runtime. See [PDFBox](PDFBOX.md). |
| Layout | Run `& $python -m pip install -r requirements-pdf-intel.txt` and set `PDF_INTEL_LAYOUT=1`. |
| CPU OCR | Run `& $python -m pip install -r requirements-pdf-intel-ocr.txt`. During packaging run `& $python scripts/pdf-ocr-install.py D:\pdf-models` with outbound access to the official PaddlePaddle repositories. Set `PDF_OCR_MODEL_DIR` to the absolute read-only directory containing the pinned [model files](INTELLIGENCE.md). Test target languages, especially Vietnamese. |
| Assistant | Set `PDF_AI_ENABLED=1` and `PDF_AI_MODEL` to a locally served model identifier. Provide an OpenAI-compatible JSON chat endpoint on `127.0.0.1` in the API network namespace. `PDF_AI_PORT` defaults to 11434 and `PDF_AI_MAX_TOKENS` to 1024. See [assistant](ASSISTANT.md). |

Restart all API processes after changing packages, flags or assets. Check the [license audit](LICENSE_AUDIT.md) and notices before redistributing dependencies. Verify actual operations in the target image. The catalog alone cannot establish model or native runtime health.

## Verify and maintain

Use an isolated test environment with application test settings. From the platform root run the PDF tests and inspect skips, particularly optional adapters.

```powershell
$env:PYTHONPATH = 'src'
& .\.venv\Scripts\python.exe -m pytest -q -rs tests -k pdf
```

Open `/en/pdf` or `/vi/pdf` and load a synthetic PDF. Check local editing and export, authenticate with the local token, sync, read page 1 and preview a rotation. Reject it and confirm history stays unchanged. Accept a new preview, compare the downloaded revision with the approved bytes, then delete the test copy. Check rejection of invalid tokens and stale versions using the [API contract](PDF_API.md).

Schedule the following cleanup daily with the API's database, storage path and service identity. It removes expired documents and unreferenced PDF files. Confirm both targets before running.

```powershell
$env:PYTHONPATH = 'src'
& .\.venv\Scripts\python.exe -m core.pdf.store
```

Monitor storage headroom, cleanup failures, 429s, 5xx responses and job latency. Stop the services and cleanup before restoring a consistent database and filesystem snapshot. See [storage](STORAGE.md).
