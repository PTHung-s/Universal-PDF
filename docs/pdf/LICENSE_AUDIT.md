# PDF dependency audit

## Additional standalone components

The generated base inventory excludes the separate experimental environments and system OpenSSL. See [signature runtime](SIGNATURES.md) for OpenSSL 3 and [PDF/A attribution](ARCHIVAL.md) for the CC BY 4.0 veraPDF rules used via pikepdf. Keep [Docling Parse](DOCLING.md) and [OpenDataLoader](ODL.md) disabled pending font, CMap, JJ2000 and bundled version review. The [ODL component list](ODL.cdx.json) supplements the main inventory. No optional parser binaries are bundled.

**Hold redistribution pending review.** The project brief prefers Apache-2.0, MIT, BSD-2/3 and ISC for a commercial closed-source product. None of the 49 added npm packages declares a prohibited license. That result alone cannot clear the browser bundle. Delivering JS, fonts or WASM to a browser distributes copies even when the backend is hosted. Server-only execution generally does not trigger conveyance obligations under MPL or LGPL. Reassess before supplying wheels, containers, desktop builds or appliances to others.

## Reproduce the evidence

Run at repository root with the installed Windows x64 CPython 3.12 environment and client dependencies. No install, network access, builds or PDF inputs are needed.

```powershell
.venv/Scripts/python.exe -B scripts/pdf-licenses.py
.venv/Scripts/python.exe -B scripts/pdf-licenses.py --write
```

Default check compares both generated files in memory against the working tree. The standalone inventory selects @embedpdf, @pdf-lib, pdf-lib, fflate, preact, pako and tslib from the client lock. Web framework, authentication and server infrastructure dependencies require separate review. `--write` replaces only `SBOM.cdx.json` and `THIRD_PARTY_NOTICES.md`. Exit zero means the evidence matches or was generated. It grants no release approval. Review this document manually on changes. The standalone environment uses a fresh virtual environment for the PDF dependencies. Reproduce with the same interpreter layout and exact wheel builds. The observed versions below do not enforce deployment pins.

- `SBOM.cdx.json` is a scoped CycloneDX 1.5 inventory. Package URLs give exact versions. npm SHA-512 comes from lock integrity, without re-downloading archives. SHA-256 covers actual asset and native file bytes. `pdf:parent`, `pdf:requires`, `pdf:notice` and `pdf:evidence` connect files and evidence. Missing versions or licenses on embedded components mean unknown. The inventory omits other npm packages and optional Python extras.
- `THIRD_PARTY_NOTICES.md` collects release files, selected source headers, font copyrights and bundled acknowledgments. Notice IDs hash UTF-8 text with LF, trailing spaces and tabs removed from each line, and no final newline. The FreeType build notice uses Latin-1. Preserve notices with distributed builds and make them accessible to recipients. Shipping this document alone does not meet source, relinking or missing attribution requirements.

## Browser and fonts

The standalone lock includes 50 scoped npm packages with 40 MIT, seven OFL-1.1, one MIT AND Zlib and two 0BSD declarations after checking the plugin license. The inventory contains 167 entries and 85 distinct notices.

The original integration compared its lock with `origin/main` at `e3918ca3d21f589bf937bed661c404042536d302`. The 49 additions comprise five direct and 44 transitive paths, including nested preact and tslib. The effective package totals are 40 MIT, seven OFL-1.1, one MIT AND Zlib and one 0BSD. The lock omits `@embedpdf/plugin-form` licensing. Its 2.15.1 release contains CloudPDF's MIT grant.

| Releases | Findings and required actions |
| --- | --- |
| `@embedpdf/pdfium` and `@embedpdf/snippet` 2.15.1, related plugins, core, engines, models and utils 2.15.1, preact 10.29.8 | Keep MIT copyrights, grants and disclaimers, including the snippet's Facebook regenerator-runtime header. Verify bundled icon origins and preserve any additional terms before shipping. The WASM needs separate clearance below. |
| `pdf-lib` 1.17.1, `@pdf-lib/upng` 1.0.1, `@pdf-lib/standard-fonts` 1.0.0, `fflate` 0.8.4 | Retain MIT notices including Photopea and original Christopher Brown credit. Preserve Mozilla PDF.js port and Microsoft Apache headers, Apache text and applicable NOTICE material. Mark modified Apache files. Check metric data provenance before reuse outside the package. Standard font metrics do not license the corresponding typefaces. |
| `@pdf-lib/fontkit` 1.1.1 | **Open.** MIT metadata and README link only. Obtain the exact fork and upstream copyright and permission notices before redistribution. The bundle also contains Joyent and Niklas von Hertzen credits and Google Apache-2.0 Brotli headers. Preserve them and verify the full bundled dependency list. |
| pako 1.0.11 and tslib 1.14.1 | Keep pako MIT and Zlib source notices, identify changes and do not misrepresent origin. 0BSD does not require attribution. Keep tslib's separate copyright and license files with this evidence. |
| `@embedpdf/fonts-{arabic,hebrew,jp,kr,latin,sc,tc}` 1.0.0 | 48 files across seven OFL packages. Keep copyright and OFL with redistributed fonts. No standalone font sale. Respect reserved names including Noto Sans, rename modified redistributable fonts where required, preserve OFL for derivatives and avoid endorsement. OFL does not impose its license on documents. |

The two `dist/pdfium.wasm` files are identical, 4,646,932 bytes each, SHA-256 `5e4cd023c3dad4a895b3571ca573d3fc51bac6de48360d95283134385b954eaa`. The release README describes Apache-2.0. `LICENSE.pdfium` includes both the PDFium Authors' BSD three-clause notice and Apache-2.0. Retain both, including the binary reproduction and non-endorsement conditions. The MIT wrapper grant cannot clear the whole binary.

