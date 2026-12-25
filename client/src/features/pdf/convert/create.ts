import { PDFDocument, PageSizes } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { unzipSync } from 'fflate'

export type Source = 'blank'|'images'|'text'|'md'|'html'|'docx'|'epub'
export type Paper = 'A4'|'A5'|'Letter'
type Line = {text:string; size:number}

// Read only explicitly selected ZIP members. The budget spans all passes over an EPUB.
async function openArchive(files:File[], format:'docx'|'epub') {
  if (files.length !== 1 || !files[0].name.toLowerCase().endsWith('.'+format)) throw Error(format)
  if (files[0].size > 20 * 1024 * 1024) throw Error('limit')
  const bytes = new Uint8Array(await files[0].arrayBuffer())
  const maxBytes = 4 * 1024 * 1024
  let remaining = format === 'epub' ? 12 * 1024 * 1024 : maxBytes
  return (paths:string[]) => {
    const wanted = new Set(paths)
    const sizes = new Map<string,number>()
    let entries = 0
    const archive = unzipSync(bytes, {
      filter({name,size,originalSize}) {
        if (++entries > 2048) throw Error('limit')
        if (!wanted.has(name)) return false
        if (sizes.has(name) || !originalSize) throw Error(format)
        remaining -= originalSize
        if (size > maxBytes || originalSize > maxBytes || remaining < 0) throw Error('limit')
        sizes.set(name,originalSize)
        return true
      },
    })
    if (wanted.size !== sizes.size) throw Error(format)
    for (const [name,size] of sizes) if (archive[name]?.length !== size) throw Error(format)
    return archive
  }
}

function xmlRoot(bytes:Uint8Array, chapter=false) {
  let xml = new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  if (chapter) xml = xml.replace(/<!DOCTYPE\s+html\s*>/i,'')
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(xml)) throw Error('xml')
  let tags = 0
  for (const char of xml) if (char === '<' && ++tags > 150000) throw Error('limit')
  const parsed = new DOMParser().parseFromString(xml,'application/xml')
  if (parsed.getElementsByTagName('parsererror').length) throw Error('xml')
  return parsed.documentElement
}

async function archiveText(files:File[],format:'docx'|'epub') {
  try {
    const read = await openArchive(files,format)
    if (format === 'epub') return epubText(read)
    const part = 'word/document.xml'
    return docxText(xmlRoot(read([part])[part]))
  } catch (error) {
    if (error instanceof Error && error.message === 'limit') throw error
    throw Error(format)
  }
}

