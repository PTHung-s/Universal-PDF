# Calibrated PDF measurements

`pdf.measure` returns one measurement plus a one-row CSV report. `pdf.mark_measurement` takes identical parameters and creates a preview PDF with a printable ink annotation, path and value label. The normal revision and approval flow applies to markup.

```json
{
  "page": 1,
  "kind": "distance",
  "points": [[36, 72], [108, 72]],
  "unit": "mm",
  "scale": 50,
  "snap_grid": 1
}
```

For a page whose visible lower-left corner is `[0, 0]`, the example measures 72 PDF points. One paper inch at 1:50 represents 1270 mm. The scale is the ratio of real length to paper length. To calibrate against a known dimension, first measure it at scale 1 in the desired unit, then divide the known length by that reading. Use this ratio for further requests on the same drawing. Check it against a second known dimension if the source may have been stretched or printed to fit.

## Inputs and interpretation

- `page` is one-based. `points` are absolute, unrotated PDF coordinates in points, with y increasing upward. Use `view_to_pdf` when mapping screen coordinates. The visible origin can be offset from zero.
- `distance` takes two endpoints. `perimeter` and `area` take a simple polygon with at least three distinct vertices in boundary order. The polygon closes automatically. The maximum is 256 input points. Duplicate vertices, crossings and zero-area shapes fail validation.
- `snap_grid` optionally rounds each axis to its nearest grid step in PDF points from the visible lower-left corner. Half steps round upward. Both input and snapped points must be visible. Coordinates are resolved to one millionth of a point before geometry checks. The grid does not detect drawing edges.
- `unit` defaults to `pt`. Other options are `in`, `ft`, `mm`, `cm` and `m`. `scale` defaults to 1 and ranges from 0.000001 to 1000000000. Area applies the squared scale and unit conversion. Pages with nonstandard `/UserUnit` are rejected.

## Results

The report includes the source SHA-256, page, kind, resolved points, scale, grid spacing, raw value and unit (`pt` or `pt^2`), and calibrated value and unit. Decode `data_base64` as UTF-8 CSV with `mime_type` equal to `text/csv`. The `points` column contains a JSON array. Use the numeric report for calculations. The visible label rounds to eight significant digits.

Markup preserves the existing page contents and other annotations. It uses a custom vector appearance with an upright label. A viewer which regenerates ink appearances may omit the label. The saved measurement is static, so recalculate it after edits to a drawing. Signed PDFs may be measured but cannot be marked. Very small pages may have insufficient room for a label. Inspect the preview for overlap before committing.
