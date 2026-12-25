"""Bounded, private PDFBox worker. No runtime downloads or document paths."""
from __future__ import annotations

import atexit
import base64
import hashlib
import json
import os
import shutil
import struct
import subprocess
import threading
import unicodedata
from pathlib import Path
from typing import Annotated, Self

from pydantic import BaseModel, Field, HttpUrl, field_validator, model_validator

from . import MAX_BYTES, MAX_PAGES
from .engine_models import Box, Coordinate, PageNumber, Params

_BUILD = Path(__file__).resolve().parents[3] / "pdfbox" / "build"
_LIMIT = MAX_BYTES
_TIMEOUT = 20
_Page = PageNumber
_Point = Coordinate
_Line = Annotated[str, Field(min_length=1, max_length=2048)]


class _Params(Params):

    @field_validator("text", "old_text", "new_text", "prefix", check_fields=False)
    @classmethod
    def line(cls, value: str) -> str:
        if not value.isprintable() or (value and not value.strip()):
            raise ValueError("Expected one printable line")
        return unicodedata.normalize("NFC", value)


class _Placed(_Params):
    page: _Page
    bbox: Box


class _Style(_Params):
    font_size: float = Field(default=12, ge=1, le=500)
    color: str = Field(default="#000000", pattern=r"^#[a-fA-F0-9]{6}$")


class InsertText(_Placed, _Style):
    text: _Line


class InsertImage(_Placed):
    image_base64: str = Field(min_length=12, max_length=8 << 20)

    @field_validator("image_base64")
    @classmethod
    def image(cls, value: str) -> str:
        if not base64.b64decode(value, validate=True).startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff")):
            raise ValueError("Expected PNG or JPEG")
        return value


class InsertLink(_Placed):
    url: HttpUrl | None = None
    target_page: _Page | None = None

    @model_validator(mode="after")
    def destination(self) -> Self:
        if (self.url is None) == (self.target_page is None) or (self.url and (self.url.username or self.url.password)):
            raise ValueError("Specify one HTTP(S) URL without credentials or target_page")
        return self


class _Pages(_Style):
    pages: list[_Page] | None = Field(default=None, min_length=1, max_length=MAX_PAGES)
    bbox: Box | None = None

    @field_validator("pages")
    @classmethod
    def unique(cls, value):
        if value and len(set(value)) != len(value):
            raise ValueError("Duplicate page")
        return value


class Watermark(_Pages):
    text: _Line
    font_size: float = Field(default=36, ge=1, le=500)
    opacity: float = Field(default=0.25, gt=0, le=1)


class PageNumbers(_Pages):
    start: int = Field(default=1, ge=0, le=1000000)
    prefix: str = Field(default="", max_length=64)


class ReplaceText(_Params):
    page: _Page
    old_text: _Line
    new_text: _Line
    occurrence: int | None = Field(default=None, ge=1, le=1_000_000,
                                   description="1-based match in page stream order. Omit for unique text.")


class TransformContent(_Params):
    page: _Page
    scale: float = Field(default=1, ge=0.01, le=100)
    dx: _Point = 0
    dy: _Point = 0


def _command() -> list[str]:
    java = shutil.which("java")
    if not java:
        return []
    try:
        release = Path(java).resolve().parents[1] / "release"
        if release.exists():
            version = next(line for line in release.read_text().splitlines() if line.startswith('JAVA_VERSION="'))
            if int(version.split('"')[1].split('.')[0]) < 17:
                return []
        files = json.loads((_BUILD / "installed.json").read_text("ascii"))
        if not {"Engine.class", "Engine.java", "NotoSans-Regular.ttf"} <= files.keys():
            return []
        for name, digest in files.items():
            if Path(name).name != name or os.pathsep in name:
                return []
            path = (_BUILD.parent if name == "Engine.java" else _BUILD) / name
            if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
                return []
        cp = os.pathsep.join([".", *(name for name in files if name.endswith(".jar"))])
        return [
            java, "-Xmx384m", "-XX:+UseSerialGC", "-XX:-UsePerfData", "-XX:CompressedClassSpaceSize=64m",
            "-XX:ReservedCodeCacheSize=64m", "-XX:+ExitOnOutOfMemoryError", "-Djava.awt.headless=true",
            "-Dpdfbox.fontcache=.", "-cp", cp, "Engine",
        ]
    except (OSError, ValueError, TypeError, AttributeError, StopIteration, IndexError):
        return []


