"""Discovery metadata for successful individual PDF read results."""
from copy import deepcopy

from .formats import MIMES


def obj(optional=(), **fields):
    return {'type': 'object', 'properties': fields, 'additionalProperties': False,
            'required': [key for key in fields if key not in optional]}


def array(items):
    return {'type': 'array', 'items': items}


def mapping(values):
    return {'type': 'object', 'additionalProperties': values}


def const(value):
    return {'const': value}


def nullable(schema):
    return {'anyOf': [schema, {'type': 'null'}]}


TEXT = {'type': 'string'}
BOOL = {'type': 'boolean'}
NUMBER = {'type': 'number'}
COUNT = {'type': 'integer', 'minimum': 0}
INDEX = {'type': 'integer', 'minimum': 1}
SHA = {'type': 'string', 'pattern': '^[0-9a-f]{64}$'}
BASE64 = {'type': 'string', 'contentEncoding': 'base64'}
BOX = array(NUMBER) | {'minItems': 4, 'maxItems': 4}
MATRIX = array(NUMBER) | {'minItems': 6, 'maxItems': 6}
ROTATION = {'enum': [0, 90, 180, 270]}
GEOMETRY = dict(page=INDEX, bbox=BOX, media_box=BOX, crop_box=BOX, rotation=ROTATION,
                pdf_to_view=MATRIX, view_to_pdf=MATRIX)
PNG = dict(width=INDEX, height=INDEX, mime_type=const('image/png'), data_base64=BASE64)
RENDER = GEOMETRY | PNG | dict(pdf_to_pixels=MATRIX, pixels_to_pdf=MATRIX)
PAGES = dict(pages=array(obj(**GEOMETRY, text=TEXT)), text=TEXT)
FONT = obj(page=INDEX, resource=TEXT, name=nullable(TEXT), subtype=TEXT, embedded=BOOL)
HIT = obj(page=INDEX, char_index=COUNT, char_count=INDEX, bboxes=array(BOX), bbox=nullable(BOX), text=TEXT)
SEARCH = dict(matches=array(HIT), found=BOOL, truncated=BOOL, scope=const('native_text'))


def element(kind, **fields):
    base = dict(page=INDEX, element_id=TEXT, type=const(kind), bbox=BOX, text=TEXT, source=const('native'),
                confidence=const(None), reading_order=nullable(INDEX), font_family=nullable(TEXT),
                font_size=nullable(NUMBER), color=nullable(TEXT))
    return base | fields


SPAN = obj(**element('span', reading_order=const(None)))
LINE = element('paragraph', reading_order=INDEX, spans=array(SPAN))
BLOCK = obj(**(LINE | {'type': {'enum': ['paragraph', 'heading', 'list_item', 'formula']}}))
CELL = obj(**element('table_cell', row=INDEX, column=INDEX, row_span=INDEX, column_span=INDEX, reading_order=INDEX))
TABLE = obj(**element('table', rows=array(array(TEXT)), cells=array(CELL), text=const(None),
                      method={'enum': ['ruled', 'aligned']}))
IMAGE = element('image', text=const(None), width=INDEX, height=INDEX)
ANNOTATION = obj(**element('annotation', bbox=nullable(BOX), subtype=TEXT))
LINK = obj(**element('link', bbox=nullable(BOX), subtype=const('Link'), uri=nullable(TEXT),
                     destination=nullable(TEXT), target_page=nullable(INDEX)))
FORM = obj(('field_type', 'value'), **element('form_field', bbox=nullable(BOX), subtype=const('Widget'),
                                              name=TEXT, field_type=TEXT, value=TEXT))
ANNOTATIONS = [ANNOTATION, LINK, FORM]
ELEMENT = {'oneOf': [BLOCK, obj(**IMAGE), TABLE, *ANNOTATIONS]}
LAYOUT = dict(pages=array(obj(**GEOMETRY, text=TEXT, elements=array(ELEMENT))))


def result(**fields):
    return obj(sha256=SHA, **fields)


def variants(*cases):
    return {'type': 'object', 'oneOf': [result(**case) for case in cases]}


def comparison(*, preview=False, excerpts=False):
    added_or_removed = obj(page=INDEX, status={'enum': ['added', 'removed']})
    fields = dict(page=INDEX, status={'enum': ['changed', 'unchanged']}, text_changed=BOOL,
                  geometry_changed=BOOL, changed_pixels=COUNT, pixel_count=INDEX,
                  before_bbox=nullable(BOX), after_bbox=nullable(BOX))
    if preview:
        fields['diff'] = obj(**PNG)
    cases = [added_or_removed]
    if excerpts:
        cases.append(obj(**(fields | dict(text_changed=const(True), first_difference=COUNT, before=TEXT, after=TEXT))))
        fields['text_changed'] = const(False)
    cases.append(obj(**fields))
    return result(identical_bytes=BOOL, other_sha256=SHA, other_page_count=INDEX, changes=array({'oneOf': cases}))


