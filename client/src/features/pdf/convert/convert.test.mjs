import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PDFDocument, rgb} from 'pdf-lib'
import {unzipSync, zipSync, strToU8} from 'fflate'
import {DOMParser} from '@xmldom/xmldom'
import {create} from './create.ts'
import {convert, csv, selection, filterPixels} from './export.ts'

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
