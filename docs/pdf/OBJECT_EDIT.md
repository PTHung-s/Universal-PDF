# Editing existing image placements

Call `pdf.list_elements` with `{"page": 1}` on the revision to edit. It returns `page`, `sha256` and `elements`. Each entry has `type` equal to `image`, an opaque `element_id`, and a `bbox` ordered as `[left, bottom, right, top]` in unrotated absolute PDF points. Use the page's `pdf_to_view` and `view_to_pdf` matrices when translating screen coordinates. The crop origin may be nonzero.

The ID binds the source bytes, page and exact placement. Repeated uses of one image have separate IDs. After a revision changes, list the elements again before the next edit. IDs from layout extraction are separate. A stale ID fails the edit.

| Edit | Parameters in addition to `page` and `element_id` | Effect |
| --- | --- | --- |
| `pdf.move_element` | `dx`, `dy` | Translate in PDF points. Positive values move right and up before page rotation. |
| `pdf.resize_element` | `width`, `height` | Set each dimension to 3–14400 points, preserving the lower-left corner. Supply proportional dimensions to preserve aspect ratio. |
| `pdf.remove_content` | None | Remove this drawing instruction. The image resource remains available in the file. |

Use the normal preview and approval flow. Check for overlaps or exposed underlying graphics in the rendered result. For sensitive content use the dedicated redaction workflow. Removing a placement does **not** erase its data.

## Supported scope

Only top-level `q width 0 0 height x y cm /Name Do Q` sequences drawing a normal image XObject are listed. Dimensions must be positive and the entire placement must fit within the intersection of the media and crop boxes before and after the edit. Ordinary page rotation is supported. Ancestor transforms, clipping, graphics state changes, marked content, nested forms, masked stencils, optional content, skewed, flipped and rotated image matrices are outside this scope. Pages containing inline images or unbalanced graphics state may fail inspection. The scanner accepts up to 8 MiB of decoded page content, 100,000 significant tokens and 1,000 placements. Signed, certified and encrypted documents use the same rejection rules as the rewrite engine.

The worker uses qpdf tokens to identify exact byte ranges. It replaces only the selected page’s contents reference, preserving other pages that share streams or images, then reopens and checks the PDF. A focused test suite exercises rendering, text preservation, crop offsets, page rotation, repeated draws, stale IDs and rejection of ambiguous placements.
