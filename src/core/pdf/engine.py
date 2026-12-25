"""Byte-only PDF transformations for the isolated PDF worker."""

from base64 import b64decode
from contextlib import contextmanager
from io import BytesIO

import pikepdf as q
from pydantic import BaseModel

from . import MAX_BYTES, engine_models as m
from .engine_interactive import annotate, forms
from .engine_raster import check_box, reconstruct, visible

SCHEMAS: dict[str, type[BaseModel]] = {
    'pdf.create': m.Create,
    'pdf.add_page': m.AddPage,
    'pdf.delete_pages': m.Pages,
    'pdf.duplicate_pages': m.Pages,
    'pdf.reorder_pages': m.Pages,
    'pdf.extract_pages': m.Pages,
    'pdf.split': m.Pages,
    'pdf.rotate_pages': m.Rotate,
    'pdf.crop_pages': m.Crop,
    'pdf.resize_pages': m.Resize,
    'pdf.merge': m.Merge,
    'pdf.highlight': m.Highlight,
    'pdf.add_annotation': m.Annotation,
    'pdf.update_annotation': m.UpdateAnnotation,
    'pdf.delete_annotation': m.DeleteAnnotation,
    'pdf.fill_form': m.Fill,
    'pdf.flatten_form': m.Params,
    'pdf.redact': m.Redact,
    'pdf.sanitize': m.Sanitize,
    'pdf.remove_metadata': m.Params,
    'pdf.encrypt': m.Password,
    'pdf.decrypt': m.Password,
    'pdf.compress': m.Params,
    'pdf.optimize': m.Params,
    'pdf.linearize': m.Params,
    'pdf.repair': m.Params,
}


def _count(n):
    if not 1 <= n <= m.MAX_PAGES:
        raise ValueError('invalid page count')


@contextmanager
def _source(data, *, password='', repair=False):
    if not isinstance(data, bytes) or not data.startswith(b'%PDF-') or len(data) > MAX_BYTES:
        raise ValueError('invalid PDF input or size')
    with q.Pdf.open(BytesIO(data), password=password, attempt_recovery=repair) as pdf:
        if pdf.is_encrypted:
            if not password or not pdf.owner_password_matched:
                raise ValueError('explicit owner decryption required')
        elif password:
            raise ValueError('document is not encrypted')
        _count(len(pdf.pages))
        if '/Perms' in pdf.Root or any(
            isinstance(obj, q.Dictionary) and (
                '/ByteRange' in obj or obj.get('/Type') in (q.Name.Sig, q.Name.DocTimeStamp)
                or (obj.get('/FT') == q.Name.Sig and '/V' in obj)
            ) for obj in pdf.objects
        ):
            raise ValueError('signed or certified PDF cannot be rewritten')
        yield pdf


def _save(pdf, **options):
    output = BytesIO()
    pdf.save(output, **options)
    return output.getvalue()


def _resize(page, p):
    left, bottom, right, top = visible(page)
    if page.get('/Annots'):
        raise ValueError('resize requires a page without annotations')
    width, height = right - left, top - bottom
    scale = min(p.width / width, p.height / height)
    dx = (p.width - width * scale) / 2 - left * scale
    dy = (p.height - height * scale) / 2 - bottom * scale
    # Clip to the old crop so letterboxing cannot reveal previously hidden content.
    prefix = (f'q {scale:.10f} 0 0 {scale:.10f} {dx:.10f} {dy:.10f} cm '
              f'{left:.10f} {bottom:.10f} {width:.10f} {height:.10f} re W n\n')
    page.contents_add(prefix.encode(), prepend=True)
    page.contents_add(b'\nQ')
    page.obj.MediaBox = page.obj.CropBox = [0, 0, p.width, p.height]
    for key in ('/TrimBox', '/ArtBox', '/BleedBox'):
        if key in page.obj:
            del page.obj[key]