// Resolve relative paths against ZIP directories only, never against the browser URL.
function bookPath(base:string, href:string) {
  const path = decodeURIComponent(href.split(/[?#]/,1)[0])
  if (!path || path.startsWith('/') || /[:\\\p{Cc}]/u.test(path)) throw Error('epub')
  const parts = base.split('/').slice(0,-1)
  for (const segment of path.split('/')) {
    if (segment === '..') {
      if (!parts.pop()) throw Error('epub')
    } else if (segment && segment !== '.') parts.push(segment)
  }
  return parts.join('/')
}

function epubText(read:Awaited<ReturnType<typeof openArchive>>) {
  const container = 'META-INF/container.xml'
  const root = xmlRoot(read([container])[container])
  const opf = bookPath('',root.getElementsByTagNameNS('*','rootfile')[0]?.getAttribute('full-path') || '')
  if (!opf || opf.length > 1024) throw Error('epub')
  const pkg = xmlRoot(read([opf])[opf])
  const manifest = pkg.getElementsByTagNameNS('*','manifest')[0]
  const spine = pkg.getElementsByTagNameNS('*','spine')[0]
  if (pkg.localName !== 'package' || !manifest || !spine) throw Error('epub')
  const items = new Map<string,Element>()
  for (const item of manifest.getElementsByTagNameNS('*','item')) {
    const id = item.getAttribute('id')
    if (!id || items.has(id)) throw Error('epub')
    items.set(id,item)
  }
  const chapters:string[] = []
  const seen = new Set<string>()
  for (const ref of spine.getElementsByTagNameNS('*','itemref')) {
    if (ref.getAttribute('linear') === 'no') continue
    const item = items.get(ref.getAttribute('idref') || '')
    if (!item || !['application/xhtml+xml','text/html'].includes(item.getAttribute('media-type') || '')) throw Error('epub')
    const path = bookPath(opf,item.getAttribute('href') || '')
    if (!path || seen.has(path)) throw Error('epub')
    if (chapters.length >= 500) throw Error('limit')
    seen.add(path)
    chapters.push(path)
  }
  const archive = read(chapters)
  const texts = chapters.map(path => {
    const html = xmlRoot(archive[path],true)
    const body = html.getElementsByTagNameNS('*','body')[0]
    if (html.localName !== 'html' || !body) throw Error('epub')
    return markupLines(body).map(line=>line.text).join('\n')
  })
  const text = texts.filter(Boolean).join('\n\n')
  if (!text) throw Error('epub')
  return text
}

function docxText(root:Element) {
  const ns = root.namespaceURI
  if (root.localName !== 'document' || (ns !== 'http://schemas.openxmlformats.org/wordprocessingml/2006/main' &&
      ns !== 'http://purl.oclc.org/ooxml/wordprocessingml/main')) throw Error('docx')

  // Walk supported WordprocessingML only. Display hyperlink labels as plain text.
  function render(node:Element, depth:number):string {
    if (depth > 64) throw Error('limit')
    if (node.namespaceURI !== ns) return ''
    const tag = node.localName
    switch (tag) {
      case 't': {
        let text = ''
        for (let child=node.firstChild; child; child=child.nextSibling) {
          if (child.nodeType === 3 || child.nodeType === 4) text += child.nodeValue
        }
        return text
      }
      case 'tab': return '\t'
      case 'br': case 'cr': return '\n'
      case 'body': case 'p': case 'r': case 'hyperlink': case 'ins':
      case 'sdt': case 'sdtContent': case 'tbl': case 'tr': case 'tc': break
      default: return ''
    }
    const pieces:string[] = []
    for (let child=node.firstChild; child; child=child.nextSibling) {
      if (child.nodeType !== 1) continue
      const element = child as Element
      const text = render(element,depth+1)
      if (tag === 'tr' && element.localName === 'tc') pieces.push(text.trimEnd().replaceAll('\n',' / '))
      else if (text) pieces.push(text)
    }
    if (tag === 'tr' && !pieces.some(cell => cell.trim())) return ''
    const line = pieces.join(tag === 'tr' ? ' | ' : '')
    return tag === 'p' || tag === 'tr' ? line+'\n' : line
  }
  const bodies = root.getElementsByTagNameNS(ns,'body')
  if (bodies.length !== 1 || bodies[0].parentNode !== root) throw Error('docx')
  const text = render(bodies[0],0).trimEnd()
  if (!text) throw Error('docx')
  return text
}

function htmlLines(source:string) {
  // Template contents are inert. Never attach nodes or transfer attributes to the live DOM.
  const template = document.implementation.createHTMLDocument('').createElement('template')
  template.innerHTML = source
  return markupLines(template.content)
}

function markupLines(root:Node) {
  const lines: Line[] = []
  let text = '', size = 12
  function flush() {
    if (text.trim()) lines.push({text:text.trim(),size})
    text = ''
  }
  function visit(node:Node, depth:number) {
    if (depth > 150) throw Error('limit')
    if (node.nodeType === 3) { text += node.textContent?.replace(/\s+/g,' ') ?? ''; return }
    if (node.nodeType !== 1 && node.nodeType !== 11) return
    const tag = ((node as Element).localName || node.nodeName).toLowerCase()
    if (/^(head|title|script|noscript|style|object|iframe|svg|template|canvas|audio|video)$/.test(tag)) return
    const block = /^(p|div|section|article|br|li|tr|h[1-6]|hr|pre|blockquote)$/.test(tag)
    if (block) flush()
    const previous = size
    if (/^h[1-6]$/.test(tag)) size = 26 - Number(tag[1])*2
    if (tag === 'li') text = '• '
    for (let child=node.firstChild; child; child=child.nextSibling) visit(child,depth+1)
    if (tag === 'td' || tag === 'th') text += '    '
    if (block) flush()
    size = previous
  }
  visit(root,0)
  flush()
  return lines
}
function linesOf(text:string, source:Source): Line[] {
  if (source === 'html') return htmlLines(text)
  let code = false
  return text.split(/\r\n?|\n/).map(line => {
    if (source !== 'md') return {text:line,size:12}
    if (/^```/.test(line)) { code = !code; return {text:'',size:6} }
    if (code) return {text:line,size:10}
    if (line.length > 10000) throw Error('limit')
    const heading = /^(#{1,6})\s+/.exec(line)
    const content = line.slice(heading?.[0].length ?? 0).replace(/^\s*[-*+]\s+/,'• ')
      .replace(/!?\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/\*\*([^*]+)\*\*|`([^`]+)`/g,'$1$2')
    return {text:content,size:heading ? 26 - heading[1].length*2 : 12}
  })
}

async function write(doc:PDFDocument, paper:[number,number], source:Source, input:string) {
  if (input.length > 500000) throw Error('limit')
  const lines = linesOf(input.normalize('NFC').replaceAll('\t','    '),source)
  if (!lines.some(line => line.text.trim())) throw Error('input')
  const response = await fetch(new URL('../local/NotoSans-Regular.ttf',import.meta.url))
  if (!response.ok) throw Error('font')
  doc.registerFontkit(fontkit)
  const font = await doc.embedFont(await response.arrayBuffer(),{subset:true,features:{liga:false,clig:false}})
  const alphabet = new Set(font.getCharacterSet())
  const widths = new Map<string,number>()
  const [width,height] = paper
  let page = doc.addPage(paper), y = height-42
  for (const {text,size} of lines) {
    function draw(line:string) {
      if (y - size < 42) {
        if (doc.getPageCount() >= 500) throw Error('limit')
        page = doc.addPage(paper)
        y = height-42
      }
      if (line) page.drawText(line,{font,size,x:42,y:y-size})
      y -= size*1.45
    }
    let line = '', used = 0
    for (const word of text.match(/\S+|\s+/g) ?? []) {
      let length = 0
      for (const char of word) {
        if (!alphabet.has(char.codePointAt(0)!)) throw Error('glyph')
        if (!widths.has(char)) widths.set(char,font.widthOfTextAtSize(char,1))
        length += widths.get(char)! * size
      }
      if (line && used + length > width-84) {
        draw(line.trimEnd())
        line = ''; used = 0
        if (!word.trim()) continue
      }
      for (const char of word) {
        const advance = widths.get(char)! * size
        if (used + advance > width-84) { draw(line); line = ''; used = 0 }
        line += char
        used += advance
      }
    }
    draw(line)
  }
}

async function addPhoto(doc:PDFDocument, paper:[number,number], file:File) {
  const bitmap = await createImageBitmap(file)
  try {
    const {width,height} = bitmap
    if (width*height > 32000000 || Math.max(width,height)>16384) throw Error('limit')
    const canvas = document.createElement('canvas')
    canvas.width = width; canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('limit')
    const lossless = file.type === 'image/png' || file.type === 'image/webp'
    if (!lossless) {
      ctx.fillStyle = 'white'
      ctx.fillRect(0,0,width,height)
    }
    ctx.drawImage(bitmap,0,0)
    const blob = await new Promise<Blob>((resolve,reject) => canvas.toBlob(b => b ? resolve(b) : reject(Error('encode')),lossless?'image/png':'image/jpeg',.94))
    canvas.width = 0
    const image = lossless ? await doc.embedPng(await blob.arrayBuffer()) : await doc.embedJpg(await blob.arrayBuffer())
    const [w,h] = paper, scale = Math.min(w/width,h/height)
    doc.addPage(paper).drawImage(image,{x:(w-width*scale)/2,y:(h-height*scale)/2,width:width*scale,height:height*scale})
  } finally { bitmap.close() }
}
export async function create(source:Source, size:Paper, landscape:boolean, count:number, text:string, files:File[]) {
  const doc = await PDFDocument.create()
  const [w,h] = PageSizes[size]
  const paper:[number,number] = landscape ? [h,w] : [w,h]
  if (source === 'blank') {
    if (!Number.isInteger(count) || count < 1 || count > 500) throw Error('limit')
    for (let i=0;i<count;i++) doc.addPage(paper)
  } else if (source === 'images') {
    if (!files.length) throw Error('input')
    if (files.length > 100 || files.reduce((n,file)=>n+file.size,0) > 100*1024*1024) throw Error('limit')
    for (const file of files) await addPhoto(doc,paper,file)
  } else await write(doc,paper,source,source === 'docx' || source === 'epub' ? await archiveText(files,source) : text)
  return doc.save()
}