**Open WASM evidence.** Strings identify libpng, zlib, FreeType and OpenJPEG indicators, Chrom Fixed/Sans/Serif, Symbol, Dingbats, CMap and Adobe PostScript material. The Adobe copyright alone supplies no permission. Obtain the build revision, linked library list, asset origins and matching third-party texts for this hash. Resolve font, CMap, codec and build-tool obligations before distributing it. Verify the deployed `/pdfium.wasm` and any remotely resolved fonts against reviewed bytes. The script checks the public copy when present. Windows native build notices cannot establish WASM provenance.

The repository scan includes tracked and nonignored untracked font files. `client/src/features/pdf/local/NotoSans-Regular.ttf` matches the Latin package byte for byte, SHA-256 `fe8c022f48d8dd29f17b744d16f9346f4357e16f7d4f7be58b000ae7c291b614`. The local worker and creation path load this asset. Preserve the embedded 2022 Noto Project Authors credit alongside the package's Adobe and Google OFL text. Its OS/2 fsType is 0. The 26 CJK OTFs report 8 (editable embedding). These flags supplement license review. Verify embedding and subsetting rights independently for any user or system font. Do not extract and redistribute arbitrary PDF fonts.

## Python and native redistribution

| Observed version | Decision and obligations |
| --- | --- |
| pypdf 6.16.2 | BSD-3-Clause. Keep copyright, conditions and disclaimer in source and binary materials. No endorsement. |
| pikepdf 10.19.0 | MPL-2.0 requires file-level review. Preserve notices and provide recipients the corresponding covered source, including modifications, under MPL with clear access instructions when distributing executables. Keep proprietary code separate and avoid restricting rights in covered files. |
| pypdfium2 5.13.0 | Source headers offer Apache-2.0 OR BSD-3-Clause. Retain both texts and geisserml attribution. Docs and examples are CC-BY-4.0. Credit author, link source and license, identify changes and avoid additional restrictions if reused. Ship the native build notices below. |
| fpdf2 2.8.7 | **Conditional, LGPL-3.0-only.** Obtain distribution review. Supply LGPLv3 and incorporated GPLv3, notices, corresponding library source and changes, allow user replacement or provide relinking materials, permit reverse engineering for debugging modifications and provide installation information when required. Check frozen executables and EULAs. The ICC profile permits embedding, with removal of original identification and copyright on altered profiles and no misrepresentation. |

The pikepdf wheel maps qpdf 12.4.4 and statically linked OpenSSL 3.6.0 to Apache-2.0, zlib 1.3.1 to Zlib and libjpeg-turbo to IJG, BSD and Zlib. Preserve IJG README and acknowledgment. Windows JPEG version needs confirmation. **Verify Microsoft redistributable rights** for the shipped MSVC 14.x DLL using the vendor terms referenced in the wheel. The wheel also includes pdfminer.six MIT data, Zlib sRGB and CC-BY-4.0 veraPDF rule data. Keep the supplied source credit and license link, indicating changes. The included GPLv3 and GCC exception texts refer to Linux runtime variants. Check actual target wheels and obtain policy approval where required before distributing any GPL component.

Native `pdfium.dll` is pdfium-binaries 153.0.7999.0 per the raw version data. Preserve all 16 Windows `BUILD_LICENSES` files, including PDFium, pdfium-binaries, abseil, agg23, fast_float, FreeType, ICU, lcms, libjpeg-turbo (two files), OpenJPEG, PNG, TIFF, llvm-libc, simdutf and zlib. Use the FreeType License route and acknowledge FreeType in documentation. Keep IJG acknowledgment, Unicode and third-party data notices, attribution, change markings and restrictions on advertising and endorsement. Recheck versions and build flags for each target.

The active Python requirements also resolve Pillow 12.3.0 (MIT-CMU plus codec notices), lxml 6.2.1 (BSD-3-Clause plus binary components), packaging 26.4 (Apache-2.0 OR BSD-2-Clause), defusedxml 0.7.1 (PSF 2.0) and fontTools 4.69.1 (MIT plus external notices). Preserve their supplied texts, document PSF derivative changes and retain Berkeley TIFF LZW credit in applicable documentation and advertising. Check which test assets and codecs actually ship.

**Open native issue.** lxml's binary-wheel notice lists LGPL-2.1 iconv alongside Zlib and MIT XML/XSLT libraries. Confirm the exact build, obtain the full applicable LGPL text and source, and verify replacement or relinking rights and reverse engineering permissions before redistribution. The wheel provides a license link. Check additional platform libraries and applicable notices in the final image.

## Boundaries

This audit covers the scoped PDF packages, selected bundles, installed Python runtime closure and local fonts. It does not clear the full application, production images, inherited UI assets, AI or external services. PDFBox and OCR are separate reviews. No external document processing or service access was used. Before release, reconcile final artifacts with this inventory, resolve the open items, supply required sources and publish the applicable notices with each distribution.

## Spreadsheet export and optional engines

The scoped inventory includes openpyxl 3.1.5 and et_xmlfile 2.0.0. Retain their MIT notices and the Python license supplied by et_xmlfile. PDFBox provisioning and optional OCR/layout environments require separate distribution review under [PDFBox](PDFBOX.md) and [intelligence](INTELLIGENCE.md). Neither model weights nor Java binaries are committed. The packaging utility fetches pinned public files only when explicitly invoked and checks each digest. No model runtime is approved for redistribution by this inventory.
