import type { WrappedPdfiumModule as Engine } from '@embedpdf/pdfium'
import { PDFDocument } from 'pdf-lib'
import { strToU8, zipSync } from 'fflate'

// Read the current view on each use because WASM allocation can grow memory.
export function memory(e: Engine) {
  return (e.pdfium as typeof e.pdfium & {HEAPU8: Uint8Array}).HEAPU8
}
let instance: Promise<Engine> | undefined
export async function load() {
  const { init } = await import('@embedpdf/pdfium')
  // Prefer the viewer asset. Static builds can also serve the package's local WASM.
  const response = await fetch('/pdfium.wasm').catch(() => null)
  let wasmBinary = response?.ok ? await response.arrayBuffer() : null
  if (!wasmBinary || wasmBinary.byteLength < 4 || new DataView(wasmBinary).getUint32(0) !== 0x0061736d) {
    const fallback = await fetch(new URL('@embedpdf/pdfium/pdfium.wasm',import.meta.url))
    if (!fallback.ok) throw Error('wasm')
    wasmBinary = await fallback.arrayBuffer()
  }
  const engine = await init({ wasmBinary })
  engine.PDFiumExt_Init()
  return engine
}

export function selection(input: string, count: number) {
  if (!input.trim()) return Array.from({length: count}, (_, i) => i + 1)
  const result = new Set<number>()
  for (const part of input.split(',')) {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part.trim())
    if (!match) throw Error('range')
    const start = Number(match[1]), end = Number(match[2] ?? match[1])
    if (start < 1 || end > count || start > end) throw Error('range')
    for (let n = start; n <= end; n++) result.add(n)
  }
  return [...result]
}

export function textOf(e: Engine, page: number) {
  const handle = e.FPDFText_LoadPage(page)
  if (!handle) throw Error('text')
  const heap = e.pdfium.wasmExports
  try {
    const count = e.FPDFText_CountChars(handle)
    if (count < 0 || count > 5_000_000) throw Error('limit')
    if (!count) return ''
    const ptr = heap.malloc(4 * count + 2)
    if (!ptr) throw Error('limit')
    try {
      const length = e.FPDFText_GetText(handle, 0, count, ptr)
      if (!length) return ''
      return new TextDecoder('utf-16le').decode(memory(e).subarray(ptr, ptr + 2 * (length - 1))).replace(/\r\n?/g, '\n')
    } finally { heap.free(ptr) }
  } finally { e.FPDFText_ClosePage(handle) }
}

export type Filter = 'color' | 'gray' | 'mono' | 'contrast' | 'invert' | 'replace'
type Replacement = {from:string; to:string; tolerance:number}
function channels(color:string) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw Error('color')
  return [1,3,5].map(i=>parseInt(color.slice(i,i+2),16))
}
export function filterPixels(data: Uint8ClampedArray, mode: Filter, replacement?:Replacement) {
  if (mode === 'color') return
  if (mode === 'replace') {
    if (!replacement) throw Error('color')
    const {from,to,tolerance} = replacement
    if (!Number.isInteger(tolerance) || tolerance < 0 || tolerance > 255) throw Error('color')
    const [r,g,b] = channels(from), [red,green,blue] = channels(to)
    for (let i=0; i<data.length; i+=4) {
      if (Math.abs(data[i]-r) <= tolerance && Math.abs(data[i+1]-g) <= tolerance && Math.abs(data[i+2]-b) <= tolerance) {
        data[i] = red; data[i+1] = green; data[i+2] = blue
      }
    }
    return
  }
  if (mode === 'invert') {
    for (let i=0; i<data.length; i+=4) {
      data[i] = 255-data[i]; data[i+1] = 255-data[i+1]; data[i+2] = 255-data[i+2]
    }
    return
  }
  for (let i = 0; i < data.length; i += 4) {
    const y = data[i] * .299 + data[i+1] * .587 + data[i+2] * .114
    data[i] = data[i+1] = data[i+2] = mode === 'mono' ? (y >= 170 ? 255 : 0) : mode === 'contrast' ? (y - 128) * 1.6 + 128 : y
  }
}