def _pages(pdf, op, p):
    n = len(pdf.pages)
    if max(p.pages) > n:
        raise ValueError('page out of range')
    indices = [v-1 for v in p.pages]
    if op in ('pdf.delete_pages', 'pdf.extract_pages', 'pdf.split'):
        if op == 'pdf.delete_pages':
            drop = set(indices)
            indices = [i for i in range(n) if i not in drop]
        _count(len(indices))
        with q.Pdf.new() as result:
            result.add_pages_from(pdf, pages=indices)
            return _save(result, min_version=pdf.pdf_version)
    if op == 'pdf.reorder_pages':
        if len(indices) != n:
            raise ValueError('expected a permutation of all pages')
        pages = list(pdf.pages)
        del pdf.pages[:]
        pdf.pages.extend([pages[i] for i in indices])
    elif op == 'pdf.duplicate_pages':
        _count(n + len(indices))
        for i in sorted(indices, reverse=True):
            if pdf.pages[i].get('/Annots'):
                raise ValueError('duplicate requires a page without annotations')
            pdf.pages.insert(i + 1, pdf.pages[i])
    else:
        for i in indices:
            page = pdf.pages[i]
            if isinstance(p, m.Rotate):
                page.rotate(p.degrees % 360, relative=True)
            elif isinstance(p, m.Crop):
                check_box(page, p.bbox)
                page.obj.CropBox = p.bbox
            elif isinstance(p, m.Resize):
                _resize(page, p)
            else:
                raise ValueError('unknown page operation')
    return _save(pdf)


def _transform(pdf, op, p):
    options = {}
    if isinstance(p, m.Pages):
        return _pages(pdf, op, p)
    if isinstance(p, m.AddPage):
        n = len(pdf.pages)
        _count(n + 1)
        if p.position and p.position > n + 1:
            raise ValueError('position out of range')
        blank = pdf.add_blank_page(page_size=(p.width, p.height))
        if p.position and p.position <= n:
            del pdf.pages[-1]
            pdf.pages.insert(p.position-1, blank)
    elif isinstance(p, m.Merge):
        version = pdf.pdf_version
        for encoded in p.documents:
            with _source(b64decode(encoded, validate=True)) as other:
                _count(len(pdf.pages) + len(other.pages))
                pdf.add_pages_from(other)
                version = max(version, other.pdf_version)
        options['min_version'] = version
    elif isinstance(p, (m.Highlight, m.DeleteAnnotation)):
        annotate(pdf, p)
        options['min_version'] = '1.6'
    elif op in ('pdf.fill_form', 'pdf.flatten_form'):
        forms(pdf, p)
    elif op in ('pdf.redact', 'pdf.sanitize'):
        return reconstruct(pdf, p.regions if isinstance(p, m.Redact) else [])
    elif op == 'pdf.remove_metadata':
        if '/Info' in pdf.trailer:
            del pdf.trailer.Info
        for obj in pdf.objects:
            if isinstance(obj, (q.Dictionary, q.Stream)) and '/Metadata' in obj:
                del obj['/Metadata']
    elif op == 'pdf.encrypt':
        secret = p.password.get_secret_value()
        options['encryption'] = q.Encryption(owner=secret, user=secret, R=6, aes=True)
    elif op in ('pdf.optimize', 'pdf.compress'):
        pdf.remove_unreferenced_resources()
        options.update(recompress_flate=True, object_stream_mode=q.ObjectStreamMode.generate)
    elif op == 'pdf.linearize':
        options['linearize'] = True
    elif op not in ('pdf.repair', 'pdf.decrypt'):
        raise ValueError('unknown operation')
    return _save(pdf, **options)


def execute(data: bytes, operation: str, params: dict) -> bytes:
    """Validate a single operation, rewrite in memory and strictly reopen its output."""
    if not isinstance(operation, str) or operation not in SCHEMAS or not isinstance(params, dict):
        raise ValueError('invalid operation or parameters')
    p = SCHEMAS[operation].model_validate(params)
    try:
        if operation == 'pdf.create':
            if data != b'':
                raise ValueError('creation requires empty input')
            with q.Pdf.new() as pdf:
                for _ in range(p.count):
                    pdf.add_blank_page(page_size=(p.width, p.height))
                result = _save(pdf)
        else:
            password = p.password.get_secret_value() if operation == 'pdf.decrypt' else ''
            with _source(data, password=password, repair=operation == 'pdf.repair') as pdf:
                result = _transform(pdf, operation, p)
        if len(result) > MAX_BYTES:
            raise ValueError('output too large')
        encrypted = operation == 'pdf.encrypt'
        password = p.password.get_secret_value() if encrypted else ''
        with q.Pdf.open(BytesIO(result), password=password, attempt_recovery=False) as check:
            _count(len(check.pages))
            if check.is_encrypted != encrypted or check.check_pdf_syntax():
                raise ValueError('PDF output validation failed')
            if operation == 'pdf.linearize' and not (check.is_linearized and check.check_linearization()):
                raise ValueError('linearization failed')
        return result
    except q.PasswordError:
        raise ValueError('valid owner password required') from None
    except (q.PdfError, RuntimeError, IndexError, KeyError, TypeError, AttributeError, OverflowError) as exc:
        raise ValueError('invalid or unsupported PDF transformation') from exc
