# PDF structure edits

These worker operations create a new PDF preview. They use the engine's strict source checks, reject encrypted and signed documents, enforce output size, reopen the result and check its syntax and page count. Operations use one-based page numbers. They preserve page drawing commands. Existing active content outside a replaced outline may remain. These tools provide no sanitization guarantee.

## Accessibility properties

`pdf.repair_accessibility` accepts one or more edits.

```json
{
  "title": "Field guide",
  "language": "en-US",
  "display_document_title": true,
  "figure_alt_text": [{"figure": 2, "text": "Bar chart showing visits rising from 30 to 45."}]
}
```

This sets the document information title, catalog language and viewer title preference independently. It leaves XMP titles unchanged. Language accepts a common subset of language tags with a 2–8 letter primary subtag and optional hyphen-separated alphanumeric subtags. The caller supplies accurate alternative text. Up to 500 edits can target existing standard `/Figure` elements, numbered from one in depth-first structure-tree `/K` order. This numbering is independent of image streams and page numbers. Missing targets, duplicate targets, repeated indirect nodes and trees exceeding 20,000 visits or 64 levels fail the operation.

Run `pdf.audit_accessibility` on the result and review it with assistive technology. The operation does not invent tags, change reading order, set the marked flag or certify PDF/UA conformance.

## Bookmarks

`pdf.set_bookmarks` replaces the entire outline, including old actions, styles and nesting. Supply `{"bookmarks":[]}` to clear it.

```json
{"bookmarks":[{"title":"Part I","page":1},{"title":"Background","page":2,"level":2}]}
```

Up to 1,000 printable titles of 1–512 characters can point to internal pages. Level defaults to one, has a maximum of eight and can increase by only one step at a time. External destinations and actions are unsupported.

## Logical labels

`pdf.set_page_labels` replaces the logical labels shown by supporting readers. Supply `{"ranges":[]}` to restore the reader's default numbering. Printed page numbers are unchanged.

```json
{"ranges":[{"page":1,"style":"roman_lower"},{"page":3,"prefix":"A-","start":1}]}
```

Ranges begin on page one and increase strictly. Each continues until the next range or the last page. Styles include `decimal` (default), `roman_lower`, `roman_upper`, `alpha_lower`, `alpha_upper` and `none`. `start` defaults to 1 and is capped at 999999 for decimal and 3999 for alphabetic and Roman styles. Prefixes allow up to 64 printable characters. `none` requires a nonblank prefix and the default start.