function checkSize(w: number, h: number) {
  if (!(w > 0 && h > 0 && w <= 16384 && h <= 16384 && w*h <= 24_000_000)) throw Error('limit')
}
function surface(w: number, h: number) {
  checkSize(w, h)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('limit')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0,0,w,h)
  return ctx
}
function render(e: Engine, page: number, w: number, h: number, filter: Filter, replacement?:Replacement) {
  const ctx = surface(w,h)
  const bitmap = e.FPDFBitmap_Create(w,h,1)
  if (!bitmap) throw Error('limit')
  try {
    e.FPDFBitmap_FillRect(bitmap,0,0,w,h,0xffffffff)
    // Include annotations and request RGBA instead of PDFium's native BGRA.
    e.FPDF_RenderPageBitmap(bitmap,page,0,0,w,h,0,0x11)
    const offset = e.FPDFBitmap_GetBuffer(bitmap)
    const pixels = ctx.createImageData(w,h)
    pixels.data.set(memory(e).subarray(offset,offset+w*h*4))
    filterPixels(pixels.data,filter,replacement)
    ctx.putImageData(pixels,0,0)
    return ctx.canvas
  } finally { e.FPDFBitmap_Destroy(bitmap) }
}
export function encode(canvas: HTMLCanvasElement, format: string) {
  const mime = `image/${format}`
  return new Promise<Blob>((resolve,reject) => canvas.toBlob(blob => {
    if (blob?.type === mime) resolve(blob)
    else reject(Error('encode'))
  }, mime, .92))
}

type Row = {page:number; width:number; height:number; text:string}
function columns(rows: Row[]) {
  const result: string[][] = []
  let cells = 0
  for (const row of rows) {
    for (const line of row.text.split('\n')) {
      if (!line.trim()) continue
      const values = line.trim().split(/(?:\t+| {2,}|\|)/,16384).map(v=>v.trim())
      cells += values.length + 1
      if (values.length >= 16384 || cells > 250000) throw Error('limit')
      result.push([String(row.page),...values])
    }
  }
  return result
}
export function csv(rows: Row[]) {
  const lines = columns(rows).map(row => row.map(value => {
    const safe = /^[=+@-]/.test(value) ? "'" + value : value
    return `"${safe.replaceAll('"','""')}"`
  }).join(','))
  return '\ufeff' + lines.join('\r\n')
}

