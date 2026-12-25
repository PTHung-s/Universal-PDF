"""Single-job interpreter. Never deserialize Python objects across the process boundary."""
import contextlib
import io
import json
from pathlib import Path
import sys


def configure():
    if sys.platform.startswith('linux'):
        import resource
        for key, limit in [(resource.RLIMIT_CPU, 45), (resource.RLIMIT_AS, 1536 << 20),
                           (resource.RLIMIT_FSIZE, 64 << 20), (resource.RLIMIT_CORE, 0)]:
            _, hard = resource.getrlimit(key)
            bound = limit if hard == -1 else min(hard, limit)
            resource.setrlimit(key, (bound, bound))
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))


def inspect(data: bytes) -> dict:
    import pikepdf
    from core.pdf import MAX_BYTES, MAX_PAGES
    if not data.startswith(b'%PDF-') or len(data) > MAX_BYTES:
        raise ValueError('invalid_pdf')
    try:
        with pikepdf.open(io.BytesIO(data), attempt_recovery=False) as pdf:
            if pdf.is_encrypted:
                raise ValueError('encrypted_pdf')
            count = len(pdf.pages)
            if not 1 <= count <= MAX_PAGES:
                raise ValueError('page_limit')
            # Do not interpret actions, attachments or user strings in preflight.
            signed = any(isinstance(obj, pikepdf.Dictionary) and '/ByteRange' in obj for obj in pdf.objects)
            return {'page_count': count, 'signed': signed}
    except pikepdf.PasswordError as exc:
        raise ValueError('encrypted_pdf') from exc


def index_pages(data, commands):
    """Keep geometry and text together, without transferring full span graphs."""
    from core.pdf import reading, intelligence
    info = inspect(data)
    pages = []
    from core.pdf.retrieval import chunks
    models = None
    if 'pdf.ocr' in intelligence.SCHEMAS:
        from core.pdf.intel_ocr import Models
        from core.pdf.intelligence_hybrid import index_blocks
        models = Models(intelligence._ROOT)
    for command in commands:
        params = command['params']
        if command['operation'] != 'pdf.get_text_blocks' or not params.get('page'):
            raise ValueError('unsupported_operation')
        blocks = reading.execute(data, 'pdf.get_text_blocks', params)['blocks']
        source = 'native'
        if models is not None:
            blocks, source = index_blocks(data, models, params['page'], blocks)
        pages.append({'page': params['page'], 'chunks': chunks(blocks), 'source': source})
    return {'signed': info['signed'], 'pages': pages}


def context(data, commands):
    from core.pdf.retrieval import select
    result = index_pages(data, commands)
    return {**result, 'pages': select(result['pages'])}


def process(job, data):
    if job['kind'] == 'index':
        return index_pages(data, job['commands'])
    if job['kind'] == 'inspect':
        return inspect(data)
    if job['kind'] == 'context':
        return context(data, job['commands'])
    from core.pdf.registry import validate
    from core.pdf import MAX_BYTES
    if job['kind'] == 'compare':
        from types import SimpleNamespace
        from core.pdf.read_verify import compare_bytes, pdfium
        command, = job['commands']
        offset = command['params']['offset']
        if not 0 < offset <= MAX_BYTES or not 0 < len(data) - offset <= MAX_BYTES:
            raise ValueError('invalid_pdf')
        before, after = data[:offset], data[offset:]
        inspect(before)
        options = SimpleNamespace(page=command['params']['page'], scale=1)
        with pdfium.PdfDocument(before) as doc:
            return compare_bytes(before, doc, after, options, 'visual_diff')
    write = job['kind'] == 'preview'
    if write and any(c['operation'] == 'pdf.convert_pdfa' for c in job['commands'][:-1]):
        raise ValueError('pdfa_must_be_last')
    if write and job['commands'][0]['operation'] not in {'pdf.create', 'pdf.repair', 'pdf.decrypt'}:
        if inspect(data)['signed']:
            raise ValueError('signed_document')
    results = []
    for item in job['commands']:
        name, params = item['operation'], item['params']
        tool = validate(name, params, write=write)
        value = tool.execute(data, name, params)
        if write:
            if not isinstance(value, bytes) or not value.startswith(b'%PDF-') or len(value) > MAX_BYTES:
                raise ValueError('output_limit')
            data = value
        else:
            results.append(value)
    if write:
        try:
            inspect(data)
        except ValueError as exc:
            # Encrypted exports are download-only. Never store their credentials.
            if str(exc) != 'encrypted_pdf':
                raise
        return data
    return results[0] if len(results) == 1 else results


def main():
    configure()
    from core.pdf import MAX_BYTES
    try:
        with contextlib.redirect_stdout(sys.stderr):
            job = json.loads(sys.stdin.buffer.readline(5 << 20))
            data = sys.stdin.buffer.read(MAX_BYTES * (2 if job['kind'] == 'compare' else 1) + 1)
            result = process(job, data)
            if isinstance(result, bytes):
                output = b'P' + result
            else:
                payload = json.dumps(result, ensure_ascii=False, allow_nan=False).encode()
                if len(payload) > 16 << 20:
                    raise ValueError('output_limit')
                output = b'J' + payload
    except Exception as exc:
        allowed = {'pdfa_must_be_last', 'pdfa_validation_failed', 'pdfa_unavailable', 'signed_document', 'encrypted_pdf', 'page_limit', 'invalid_pdf', 'output_limit', 'unsupported_operation'}
        code = str(exc) if isinstance(exc, ValueError) and str(exc) in allowed else 'pdf_processing_failed'
        output = b'E' + code.encode()
    sys.stdout.buffer.write(output)


if __name__ == '__main__':
    main()
