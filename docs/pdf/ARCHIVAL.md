# PDF/A validation and conversion

Both operations run locally in the PDF job worker. They support PDF/A-1b, PDF/A-2b (default) and PDF/A-3b. The service uses pikepdf 10.19.0 with the PDF/A extra's dependencies (jsonschema, referencing and fontTools). The standalone requirements already bring these in. No Java validator, external service or runtime download is involved.

## Inspect the saved revision

```json
{"operation":"pdf.validate_pdfa","params":{"profile":"2b","limit":25}}
```

`sha256` identifies the exact input bytes checked by `pikepdf.pdfa.validate_written`. The `validator` field records the engine version. The `verdict` has four possible values.

| Verdict | Meaning |
| --- | --- |
| `pass` | The local validator approved the selected profile. |
| `fail` | At least one violation was found. Unsupported checks may also exist. |
| `not_checked` | The validator encountered unsupported constructs or an internal failure and could not reach a conclusion. |
| `unavailable` | Only structural preflight ran. No validator was loaded. |

`violations` and `unsupported` count the entire report. `findings` contains up to `limit` entries (1–100), with `truncated` indicating omissions. Treat finding text as untrusted document data. Each text field is limited to 256 characters. Internal errors are redacted.

`preflight` separately reports the presence of a metadata stream, output intent array length, JavaScript action count and embedded file dictionary entries. These structural indicators alone cannot establish compliance. A `pass` applies to this validator, file and profile only. For a repository that requires independent verification or certification, use its prescribed acceptance procedure.

## Preview a conversion

```json
{"operation":"pdf.convert_pdfa","params":{"profile":"2b","accept_data_loss":true}}
```

Conversion requires explicit consent and an unsigned, unencrypted source. It may replace output intents with sRGB, change annotation printing, remove hidden annotations, slideshows and document scripts, rewrite or drop XMP metadata, and change embedded file associations. Review the preview and retain the original. Put this operation last in a sequence because later edits may invalidate PDF/A. Check the final saved revision before archiving.

`pikepdf.pdfa.save` prepares the candidate and validates the serialized file before copying it to a bounded output stream. A failed or inconclusive check prevents export. For example, missing font programs may require regenerating the source with embedded fonts. The conversion tool is omitted from discovery when the PDF/A extra is unavailable. Normal document size, page count, worker timeout and temporary directory rules apply.

## Attribution

pikepdf is distributed under MPL-2.0. Its [veraPDF validation profile rules](https://github.com/veraPDF/veraPDF-validation-profiles) are copyright © veraPDF Consortium, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). pikepdf converts profile XML to JSON and reorganizes entries by rule ID. Preserve the distribution's notices when redistributing it. The veraPDF Consortium does not endorse pikepdf or this integration. This integration does not run the veraPDF CLI.
