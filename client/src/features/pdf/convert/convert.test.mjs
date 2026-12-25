import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PDFDocument, rgb} from 'pdf-lib'
import {unzipSync, zipSync, strToU8} from 'fflate'
import {DOMParser} from '@xmldom/xmldom'
import {create} from './create.ts'
import {convert, csv, selection, filterPixels, workbook} from './export.ts'

// Run with node --test src/features/pdf/convert/convert.test.mjs from client.
globalThis.fetch = async url => {
  if (url === '/pdfium.wasm') return new Response(await readFile('node_modules/@embedpdf/pdfium/dist/pdfium.wasm'))
  assert.equal(String(url),String(new URL('../local/NotoSans-Regular.ttf',import.meta.url)))
  return new Response(await readFile(url))
}
const options = {format:'txt',dpi:72,range:'',long:false,filter:'color',pageLabel:'Page'}
const run = (bytes,opts={})=>convert(bytes,{...options,...opts},()=>{})

test('ranges, grayscale, threshold and spreadsheet formula escaping',()=>{
  assert.deepEqual(selection('3,1-2,2',3),[3,1,2])
  for (const range of ['0','1-','3-2','1,','4','1.5']) assert.throws(()=>selection(range,3),/range/)
  const rgba = new Uint8ClampedArray([255,0,0,255,200,200,200,255])
  filterPixels(rgba,'gray')
  assert.deepEqual([...rgba],[76,76,76,255,200,200,200,255])
  filterPixels(rgba,'mono')
  assert.deepEqual([...rgba],[0,0,0,255,255,255,255,255])
  assert.equal(csv([{page:2,text:'A  =1+2|"B"'}]),`\ufeff"2","A","'=1+2","""B"""`)
})

test('blank landscape PDF, no-text behavior and structure',async()=>{
  const bytes = await create('blank','Letter',true,3,'',[])
  const {blob} = await run(bytes,{format:'json',range:'3,1'})
  assert.deepEqual(JSON.parse(await blob.text()),[3,1].map(page=>({page,width:792,height:612,text:''})))
  await assert.rejects(run(bytes),/empty/)
  await assert.rejects(run(bytes,{range:'4'}),/range/)
  await assert.rejects(create('blank','A4',false,0,'',[]),/limit/)
})

test('missing viewer asset falls back to the local packaged WASM',async t=>{
  const previous = globalThis.fetch
  t.after(()=>{globalThis.fetch=previous})
  const {convert: isolated} = await import('./export.ts?fallback')
  globalThis.fetch = async url => {
    if (url === '/pdfium.wasm') return new Response('<html>not found</html>')
    assert.ok(url.pathname.endsWith('/@embedpdf/pdfium/pdfium.wasm'))
    return new Response(await readFile(new URL(import.meta.resolve('@embedpdf/pdfium/pdfium.wasm'))))
  }
  const result = await isolated(await create('blank','A4',false,1,'',[]),{...options,format:'json'},()=>{})
  assert.equal(JSON.parse(await result.blob.text())[0].page,1)
})

test('real PDFium extracts searchable Vietnamese and paginated Markdown',async()=>{
  const title = 'Tiếng Việt ở Hà Nội'
  const bytes = await create('md','A5',false,1,`# ${title}\n- **abc**\n`+'office\n'.repeat(65)+'END',[])
  const text = await (await run(bytes)).blob.text()
  assert.ok(text.startsWith(title),text.slice(0,50))
  assert.match(text,/• abc/)
  assert.match(text,/office/)
  assert.match(text,/\f/)
  assert.match(text,/END$/)
  const md = await (await run(bytes,{format:'md',range:'1'})).blob.text()
  assert.ok(md.startsWith('## Page 1\n\n'+title))
  assert.ok(!md.includes('END'))
  const book = await run(bytes,{format:'xlsx',range:'1'})
  const sheet = unzipSync(await book.blob.bytes())['xl/worksheets/sheet1.xml']
  assert.ok(new TextDecoder().decode(sheet).includes(title))
})

