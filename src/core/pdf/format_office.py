"""Open Packaging Convention parts for editable text and image-only slides."""

from contextlib import closing
from io import BytesIO
from zipfile import ZIP_DEFLATED, ZipFile

from .format_publication import xml_text
from .read_geometry import raster

NS = 'http://schemas.openxmlformats.org'
OFFICE = f'{NS}/officeDocument/2006/relationships'
MEDIA = 'application/vnd.openxmlformats-officedocument'
PRESENTATION = f'xmlns:p="{NS}/presentationml/2006/main" xmlns:a="{NS}/drawingml/2006/main" xmlns:r="{OFFICE}"'


def _rels(archive, path, targets):
    entries = ''.join(
        f'<Relationship Id="rId{i}" Type="{OFFICE}/{kind}" Target="{target}"/>'
        for i, (kind, target) in enumerate(targets, 1)
    )
    archive.writestr(path, f'<Relationships xmlns="{NS}/package/2006/relationships">{entries}</Relationships>')


def _package(archive, document, parts):
    _rels(archive, '_rels/.rels', [('officeDocument', document)])
    overrides = ''.join(f'<Override PartName="/{path}" ContentType="{MEDIA}.{kind}+xml"/>' for path, kind in parts)
    archive.writestr('[Content_Types].xml', (
        f'<Types xmlns="{NS}/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Default Extension="png" ContentType="image/png"/>'
        f'{overrides}</Types>'
    ))


def docx(pages):
    stream = BytesIO()
    with ZipFile(stream, 'w', ZIP_DEFLATED) as archive:
        path = 'word/document.xml'
        _package(archive, path, [(path, 'wordprocessingml.document.main')])
        with archive.open(path, 'w') as body:
            body.write(f'<w:document xmlns:w="{NS}/wordprocessingml/2006/main"><w:body>'.encode())
            for index, (_, text) in enumerate(pages):
                body.write(b'<w:p>')
                if index:
                    body.write(b'<w:pPr><w:pageBreakBefore/></w:pPr>')
                lines = xml_text(text).split('\n')
                content = '</w:t><w:br/><w:t xml:space="preserve">'.join(lines)
                body.write(f'<w:r><w:t xml:space="preserve">{content}</w:t></w:r></w:p>'.encode())
            body.write(b'</w:body></w:document>')
    return stream.getvalue()


def _shapes(content=''):
    return (
        '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/>'
        f'<p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>{content}</p:spTree></p:cSld>'
    )


def _theme():
    colors = ['000000', 'FFFFFF', '222222', 'EEEEEE', '225588', 'AA6633', '447744', '775588',
              '448888', 'EE8822', '0000FF', '880088']
    keys = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']
    palette = ''.join(f'<a:{k}><a:srgbClr val="{c}"/></a:{k}>' for k, c in zip(keys, colors))
    font = '<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>'
    fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
    line = f'<a:ln>{fill}</a:ln>'
    effect = '<a:effectStyle><a:effectLst/></a:effectStyle>'
    return (
        f'<a:theme xmlns:a="{NS}/drawingml/2006/main" name="PDF"><a:themeElements>'
        f'<a:clrScheme name="PDF">{palette}</a:clrScheme>'
        f'<a:fontScheme name="PDF"><a:majorFont>{font}</a:majorFont><a:minorFont>{font}</a:minorFont></a:fontScheme>'
        f'<a:fmtScheme name="PDF"><a:fillStyleLst>{fill * 3}</a:fillStyleLst><a:lnStyleLst>{line * 3}</a:lnStyleLst>'
        f'<a:effectStyleLst>{effect * 3}</a:effectStyleLst><a:bgFillStyleLst>{fill * 3}</a:bgFillStyleLst>'
        '</a:fmtScheme></a:themeElements></a:theme>'
    )


def _presentation(archive, count, width, height):
    master = 'slideMasters/slideMaster1.xml'
    layout = 'slideLayouts/slideLayout1.xml'
    presentation = 'ppt/presentation.xml'
    slides = [f'slides/slide{i}.xml' for i in range(1, count + 1)]
    parts = [(presentation, 'presentationml.presentation.main'), ('ppt/theme/theme1.xml', 'theme'),
             ('ppt/' + master, 'presentationml.slideMaster'), ('ppt/' + layout, 'presentationml.slideLayout')]
    _package(archive, presentation, parts + [('ppt/' + s, 'presentationml.slide') for s in slides])
    _rels(archive, 'ppt/_rels/presentation.xml.rels', [('slideMaster', master)] + [('slide', s) for s in slides])
    _rels(archive, 'ppt/slideMasters/_rels/slideMaster1.xml.rels',
          [('slideLayout', '../' + layout), ('theme', '../theme/theme1.xml')])
    _rels(archive, 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', [('slideMaster', '../' + master)])
    archive.writestr('ppt/theme/theme1.xml', _theme())
    archive.writestr('ppt/' + master, (
        f'<p:sldMaster {PRESENTATION}>{_shapes()}'
        '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" '
        'accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
        '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>'
    ))
    archive.writestr('ppt/' + layout, f'<p:sldLayout {PRESENTATION} type="blank">{_shapes()}</p:sldLayout>')
    ids = ''.join(f'<p:sldId id="{256 + i}" r:id="rId{i + 2}"/>' for i in range(count))
    archive.writestr(presentation, (
        f'<p:presentation {PRESENTATION}>'
        '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
        f'<p:sldIdLst>{ids}</p:sldIdLst><p:sldSz cx="{width}" cy="{height}" type="custom"/>'
        '<p:notesSz cx="6858000" cy="9144000"/></p:presentation>'
    ))


def pptx(doc, numbers, limit):
    stream = BytesIO()
    with ZipFile(stream, 'w', ZIP_DEFLATED) as archive:
        for i, n in enumerate(numbers, 1):
            with closing(doc[n - 1]) as page:
                image, _ = raster(page, min(2, 1600 / max(page.get_size())))
            if i == 1:
                # Ten inches on the long axis. Office requires at least one inch on either axis.
                unit = 9144000 / max(image.size)
                width, height = (max(914400, round(d * unit)) for d in image.size)
                _presentation(archive, len(numbers), width, height)
            factor = min(width / image.width, height / image.height)
            w, h = (round(d * factor) for d in image.size)
            picture = (
                f'<p:pic><p:nvPicPr><p:cNvPr id="2" name="Page {n}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>'
                '<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>'
                f'<p:spPr><a:xfrm><a:off x="{(width - w) // 2}" y="{(height - h) // 2}"/>'
                f'<a:ext cx="{w}" cy="{h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>'
            )
            archive.writestr(f'ppt/slides/slide{i}.xml', f'<p:sld {PRESENTATION}>{_shapes(picture)}</p:sld>')
            _rels(archive, f'ppt/slides/_rels/slide{i}.xml.rels',
                  [('slideLayout', '../slideLayouts/slideLayout1.xml'), ('image', f'../media/page{i}.png')])
            with archive.open(f'ppt/media/page{i}.png', 'w') as out:
                image.save(out, 'PNG')
            if stream.tell() > limit:
                raise ValueError('output_limit')
    return stream.getvalue()
