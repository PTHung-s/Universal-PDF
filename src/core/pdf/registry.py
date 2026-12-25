"""The capability list and execution allowlist have one source of truth."""
from dataclasses import dataclass
from functools import lru_cache
from importlib import import_module
from typing import Callable

from pydantic import BaseModel

from .contracts import describe


WRITE_DESCRIPTIONS = {
    'pdf.add_page': 'Insert one blank page at a one-based position or append by default.',
    'pdf.delete_pages': 'Omit selected pages, retaining at least one page.',
    'pdf.duplicate_pages': 'Duplicate each selected unannotated page immediately after its original.',
    'pdf.reorder_pages': 'Provide every page number exactly once in the desired order.',
    'pdf.extract_pages': 'Create one PDF containing only the selected pages in the given order.',
    'pdf.split': 'Produce one part per call. Select pages in output order against the same source.',
    'pdf.resize_pages': 'Fit and center unannotated pages proportionally inside new page dimensions.',
    'pdf.highlight': 'Add a translucent text highlight over a box in unrotated PDF points.',
    'pdf.add_annotation': 'Add a markup, shape, note or ink annotation to a page region.',
    'pdf.update_annotation': 'Replace an editable annotation at its current page index. Refresh after edits.',
    'pdf.delete_annotation': 'Remove an editable annotation by page and current index.',
    'pdf.fill_form': 'Set supported text, choice or button fields by AcroForm name.',
    'pdf.flatten_form': 'Bake field appearances into the pages. Requires valid appearances and no other annotations.',
    'pdf.remove_metadata': 'Clear document metadata. Visible content and earlier versions may retain private data.',
    'pdf.encrypt': 'Download an AES-256 protected copy as a standalone export.',
    'pdf.decrypt': 'Prepare an unencrypted copy with the owner password before upload.',
    'pdf.compress': 'Recompress PDF streams. Output size may increase.',
    'pdf.optimize': 'Rewrite the PDF with structural compression. Size savings vary.',
    'pdf.linearize': 'Rewrite the PDF for progressive reading over range-capable transports.',
    'pdf.repair': 'Attempt structural recovery before upload and check the resulting PDF.',
    'pdf.insert_text': 'Draw new text at the supplied page coordinates without replacing underlying content.',
    'pdf.insert_image': 'Draw the supplied image in a page region as new content.',
    'pdf.insert_link': 'Add a web link annotation over a page region.',
    'pdf.add_watermark': 'Draw a text watermark on selected pages.',
    'pdf.add_page_numbers': 'Draw page numbers as new content on selected pages.',
    'pdf.replace_text': 'Rewrite a unique or explicitly selected substring within its original width.',
    'pdf.transform_content': 'Transform page content as a whole. This does not select individual objects.',
}


@dataclass(frozen=True)
class Tool:
    model: type[BaseModel]
    execute: Callable
    mutating: bool

    def describe(self, name: str) -> dict:
        schema = self.model.model_json_schema()
        if self.mutating:
            description = schema.get('description') or WRITE_DESCRIPTIONS[name]
            output = {'type': 'string', 'format': 'binary', 'contentMediaType': 'application/pdf'}
        else:
            description, output = describe(name)
        return {
            'name': name, 'mutating': self.mutating,
            'description': description,
            'input_schema': schema,
            'output_schema': output,
        }


@lru_cache(maxsize=1)
def tools() -> dict[str, Tool]:
    result = {}
    for module, attr, write in [('reading', 'SCHEMAS', False), ('formats', 'SCHEMAS', False), ('engine', 'SCHEMAS', True),
                                ('archival', 'SCHEMAS', False), ('archival', 'WRITE_SCHEMAS', True),
                                ('signatures', 'SCHEMAS', False), ('docling_adapter', 'SCHEMAS', False),
                                ('odl', 'SCHEMAS', False), ('box', 'SCHEMAS', True), ('inspection', 'SCHEMAS', False),
                                ('object_edit', 'SCHEMAS', True), ('object_edit', 'READ_SCHEMAS', False),
                                ('structure_edit', 'SCHEMAS', True), ('form_edit', 'SCHEMAS', True), ('intelligence', 'SCHEMAS', False),
                                ('intelligence', 'WRITE_SCHEMAS', True),
                                ('review', 'READ_SCHEMAS', False), ('review', 'SCHEMAS', True),
                                ('measure', 'READ_SCHEMAS', False), ('measure', 'SCHEMAS', True),
                                ('form_exchange', 'READ_SCHEMAS', False), ('form_exchange', 'SCHEMAS', True)]:
        adapter = import_module(f'core.pdf.{module}')
        for name, model in getattr(adapter, attr).items():
            if name in result or not name.startswith('pdf.'):
                raise RuntimeError(f'Invalid PDF registration {name}')
            result[name] = Tool(model, adapter.execute, write)
    return result


def validate(name: str, params: dict, *, write: bool) -> Tool:
    tool = tools().get(name)
    if tool is None or tool.mutating != write:
        raise ValueError('unsupported_operation')
    tool.model.model_validate(params)
    return tool