const importRtf = (raw,name='book.RTF') => create('rtf','A4',false,1,'',[new File([raw],name)])
test('RTF reflows searchable Unicode body, escaped characters and field results only',async()=>{
  const bytes = await importRtf(String.raw`{\rtf1\ansi\ansicpg1252{\fonttbl{\f0 Arial;}}{\info secret}
    {\*\private private}{\object hidden}{\pict\bin3 {}}}{\v hidden}Ti\u7871?ng {\uc2 Vi\u7879\'3f?t}\par
    {\field{\*\fldinst HYPERLINK "https://example.invalid"}{\fldrslt Caf\'e9}} \{ok\} \\}`)
  assert.equal((await (await run(bytes)).blob.text()).replace(/\s+/g,' ').trim(),'Tiếng Việt Café {ok} \\')
})
test('invalid, unsupported, empty and excessive RTF fail locally',async()=>{
  for (const raw of ['plain','{\\rtf1 unclosed','{\\rtf1 a}trailing','{\\rtf1{\\pict abc}}','{\\rtf1\\bin999 a}','{\\rtf1\\ansicpg9999 a}']) {
    await assert.rejects(importRtf(raw),/rtf/)
  }
  await assert.rejects(importRtf('{\\rtf1 test}','a.txt'),/rtf/)
  await assert.rejects(importRtf('{\\rtf1 '+'{'.repeat(150)),/limit/)
  await assert.rejects(importRtf('{\\rtf1 '+'a'.repeat(500001)+'}'),/limit/)
})
test('RGB filters preserve alpha and use inclusive per-channel tolerance',()=>{
  const data = new Uint8ClampedArray([1,2,3,42,1,2,4,100])
  filterPixels(data,'replace',{from:'#000000',to:'#abcDEF',tolerance:3})
  assert.deepEqual([...data],[171,205,239,42,1,2,4,100])
  filterPixels(data,'invert')
  assert.deepEqual([...data],[84,50,16,42,254,253,251,100])
  assert.throws(()=>filterPixels(data,'replace',{from:'red',to:'#ffffff',tolerance:0}),/color/)
})