_COMPLEX = dict(page=INDEX, bbox=BOX, reading_order=INDEX, element_id=TEXT, source=const('pdfplumber'))
_COMPLEX_ITEMS = [obj(**_COMPLEX, type=const('line'), text=TEXT),
                  obj(**_COMPLEX, type=const('table'), rows=array(array(nullable(TEXT))),
                      cell_bboxes=array(array(nullable(BOX))))]
_OCR_LINE = obj(page=INDEX, bbox=BOX, reading_order=INDEX, element_id=TEXT, source=const('ocr'),
                type=const('line'), text=TEXT, confidence=NUMBER)

_CONTRACTS = {
    'pdf.get_info': ('Inspect document properties, signing indicators, forms and attachment count.',
                     result(page_count=INDEX, signed=BOOL, metadata=mapping(TEXT), pdf_version=nullable(COUNT),
                            tagged=BOOL, attachments=COUNT, form_type=COUNT)),
    'pdf.get_metadata': ('Read nonempty document metadata values.', result(metadata=mapping(TEXT))),
    'pdf.get_page_count': ('Count physical pages.', result(page_count=INDEX)),
    'pdf.get_outline': ('List up to 1,000 bookmarks with levels and resolved page numbers.',
                        result(outline=array(obj(title=TEXT, level=INDEX, page=nullable(INDEX))), truncated=BOOL)),
    'pdf.read': ('Read native text and geometry for selected pages.', result(**PAGES)),
    'pdf.read_page': ('Read native text and geometry for one page.', result(**GEOMETRY, text=TEXT)),
    'pdf.read_range': ('Read native text and geometry for an inclusive page range.', result(**PAGES)),
    'pdf.read_region': ('Read native text within a rectangle clipped to the page.',
                        result(**GEOMETRY, region=BOX, text=TEXT)),
    'pdf.search': ('Locate native text matches and their bounding boxes.', result(**SEARCH)),
    'pdf.verify_text': ('Check for native text and report matching positions.', result(**SEARCH)),
    'pdf.verify_redaction': ('Find residual native text. Absence cannot certify secure redaction.',
                             result(**SEARCH, residual_text_found=BOOL, secure_redaction_verified=const(False))),
    'pdf.get_layout': ('List native page elements in estimated reading order.', result(**LAYOUT)),
    'pdf.to_json': ('Export page geometry, native text and ordered elements as JSON.', result(**LAYOUT)),
    'pdf.to_markdown': ('Convert native text blocks and detected tables to Markdown.', result(markdown=TEXT)),
    'pdf.get_text_blocks': ('Group native glyphs into styled spans and classified lines.', result(blocks=array(BLOCK))),
    'pdf.get_fonts': ('List font resources and embedding status by page.', result(fonts=array(FONT))),
    'pdf.get_annotations': ('List annotations including links and form widgets.',
                            result(annotations=array({'oneOf': ANNOTATIONS}))),
    'pdf.get_forms': ('List form widgets and available field values.', result(forms=array(FORM))),
    'pdf.extract_links': ('List link annotations and available destinations.', result(links=array(LINK))),
    'pdf.extract_formulas': ('Find native lines resembling mathematical formulas.',
                             result(formulas=array(obj(**(LINE | dict(type=const('formula'))))))),
    'pdf.extract_images': ('List image geometry and optionally include PNG data.',
                           result(images=array({'oneOf': [obj(**IMAGE), obj(**(IMAGE | PNG))]}))),
    'pdf.extract_tables': ('Detect ruled or aligned tables and return grids or a base64 file.',
                           variants(dict(tables=array(TABLE)), dict(table_count=INDEX, data_base64=BASE64,
                                    mime_type={'enum': ['text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']}))),
    'pdf.render_page': ('Render a page to PNG with coordinate transforms.', result(**RENDER)),
    'pdf.render_region': ('Render a clipped region to PNG with coordinate transforms.', result(**RENDER)),
    'pdf.validate': ('Check PDF syntax and report when encryption prevents validation.',
                     variants(dict(valid=const(None), encrypted=const(True)), dict(valid=const(False), issues=array(TEXT)),
                              dict(valid=BOOL, page_count=COUNT, issues=array(TEXT), truncated=BOOL))),
    'pdf.compare_versions': ('Compare bytes, native text, geometry and rendered pixels.', comparison()),
    'pdf.visual_diff': ('Compare one page and highlight differing pixels in red.', comparison(preview=True)),
    'pdf.inspect_changes': ('Compare pages and include excerpts at the first text difference.', comparison(excerpts=True)),
    'pdf.check_overflow': ('Find native lines and images extending beyond page bounds.',
                           result(overflow=array({'oneOf': [BLOCK, obj(**IMAGE)]}))),
    'pdf.check_missing_fonts': ('Distinguish unembedded fonts from unresolved font references.',
                                result(unembedded_fonts=array(FONT), missing_fonts=array(obj(page=INDEX, resource=TEXT)))),
    'pdf.check_rendering': ('Render selected pages and flag uniform images.',
                            result(pages=array(obj(page=INDEX, rendered=const(True), width=INDEX, height=INDEX, uniform=BOOL)))),
    'pdf.detect_blank_pages': ('Find visually white page candidates. Hidden content may exist.',
                               result(blank_pages=array(INDEX), scope=const('visual_candidates'), pages_checked=INDEX)),
    'pdf.get_page_labels': ('Read page labels with physical page numbers as fallback.',
                            result(pages=array(obj(page=INDEX, label=TEXT)))),
    'pdf.extract_complex': ('Extract ruled tables and column-ordered native text on one page or region.',
                            obj(page=INDEX, bbox=BOX, engine=const('pdfplumber'), elements=array({'oneOf': _COMPLEX_ITEMS}))),
    'pdf.ocr_pages': ('Review OCR on 1–8 selected pages, skipping existing text.',
                      obj(pages=array(obj(page=INDEX, text=TEXT,
                                          status={'enum': ['existing_text', 'no_text', 'recognized']})))),
    'pdf.ocr': ('Recognize horizontal Latin text locally on one displayed page or region.',
                obj(page=INDEX, bbox=BOX, rotation=ROTATION, engine=const('PP-OCRv6_small'), text=TEXT, elements=array(_OCR_LINE))),
    'pdf.list_attachments': ('List embedded file metadata. Names and sizes are untrusted declarations.',
                             result(attachments=array(obj(name=TEXT, mime_type=TEXT, declared_bytes=nullable(COUNT),
                                                          encoded_bytes=nullable(COUNT))), count=COUNT, truncated=BOOL)),
    'pdf.audit_hidden_content': ('Count hidden content and action indicators. Cannot certify safety.',
                                 result(indicators=mapping(INDEX), actions=mapping(INDEX), safety_verified=const(False))),
    'pdf.audit_accessibility': ('Check accessibility indicators. PDF/UA requires manual review.',
                                result(checks=obj(document_info_title=BOOL, language=BOOL, marked=BOOL, structure_tree=BOOL),
                                       figures=COUNT, figures_without_alt=COUNT, image_streams=COUNT,
                                       conformance_verified=const(False), manual_review_required=const(True))),
    'pdf.audit_space_usage': ('Estimate storage by category from declared encoded stream lengths.',
                              result(file_bytes=INDEX, stream_bytes=COUNT, remaining_bytes=COUNT,
                                     categories=mapping(obj(streams=INDEX, encoded_bytes=COUNT)))),
}

