"""Measure a fresh Windows PDF OCR worker on the bilingual benchmark scan."""
import argparse
import json
import os
from pathlib import Path
import platform
import runpy
from statistics import median
import subprocess
import sys
from time import perf_counter, process_time


WORKER = Path(__file__).resolve().parents[1] / 'src/core/pdf/worker.py'


def instrument_worker():
    # Query the interpreter itself, not the Windows virtualenv launcher.
    import ctypes as ct
    from ctypes.wintypes import DWORD, HANDLE

    class Counters(ct.Structure):
        _fields_ = [('cb', DWORD), ('PageFaultCount', DWORD),
                    ('PeakWorkingSetSize', ct.c_size_t), ('remaining', ct.c_size_t * 7)]

    runpy.run_path(str(WORKER), run_name='__main__')
    cpu = process_time()
    kernel = ct.WinDLL('kernel32', use_last_error=True)
    kernel.GetCurrentProcess.restype = HANDLE
    memory = kernel.K32GetProcessMemoryInfo
    memory.argtypes = [HANDLE, ct.POINTER(Counters), DWORD]
    counters = Counters()
    counters.cb = ct.sizeof(counters)
    if not memory(kernel.GetCurrentProcess(), ct.byref(counters), counters.cb):
        raise ct.WinError(ct.get_last_error())
    print('\nRESOURCE', json.dumps({'cpu_ms': round(cpu * 1000, 3),
                                    'peak_working_set_mib': round(counters.PeakWorkingSetSize / 2**20, 3)}),
          file=sys.stderr)


def measure(payload):
    start = perf_counter()
    result = subprocess.run([sys.executable, '-I', __file__, '--worker'], input=payload,
                            capture_output=True, timeout=50)
    elapsed = perf_counter() - start
    if result.returncode or not result.stdout.startswith(b'J'):
        raise RuntimeError((result.stdout[:80], result.stderr[-1000:]))
    report = json.loads(result.stdout[1:])
    metrics = json.loads(result.stderr.rsplit(b'\nRESOURCE ', 1)[1])
    metrics['wall_ms'] = round(elapsed * 1000, 3)
    return report, metrics


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--font', type=Path, default=Path('C:/Windows/Fonts/arial.ttf'))
    parser.add_argument('--repeats', type=int, default=3)
    args = parser.parse_args()
    if sys.platform != 'win32' or args.repeats < 1:
        parser.error('Requires Windows and at least one repetition')
    benchmark = runpy.run_path(str(Path(__file__).with_name('pdf-benchmark.py')))
    from core.pdf.intel_ocr import verified
    root = Path(os.environ.get('PDF_OCR_MODEL_DIR', ''))
    if not root.is_absolute() or not verified(root):
        parser.error('Set PDF_OCR_MODEL_DIR to an absolute directory with verified OCR models')
    data = benchmark['fixture'](args.font, 1, True)
    expected = [f"{n}. {benchmark['TITLE']}" for n in range(1, 21)]
    job = {'kind': 'read', 'commands': [{'operation': 'pdf.ocr', 'params': {'page': 1}}]}
    payload = json.dumps(job).encode() + b'\n' + data
    print(platform.platform(), platform.python_version(), platform.processor(), len(data), flush=True)
    samples = []
    for _ in range(args.repeats):
        report, metrics = measure(payload)
        lines = [row['text'] for row in report['elements']]
        if (report['engine'] != 'PP-OCRv6_small' or report['page'] != 1 or len(lines) != 20
                or report['text'] != '\n'.join(lines)):
            raise ValueError('Unexpected OCR engine, page, line count or text')
        left, bottom, right, top = report['bbox']
        for n, row in enumerate(report['elements'], 1):
            x, y, u, v = row['bbox']
            if (not row['text'].startswith(f'{n}. Study notes / Ghi chú ')
                    or not (left <= x < u <= right and bottom <= y < v <= top)
                    or not 0.5 <= row['confidence'] <= 1):
                raise ValueError(f'Unexpected OCR line {n}: {ascii(row)}')
        exact = sum(a == b for a, b in zip(lines, expected))
        print(json.dumps({**metrics, 'exact_lines': exact, 'example': lines[0]}), flush=True)
        samples.append(metrics)
    print(json.dumps({'median': {key: median(s[key] for s in samples) for key in samples[0]}}))


if __name__ == '__main__':
    if sys.argv[1:] == ['--worker']:
        instrument_worker()
    else:
        main()