// Minimal single-sheet OOXML. Inline strings keep untrusted cell text out of formulas.
export function workbook(rows: Row[]) {
  const base = 'http://schemas.openxmlformats.org'
  const sheet = `${base}/spreadsheetml/2006/main`
  const rel = `${base}/officeDocument/2006/relationships`
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  const relationship = (kind:string,target:string) => strToU8(
    `<Relationships xmlns="${base}/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/${kind}" Target="${target}"/></Relationships>`)
  const data = columns(rows).map(row => '<row>' + row.map(value => {
    if (value.length > 32767) throw Error('limit')
    const escaped = value.replace(/\p{Cc}/gu,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    return `<c t="inlineStr"><is><t>${escaped}</t></is></c>`
  }).join('') + '</row>').join('')
  const packed = zipSync({
    '[Content_Types].xml':strToU8(`<Types xmlns="${base}/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}.worksheet+xml"/></Types>`),
    '_rels/.rels':relationship('officeDocument','xl/workbook.xml'),
    'xl/workbook.xml':strToU8(`<workbook xmlns="${sheet}" xmlns:r="${rel}"><sheets><sheet name="PDF" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels':relationship('worksheet','worksheets/sheet1.xml'),
    'xl/worksheets/sheet1.xml':strToU8(`<worksheet xmlns="${sheet}"><sheetData>${data}</sheetData></worksheet>`),
  })
  return new Blob([new Uint8Array(packed)],{type:type+'.sheet'})
}
const htmlHeader = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>PDF</title>
<style>body{margin:0;background:#eee}img{display:block;margin:1rem auto;max-width:100%;height:auto}
@media print{body{background:white}img{margin:0 auto;break-after:page}img:last-child{break-after:auto}}</style></head><body>`

function inlinePage(data:Uint8Array, n:number, label:string, w:number, h:number) {
  // Each full chunk must be a multiple of three bytes to avoid mid-stream base64 padding.
  const chunk = 3 * 8192
  const parts = [`<img loading="lazy" alt="${label === 'Trang' ? 'Trang' : 'Page'} ${n}" width="${w}" height="${h}" src="data:image/png;base64,`]
  for (let i=0;i<data.length;i+=chunk) parts.push(btoa(String.fromCharCode(...data.subarray(i,i+chunk))))
  parts.push('">')
  return new Blob(parts)
}

export type Options = {
  format:'txt'|'md'|'json'|'csv'|'xlsx'|'png'|'jpeg'|'webp'|'scan'|'html'
  range:string; filter:Filter; replacement?:Replacement; dpi:number; long:boolean; pageLabel:string
}
export async function convert(bytes: Uint8Array, opts: Options, progress: (done:number,total:number)=>void) {
  instance ??= load().catch(err => { instance = undefined; throw err })
  const e = await instance
  const heap = e.pdfium.wasmExports
  const ptr = heap.malloc(bytes.length)
  if (!ptr) throw Error('limit')
  let doc = 0
  try {
    memory(e).set(bytes,ptr)
    doc = e.FPDF_LoadMemDocument(ptr,bytes.length,'')
    if (!doc) throw Error('pdf')
    const pages = selection(opts.range,e.FPDF_GetPageCount(doc))
    if (!pages.length) throw Error('pdf')
    const {format,filter,dpi} = opts
    const isText = ['txt','md','json','csv','xlsx'].includes(format)
    const scan = format === 'scan' ? await PDFDocument.create() : null
    const html = format === 'html' ? [new Blob([htmlHeader])] : null
    const rows: Row[] = []
    const images: Record<string,Uint8Array> = {}
    let combined: CanvasRenderingContext2D | undefined
    let top = 0, total = 0
    function dimensions(page:number) {
      const width = e.FPDF_GetPageWidth(page), height = e.FPDF_GetPageHeight(page)
      return {width,height,w:Math.ceil(width*dpi/72),h:Math.ceil(height*dpi/72)}
    }
    if (opts.long && !isText && !scan && !html) {
      let max = 0, sum = 0
      for (const n of pages) {
        const page = e.FPDF_LoadPage(doc,n-1)
        if (!page) throw Error('pdf')
        try {
          const {w,h} = dimensions(page)
          max = Math.max(max,w)
          sum += h
          checkSize(max,sum)
        } finally { e.FPDF_ClosePage(page) }
      }
      combined = surface(max,sum)
    }
    for (const [index,n] of pages.entries()) {
      progress(index+1,pages.length)
      const page = e.FPDF_LoadPage(doc,n-1)
      if (!page) throw Error('pdf')
      try {
        const {width,height,w,h} = dimensions(page)
        if (isText) {
          const text = textOf(e,page)
          total += text.length
          if (total > 10_000_000) throw Error('limit')
          rows.push({page:n,width,height,text})
          if (index % 10 === 0) await new Promise(resolve => setTimeout(resolve,0))
          continue
        }
        const canvas = render(e,page,w,h,filter,opts.replacement)
        try {
          if (combined) {
            combined.drawImage(canvas,Math.floor((combined.canvas.width-w)/2),top)
            top += h
            continue
          }
          if (html) {
            const png = await encode(canvas,'png')
            total += Math.ceil(png.size/3)*4 + 256
            if (total > 128*1024*1024) throw Error('limit')
            html.push(inlinePage(new Uint8Array(await png.arrayBuffer()),n,opts.pageLabel,w,h))
            continue
          }
          const blob = await encode(canvas,scan ? 'jpeg' : format)
          if (!scan && pages.length === 1) return {blob,ext:format}
          total += blob.size
          if (total > 128*1024*1024) throw Error('limit')
          const data = new Uint8Array(await blob.arrayBuffer())
          if (scan) {
            const image = await scan.embedJpg(data)
            scan.addPage([width,height]).drawImage(image,{width,height})
          } else images[`page-${String(n).padStart(4,'0')}.${format}`] = data
        } finally { canvas.width = 0 }
      } finally { e.FPDF_ClosePage(page) }
    }
    if (html) return {blob:new Blob([...html,'</body></html>'],{type:'text/html;charset=utf-8'}),ext:'html'}
    if (scan) return {bytes:await scan.save(),ext:'pdf'}
    if (combined) return {blob:await encode(combined.canvas,format),ext:format}
    if (!isText) return {blob:new Blob([new Uint8Array(zipSync(images,{level:0}))],{type:'application/zip'}),ext:'zip'}
    if (format !== 'json' && !rows.some(r => r.text.trim())) throw Error('empty')
    if (format === 'xlsx') return {blob:workbook(rows),ext:format}
    const content = format === 'json' ? JSON.stringify(rows,null,2) : format === 'csv' ? csv(rows) : format === 'md' ?
      rows.map(r => `## ${opts.pageLabel} ${r.page}\n\n${r.text.replace(/[\\`*_{}[\]()#+.!|<>~-]/g,'\\$&').replaceAll('\n','  \n')}`).join('\n\n') : rows.map(r=>r.text).join('\n\f\n')
    const mime = {json:'application/json',csv:'text/csv',md:'text/markdown',txt:'text/plain'}[format as 'json'|'csv'|'md'|'txt']
    return {blob:new Blob([content],{type:mime+';charset=utf-8'}),ext:format}
  } finally {
    if (doc) e.FPDF_CloseDocument(doc)
    heap.free(ptr)
  }
}
