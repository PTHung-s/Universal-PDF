# Windows OCR worker benchmark

Run from `Universal-PDF` with the application, PDF and optional OCR dependencies installed and the [pinned model files](INTELLIGENCE.md) available locally. Replace the model path if needed. The benchmark verifies the files and never downloads them.

```powershell
$env:PDF_OCR_MODEL_DIR = (Resolve-Path ..\.venv-pdf-intel).Path
.\.venv-full\Scripts\python.exe scripts/pdf-resource-benchmark.py --repeats 3
```

The [resource benchmark](../../scripts/pdf-resource-benchmark.py) reuses the [PDF benchmark](../../scripts/pdf-benchmark.py) scan. This single image-only A4 page contains 20 numbered repetitions of “Study notes / Ghi chú học tập” in 36 px Arial on a white 1240 × 1754 RGB image. The PDF was 148,627 bytes. Changing `--font` can affect recognition and timing.

Each sample starts a fresh isolated Python interpreter with a small wrapper around the real [worker](../../src/core/pdf/worker.py) and sends one `pdf.ocr` job over stdin. A worker error, timeout after 50 seconds, wrong engine or page, inconsistent text, unexpected line count, incorrect numbered prefix through “Ghi chú”, invalid bounding box or confidence outside 0.5–1 fails the run. The script separately counts complete matching lines, including “học tập”.

- Wall time includes launch, imports, model verification and loading, PDF rendering, inference, serialization, pipe transfer, instrumentation and process exit. Fixture generation and parent validation are excluded.
- CPU time uses `process_time()` in the worker after output generation. It sums user and kernel time across threads up to that point and excludes interpreter teardown.
- Peak working set uses Windows `K32GetProcessMemoryInfo` in that same interpreter. It measures peak resident memory including shared pages up to the query. It excludes the parent, virtual environment launcher and any other processes.

## Measurements

Windows 11 build 22631, Intel Core i7-11370H, Python 3.12.10, ONNX Runtime 1.29.0 CPU, PP-OCRv6_small, NumPy 2.3.5, pypdfium2 5.13.0, fpdf2 2.8.7 and Pillow 12.3.0.

| Run | Wall ms | Worker CPU ms | Peak working set MiB | Exact lines |
| --- | ---: | ---: | ---: | ---: |
| 1 | 34788.712 | 1781.250 | 539.453 | 0/20 |
| 2 | 3664.685 | 1890.625 | 539.137 | 0/20 |
| 3 | 3787.107 | 1781.250 | 539.336 | 0/20 |
| Median | 3787.107 | 1781.250 | 539.336 | 0/20 |

All three runs returned 20 lines with correct prefixes and valid geometry. **No complete line matched**. For example, the first line ended with “hc tâp” instead of “học tập” in every run. These repeated lines reveal a Vietnamese recognition issue but cannot estimate accuracy across documents.

The first wall time was over nine times the median despite comparable CPU time. Machine load and filesystem caches were uncontrolled, and these counters cannot explain the delay. Three sequential samples on a single clean page cannot establish a latency guarantee, concurrency budget or memory ceiling. The benchmark excludes the API, runner queue, browser, searchable export, multipage scans, skew and noise.

## Alphabet check

The pinned recognition dictionary lacks the precomposed letters U+1ECD and U+1EAD. Adjusting vertical padding by -12%, -7%, 0%, +7%, +12% and +19% of line height produced zero complete matches in each setting. Mean recognition confidence exceeded 0.98 in all six settings. Confidence alone cannot establish Vietnamese accuracy. No post-hoc spelling substitutions were applied.
