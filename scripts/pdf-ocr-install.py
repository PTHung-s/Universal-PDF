"""Explicit build-time provisioning of pinned public OCR assets. No document input."""
import argparse
import hashlib
from pathlib import Path
import sys
from urllib.request import urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
from core.pdf.intel_ocr import _FILES, verified  # noqa: E402

REVISIONS = {
    'PP-OCRv6_small_det_onnx': '28fe5895c24fd108c19eb3e8479f4ab385fbfc62',
    'PP-OCRv6_small_rec_onnx': 'b8f84f0b80c529de40b4fbb3544b84fa7233a513',
}


def install(root: Path):
    if verified(root):
        return
    for name, (size, digest) in _FILES.items():
        folder, filename = name.split('/')
        target = root / name
        if target.exists():
            if target.stat().st_size == size and hashlib.sha256(target.read_bytes()).hexdigest() == digest:
                continue
            raise ValueError(f'Refusing to replace an unrecognized file at {target}')
        url = f'https://huggingface.co/PaddlePaddle/{folder}/resolve/{REVISIONS[folder]}/{filename}'
        with urlopen(url, timeout=60) as response:
            data = response.read(size + 1)
        if len(data) != size or hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f'Failed integrity check for {name}')
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open('xb') as stream:
            stream.write(data)
    if not verified(root):
        raise ValueError('Incomplete OCR assets')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    install(parser.parse_args().directory.resolve())
    print('Verified all three PaddleOCR assets')
