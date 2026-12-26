# PDF worker baseline

See the [Windows OCR measurements](OCR_BENCHMARK.md) for CPU, peak memory, latency and Vietnamese recognition failures.

## Reproduction

Run from the platform root with the application and PDF dependencies installed.

```powershell
.\.venv\Scripts\python.exe scripts/pdf-benchmark.py --repeats 3
```

The default font is Windows Arial. On other systems pass `--font` with a Vietnamese-capable TTF. Changing the font can change fixture sizes and timings. The script generates PDFs in memory, prints individual samples and medians in milliseconds, and exits with an error if a check fails.

## Conditions

Windows 11 build 22631, Intel Core i7-11370H at 3.30 GHz, 15.7 GiB usable physical RAM, Python 3.12.10, fpdf2 2.8.7, Pillow 12.3.0, pikepdf 10.19.0, pypdf 6.16.2 and pypdfium2 5.13.0. No browser was involved.

Each digital A4 page has 20 numbered lines of English and Vietnamese text with a page identifier. The synthetic scan embeds one 1240 × 1754 RGB image with 20 clean lines and no text layer. The 501-page case stresses page count with sparse, repetitive content. Dense graphics, noise, skew and large file sizes remain untested.

## Saved index release

The first run on the updated worker overlapped the optional parser suites. All 57 operations passed output checks, but timings varied widely. The three-page last-page read ranged from 2.652 to 12.165 seconds. The benchmark uses on-demand extraction and an in-memory cache. It does not measure the new SQLite queue.

| Fixture | Pages | Inspect | Render first | Read last | Repeat read | Rotate | Index | Reuse |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Bilingual | 3 | 877.648 | 3115.065 | 5835.254 | 0.106 | 1966.731 | 3257.620 | 0.751 |
| Bilingual | 501 | 350.987 | 5332.529 | 1670.556 | 0.074 | 2053.946 | 1431.395 | 1.045 |
| Image only | 1 | 277.986 | 2118.927 | 1898.439 | 0.079 | 1493.714 | N/A | N/A |

A second run of 57 operations without concurrent parser tests passed the same output checks. Both tables report medians in milliseconds over three repetitions. On the 501-page fixture, rendering the first page took 2.076 seconds in the second run. This is still slower than the earlier standalone measurement. These runs cannot isolate the cause or predict browser latency.

| Fixture | Pages | Inspect | Render first | Read last | Repeat read | Rotate | Index | Reuse |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Bilingual | 3 | 536.299 | 1833.763 | 2084.260 | 0.103 | 1299.709 | 2245.686 | 0.699 |
| Bilingual | 501 | 347.190 | 2076.363 | 1396.805 | 0.110 | 1731.157 | 2019.353 | 1.820 |
| Image only | 1 | 675.595 | 1463.204 | 1832.645 | 0.058 | 1493.697 | N/A | N/A |

## Earlier standalone measurements

The independent installation completed 57 timed operations and all output checks. The same synthetic inputs were generated again using fontTools 4.69.1. Other tests and a client build shared this machine. The medians below are milliseconds across three runs. Only two pages were indexed, regardless of document size.

| Fixture | Pages | Input bytes | Inspect | Render first | Read last | Repeat read | Rotate | Index | Reuse |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Bilingual | 3 | 24,960 | 259.527 | 896.430 | 906.665 | 0.100 | 731.731 | 666.329 | 1.135 |
| Bilingual | 501 | 341,502 | 239.927 | 808.376 | 855.267 | 0.087 | 1033.468 | 866.195 | 1.167 |
| Image only | 1 | 148,627 | 237.188 | 801.899 | 942.487 | 0.068 | 950.976 | N/A | N/A |

## Original integration measurements

The run completed all 57 timed operations and output checks. Each timing is the median of three samples in milliseconds.

| Fixture | Pages | Input bytes | Inspect | Render first | Read last | Repeat read | Rotate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Bilingual | 3 | 23,821 | 192.868 | 646.277 | 622.405 | 0.057 | 691.881 |
| Bilingual | 501 | 340,363 | 202.589 | 645.405 | 639.718 | 0.053 | 803.034 |
| Image only | 1 | 148,627 | 182.527 | 667.525 | 636.150 | 0.078 | 643.319 |

The small document's first-page render ranged from 610.344 to 665.984 ms. This variation exceeds the difference between the small and large render medians. Three samples cannot establish a reliable speed ranking or tail latency.

## Assistant evidence

Each digital fixture also requested the first and last pages together through `runner.evidence`. The first query used `Study notes` with a cold page index. The second queried `Trang` on the same pages using cached chunks. Both responses had to preserve page order, bilingual text and boxes. No model ran. The Python regression suite was running concurrently, which may affect these measurements.

| Document pages | Indexed pages | Initial median ms | Reuse median ms |
| ---: | ---: | ---: | ---: |
| 3 | 2 | 622.187 | 0.769 |
| 501 | 2 | 684.643 | 0.809 |

## What the timings cover

Each fixture runs sequentially for one synthetic owner. The benchmark clears the runner's document cache before each iteration and uses a monotonic wall clock around `runner.run`. Inspection, first-page rasterization at scale 1, last-page native text extraction and a 90° last-page rotation each launch a fresh isolated interpreter. Their timings include dispatch, process startup, imports, pipe transfers and response decoding. The repeat read immediately requests the same document digest and page through the runner's in-memory cache. OS file caches were left intact. There was no warm-up.

Fixture generation, digest calculation and independent checks occur outside timing. Checks cover page count, nonwhite rendered pixels, bilingual title and page marker or empty scan text, identical repeat results, and strict pypdf reopening of the rotated PDF with the expected page count and final rotation. Rotation measures full PDF preview generation. It excludes persistence and download.

This baseline excludes HTTP, storage, browser loading, first visible paint, scrolling, interaction latency, CPU and memory profiles, OCR recognition, multi-user throughput and LLM usage. It cannot establish the viewer performance targets or long-run stability. A scanned-page read returning empty text only verifies the absence of native text.