_COMMAND = _command()
SCHEMAS: dict[str, type[BaseModel]] = {
    "pdf.insert_text": InsertText,
    "pdf.insert_image": InsertImage,
    "pdf.insert_link": InsertLink,
    "pdf.add_watermark": Watermark,
    "pdf.add_page_numbers": PageNumbers,
    "pdf.replace_text": ReplaceText,
    "pdf.transform_content": TransformContent,
} if _COMMAND else {}

_lock = threading.Lock()
_worker: subprocess.Popen | None = None


def _stop():
    global _worker
    if _worker is not None:
        proc, _worker = _worker, None
        proc.kill()
        proc.wait(timeout=3)
        proc.stdin.close()
        proc.stdout.close()


atexit.register(_stop)


def _after_fork():
    global _worker, _lock
    _worker = None
    _lock = threading.Lock()


if hasattr(os, "register_at_fork"):
    os.register_at_fork(after_in_child=_after_fork)


def _frame(value: bytes) -> bytes:
    return struct.pack(">I", len(value)) + value


def _exchange(data: bytes, fields: dict) -> bytes:
    global _worker
    if _worker is None or _worker.poll() is not None:
        _stop()
        env = {k: os.environ[k] for k in ("SYSTEMROOT", "WINDIR", "LANG", "PATH") if k in os.environ}
        _worker = subprocess.Popen(_COMMAND, cwd=_BUILD, env=env, stdin=subprocess.PIPE,
                                   stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    proc = _worker
    timer = threading.Timer(_TIMEOUT, proc.kill)
    timer.daemon = True
    timer.start()
    try:
        proc.stdin.write(struct.pack(">I", len(fields)))
        for key, value in fields.items():
            proc.stdin.write(_frame(key.encode()) + _frame(str(value).encode()))
        proc.stdin.write(struct.pack(">I", len(data)))
        proc.stdin.write(data)
        proc.stdin.flush()
        status, size = struct.unpack(">BI", proc.stdout.read(5))
        if status > 1 or not 0 < size <= (256 if status else _LIMIT):
            raise OSError("Invalid reply")
        result = proc.stdout.read(size)
        if len(result) != size:
            raise OSError("Incomplete reply")
    except (OSError, struct.error) as exc:
        _stop()
        raise RuntimeError("PDFBox worker timed out or stopped") from exc
    finally:
        timer.cancel()
    if status:
        raise ValueError(result.decode("ascii"))
    return result


def execute(data: bytes, operation: str, params: dict) -> bytes:
    """Return a new PDF for a registered edit."""
    if operation not in SCHEMAS:
        raise ValueError("Unknown or unavailable PDFBox operation")
    if not isinstance(data, bytes) or len(data) > _LIMIT or not data.startswith(b"%PDF-"):
        raise ValueError("Expected PDF bytes up to 32 MiB")
    fields = SCHEMAS[operation].model_validate(params).model_dump(mode="json", exclude_none=True)
    if "bbox" in fields:
        fields.update(zip(("x0", "y0", "x1", "y1"), fields.pop("bbox"), strict=True))
    if "pages" in fields:
        fields["pages"] = ",".join(map(str, fields["pages"]))
    return _request(data, operation, fields)


def inspect_signatures(data: bytes) -> dict:
    """Read signature fields and byte ranges without asserting cryptographic validity."""
    if not _COMMAND or not isinstance(data, bytes) or len(data) > _LIMIT or not data.startswith(b"%PDF-"):
        raise ValueError("Unavailable engine or invalid PDF")
    return json.loads(_request(data, "pdf.inspect_signatures", {}))


def _request(data: bytes, operation: str, fields: dict) -> bytes:
    fields["operation"] = operation
    if not _lock.acquire(timeout=_TIMEOUT):
        raise TimeoutError("PDFBox busy")
    try:
        return _exchange(data, fields)
    finally:
        _lock.release()