for _ext, _description in {
    'rtf': 'Export native text as escaped Unicode RTF with page breaks.',
    'docx': 'Export editable native text with page breaks to DOCX. No OCR or layout reconstruction.',
    'pptx': 'Export one rendered page per PPTX slide. Text is rasterized.',
    'epub': 'Export native text to EPUB 3 with page navigation. No OCR.',
    'html': 'Export native text to static HTML without scripts, links or external assets.',
}.items():
    _CONTRACTS[f'pdf.to_{_ext}'] = (_description, result(filename=const(f'document.{_ext}'),
                                                       mime=const(MIMES[_ext]), base64=BASE64))


_CONTRACTS['pdf.export'] = (
    'Export editable text to DOCX, EPUB, HTML or RTF, or rendered slides to PPTX.',
    {'type': 'object', 'oneOf': [result(filename=const(f'document.{ext}'), mime=const(mime), base64=BASE64)
                                 for ext, mime in MIMES.items()]},
)


def describe(name: str) -> tuple[str, dict]:
    """Return an independent schema without granting execution or registering a tool."""
    if name in {'pdf.verify_signatures', 'pdf.validate_pdfa', 'pdf.extract_odl', 'pdf.extract_docling'}:
        from . import archival, docling_adapter, odl, signatures
        for adapter in (archival, docling_adapter, odl, signatures):
            if name in adapter.CONTRACTS:
                return deepcopy(adapter.CONTRACTS[name])
        raise KeyError(name)
    if name == 'pdf.review_summary':
        from .review import describe as describe_review
        return describe_review(name)
    if name == 'pdf.measure':
        from .measure import describe as describe_measure
        return describe_measure(name)
    if name == 'pdf.export_form_data':
        from .form_exchange import describe as describe_form
        return describe_form(name)
    if name == 'pdf.list_elements':
        from .object_edit import describe as describe_elements
        return describe_elements(name)
    description, schema = _CONTRACTS.get(name, ('PDF operation.', {'type': 'object'}))
    return description, deepcopy(schema)