const base = 'http://schemas.openxmlformats.org'
const rel = `${base}/officeDocument/2006/relationships`
const links = text => `<Relationships xmlns="${base}/package/2006/relationships">${text}</Relationships>`
const link = (id,kind,path,mode='Internal') => `<Relationship Id="${id}" Type="${rel}/${kind}" Target="${path}" TargetMode="${mode}"/>`
const office = (format,parts) => create(format,'A4',false,1,'',[new File([zipSync(Object.fromEntries(
  Object.entries(parts).map(([name,text])=>[name,strToU8(text)])
))],'local.'+format)])
function enableXml(t) {
  globalThis.DOMParser = DOMParser
  t.after(()=>{delete globalThis.DOMParser})
}
const extract = async bytes => (await (await run(await bytes)).blob.text()).replace(/\s+/g,' ').trim()
const pns = `${base}/presentationml/2006/main`
const slide = (text,show=1) => `<p:sld xmlns:p="${pns}" xmlns:a="${base}/drawingml/2006/main" show="${show}"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`
function presentation(path='slides/slide2.xml',mode='Internal',content=slide('Tiếng Việt')) {
  return office('pptx',{
    'ppt/presentation.xml':`<p:presentation xmlns:p="${pns}" xmlns:r="${rel}"><p:sldIdLst><p:sldId r:id="b"/><p:sldId r:id="a"/><p:sldId r:id="c"/></p:sldIdLst></p:presentation>`,
    'ppt/_rels/presentation.xml.rels':links(link('a','slide','/ppt/slides/slide1.xml')+link('b','slide',path,mode)+link('c','slide','slides/slide3.xml')),
    'ppt/slides/slide1.xml':slide('Hai'), 'ppt/slides/slide2.xml':content, 'ppt/slides/slide3.xml':slide('hidden',0),
    'ppt/notesSlides/notesSlide1.xml':slide('notes'),
  })
}
test('PPTX follows relationships and skips hidden slides and notes',async t=>{
  enableXml(t)
  assert.equal(await extract(presentation()),'Tiếng Việt Hai')
  for (const path of ['https://example.invalid/slide.xml','../slides/slide2.xml','slides/missing.xml']) await assert.rejects(presentation(path),/pptx/)
  await assert.rejects(presentation(undefined,'External'),/pptx/)
  await assert.rejects(presentation(undefined,undefined,'<!DOCTYPE sld>'+slide('bad')),/pptx/)
  await assert.rejects(presentation(undefined,undefined,' '.repeat(4194305)),/limit/)
})
const xns = `${base}/spreadsheetml/2006/main`
const worksheet = cells => `<worksheet xmlns="${xns}"><sheetData><row hidden="1"><c><v>888</v></c></row><row>${cells}</row></sheetData></worksheet>`
const sharedCell = '<c t="s"><v>0</v></c>'
function spreadsheet(cells,shared='<r><t>Hà </t></r><r><t>Nội</t></r>',target='worksheets/sheet1.xml') {
  return office('xlsx',{
    'xl/workbook.xml':`<workbook xmlns="${xns}" xmlns:r="${rel}"><sheets><sheet name="B" r:id="b"/><sheet name="A" r:id="a"/><sheet name="hidden" state="veryHidden" r:id="h"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':links(link('a','worksheet',target)+link('b','worksheet','/xl/worksheets/sheet2.xml')+link('s','sharedStrings','sharedStrings.xml')),
    'xl/sharedStrings.xml':`<sst xmlns="${xns}"><si>${shared}</si></sst>`,
    'xl/worksheets/sheet1.xml':worksheet(cells),
    'xl/worksheets/sheet2.xml':worksheet('<c t="inlineStr"><is><t>Một</t></is></c>'),
  })
}
test('XLSX imports stored values in workbook order, skips hidden rows and sheets, supports own exports',async t=>{
  enableXml(t)
  assert.equal(await extract(spreadsheet(sharedCell+'<c><f>DO_NOT_RUN()</f><v>42</v></c><c t="b"><v>1</v></c>')),'B Một A Hà Nội | 42 | TRUE')
  const file = new File([workbook([{page:1,text:'Tiếng Việt'}])],'local.xlsx')
  assert.equal(await extract(create('xlsx','A4',false,1,'',[file])),'PDF 1 | Tiếng Việt')
  await assert.rejects(spreadsheet('<c t="s"><v>3</v></c>'),/xlsx/)
  await assert.rejects(spreadsheet(sharedCell,undefined,'https://example.invalid/sheet.xml'),/xlsx/)
  await assert.rejects(spreadsheet(sharedCell.repeat(100),`<t>${'a'.repeat(6000)}</t>`),/limit/)
})

const wordXml = body => `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`
const docx = (xml,parts={}) => new File([zipSync({'word/document.xml':strToU8(xml),...parts})],'local.docx')
const importWord = (...files) => create('docx','A4',false,1,'ignored',files)

test('local DOCX to searchable PDF preserves Vietnamese, paragraphs, cells and link labels',async t=>{
  // Node has no native XML DOM. Use the DOM implementation already in the client lockfile.
  globalThis.DOMParser = DOMParser
  t.after(()=>{delete globalThis.DOMParser})
  const p = text => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`
  const xml = wordXml(p('Tiếng Việt &amp; Hà Nội'.normalize('NFD'))+
    '<w:p><w:hyperlink><w:r><w:t>Trang</w:t><w:br/><w:t>hai</w:t></w:r></w:hyperlink></w:p>'+
    `<w:tbl><w:tr><w:tc>${p('Một')}</w:tc><w:tc>${p('Hai')}</w:tc></w:tr></w:tbl>`+
    `<w:del>${p('hidden')}</w:del>`)
  const bytes = await importWord(docx(xml,{'word/_rels/document.xml.rels':strToU8('<Relationship Target="https://invalid.example" TargetMode="External"/>')}))
  const text = await (await run(bytes)).blob.text()
  assert.equal(text.replace(/\s+/g,' '),'Tiếng Việt & Hà Nội Trang hai Một | Hai')
})

test('DOCX rejects invalid archives, DTD, empty bodies and excessive sizes or depth',async t=>{
  globalThis.DOMParser = DOMParser
  t.after(()=>{delete globalThis.DOMParser})
  await assert.rejects(importWord(),/docx/)
  await assert.rejects(importWord(new File(['invalid'],'file.docx')),/docx/)
  await assert.rejects(importWord(new File([zipSync({})],'file.docx')),/docx/)
  await assert.rejects(importWord(docx('<!DOCTYPE test>'+wordXml(''))),/docx/)
  await assert.rejects(importWord(docx(wordXml('<w:p/>'))),/docx/)
  await assert.rejects(importWord({name:'large.docx',size:21*1024*1024}),/limit/)
  await assert.rejects(importWord(docx(wordXml(' '.repeat(4*1024*1024)))),/limit/)
  await assert.rejects(importWord(docx(wordXml('<w:r>'.repeat(70)+'</w:r>'.repeat(70)))),/limit/)
})

const chapter = text => `<!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Hidden</title></head><body><p>${text}</p></body></html>`
function book(href='../text/first%20chapter.xhtml#top',first=chapter('Một <a href="https://example.invalid">liên kết</a><script>hidden</script>')) {
  const pkg = `<package xmlns="http://www.idpf.org/2007/opf"><manifest>
    <item id="two" href="second.xhtml" media-type="application/xhtml+xml"/>
    <item id="one" href="${href}" media-type="application/xhtml+xml"/>
    <item id="extra" href="extra.xhtml" media-type="application/xhtml+xml"/>
    </manifest><spine><itemref idref="one"/><itemref idref="extra" linear="no"/><itemref idref="two"/></spine></package>`
  const data = zipSync({
    mimetype:strToU8('application/epub+zip'),
    'META-INF/container.xml':strToU8('<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>'),
    'OPS/book.opf':strToU8(pkg),
    'OPS/second.xhtml':strToU8(chapter('Hai')),
    'OPS/extra.xhtml':strToU8(chapter('extra')),
    'text/first chapter.xhtml':strToU8(first),
  })
  return create('epub','A4',false,1,'',[new File([data],'book.epub')])
}

test('EPUB follows linear spine order and resolves local relative XHTML paths only',async t=>{
  globalThis.DOMParser = DOMParser
  t.after(()=>{delete globalThis.DOMParser})
  const text = await (await run(await book())).blob.text()
  assert.equal(text.replace(/\s+/g,' '),'Một liên kết Hai')
  for (const path of ['https://example.invalid/a','//remote/a','%2e%2e/../text/first%20chapter.xhtml','second.xhtml','missing.xhtml']) {
    await assert.rejects(book(path),/epub/)
  }
  await assert.rejects(book(undefined,'<!DOCTYPE html SYSTEM "https://example.invalid">'+chapter('no')),/epub/)
  await assert.rejects(book(undefined,chapter(' '.repeat(4*1024*1024))),/limit/)
})

test('real PDFium raster pixels, ZIP ordering and long image offsets',async t=>{
  const doc = await PDFDocument.create()
  for (const color of [rgb(1,0,0),rgb(0,0,1)]) doc.addPage([8,10]).drawRectangle({width:8,height:10,color})
  const bytes = await doc.save()
  const draws = []
  // Stand in for browser canvas codecs only. Capture raw pixels for assertions.
  globalThis.document = {createElement(){
    const canvas = {getContext:()=>ctx,toBlob:(cb,type)=>cb(new Blob([ctx.data ?? new Uint8Array([canvas.height])],{type}))}
    const ctx = {canvas,fillRect(){},createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData(img){this.data=img.data},drawImage(src,x,y){draws.push([x,y])}}
    return canvas
  }}
  t.after(()=>{delete globalThis.document})
  const zip = await run(bytes,{format:'png'})
  const images = unzipSync(new Uint8Array(await zip.blob.arrayBuffer()))
  assert.deepEqual([...images['page-0001.png'].slice(0,4)],[255,0,0,255])
  assert.deepEqual([...images['page-0002.png'].slice(0,4)],[0,0,255,255])
  const inverted = await run(bytes,{format:'png',range:'1',filter:'invert'})
  assert.deepEqual([...(await inverted.blob.bytes()).slice(0,4)],[0,255,255,255])
  const replaced = await run(bytes,{format:'png',filter:'replace',replacement:{from:'#ff0000',to:'#112233',tolerance:0}})
  const changed = unzipSync(await replaced.blob.bytes())
  assert.deepEqual([...changed['page-0001.png'].slice(0,4)],[17,34,51,255])
  assert.deepEqual([...changed['page-0002.png'].slice(0,4)],[0,0,255,255])
  const html = await run(bytes,{format:'html',range:'2,1',long:true,pageLabel:'Trang'})
  assert.equal(html.ext,'html')
  assert.equal(html.blob.type,'text/html;charset=utf-8')
  const content = await html.blob.text()
  assert.match(content,/default-src 'none'/)
  assert.doesNotMatch(content,/https?:|<script/)
  const pages = [...content.matchAll(/alt="Trang (\d+)"[^>]*src="data:image\/png;base64,([^"]+)"/g)]
  assert.deepEqual(pages.map(m=>[m[1],...Buffer.from(m[2],'base64').slice(0,4)]),[['2',0,0,255,255],['1',255,0,0,255]])
  const single = await run(bytes,{format:'html',range:'1',pageLabel:'"><script>'})
  assert.doesNotMatch(await single.blob.text(),/<script/)
  const tall = await run(bytes,{format:'webp',long:true})
  assert.deepEqual(draws,[[0,0],[0,10]])
  assert.equal((await tall.blob.bytes())[0],20)
  await assert.rejects(run(bytes,{format:'png',dpi:500000}),/limit/)
})
