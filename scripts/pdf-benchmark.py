"""Generate in-memory PDFs and time the workspace's isolated worker via its runner."""
import argparse
import asyncio
import base64
import hashlib
import json
import platform
import sys
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from statistics import median
from time import perf_counter_ns

from fastapi import Request
from fpdf import FPDF
from PIL import Image, ImageDraw, ImageFont
from pypdf import PdfReader

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
from core.pdf import runner  # noqa: E402


TITLE = 'Study notes / Ghi chú học tập'


def fixture(font, pages, scan):
    pdf = FPDF()
    pdf.set_creation_date(datetime(2025, 1, 1, tzinfo=timezone.utc))
    if scan:
        image = Image.new('RGB', (1240, 1754), 'white')
        draw = ImageDraw.Draw(image)
        face = ImageFont.truetype(str(font), 36)
        for i in range(20):
            draw.text((70, 100 + i * 72), f'{i + 1}. {TITLE}', fill='black', font=face)
        pdf.add_page()
        pdf.image(image, x=0, y=0, w=210)
    else:
        pdf.add_font('Benchmark', fname=str(font))
        pdf.set_font('Benchmark', size=12)
        for page in range(1, pages + 1):
            pdf.add_page()
            for i in range(20):
                pdf.text(15, 20 + i * 12, f'Page {page} / Trang {page} - {i + 1}. {TITLE}')
    return bytes(pdf.output())


async def benchmark(font, repeats):
    print(platform.platform(), platform.python_version(), font, flush=True)
    # An open synthetic client lets the runner check disconnection during longer jobs.
    request = Request({'type': 'http'}, receive=asyncio.Queue().get)
    for name, pages in [('small', 3), ('large', 501), ('scan', 1)]:
        data = fixture(font, pages, name == 'scan')
        digest = hashlib.sha256(data).hexdigest()
        samples = {}

        async def timed(label, kind, operation=None, **params):
            commands = [{'operation': 'pdf.' + operation, 'params': params}] if operation else []
            start = perf_counter_ns()
            result = await runner.run(request, 1, data, kind, commands, doc=name, digest=digest)
            elapsed = (perf_counter_ns() - start) / 1e6
            samples.setdefault(label, []).append(round(elapsed, 3))
            return result

        for _ in range(repeats):
            runner.forget(1, name)
            info = await timed('inspect', 'inspect')
            if info['page_count'] != pages:
                raise ValueError('Unexpected page count')
            rendered = await timed('render_first', 'read', 'render_page', page=1)
            with Image.open(BytesIO(base64.b64decode(rendered['data_base64'], validate=True))) as image:
                if image.convert('L').getextrema()[0] == 255:
                    raise ValueError('Blank render')
            read = await timed('read_last', 'read', 'read_page', page=pages)
            text = read['text'].strip()
            valid = not text if name == 'scan' else TITLE in text and f'Page {pages} ' in text
            if not valid:
                raise ValueError(f'Unexpected {name} text: {ascii(text[:120])}')
            if await timed('repeat_read', 'read', 'read_page', page=pages) != read:
                raise ValueError('Repeat read mismatch')
            if name != 'scan':
                selected = list(dict.fromkeys([1, pages]))
                for label, query in [('index_pages', 'Study notes'), ('reuse_pages', 'Trang')]:
                    start = perf_counter_ns()
                    evidence = await runner.evidence(request, 1, data, name, digest, selected, query, '')
                    samples.setdefault(label, []).append(round((perf_counter_ns() - start) / 1e6, 3))
                    if [row['page'] for row in evidence['pages']] != selected or any(
                        TITLE not in row['text'] or not row['boxes'] for row in evidence['pages']
                    ):
                        raise ValueError('Invalid indexed text or geometry')
            rotated = await timed('rotate', 'preview', 'rotate_pages', pages=[pages], degrees=90)
            result = PdfReader(BytesIO(rotated), strict=True)
            if len(result.pages) != pages or result.pages[-1].rotation != 90:
                raise ValueError('Invalid rotated export')
        print(json.dumps({'fixture': name, 'pages': pages, 'bytes': len(data), 'samples_ms': samples,
                          'median_ms': {k: median(v) for k, v in samples.items()}}), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--font', type=Path, default=Path('C:/Windows/Fonts/arial.ttf'))
    parser.add_argument('--repeats', type=int, default=3)
    args = parser.parse_args()
    if args.repeats < 1 or not args.font.is_file():
        parser.error('Supply a positive repeat count and --font pointing to a Vietnamese-capable TTF')
    asyncio.run(benchmark(args.font, args.repeats))
