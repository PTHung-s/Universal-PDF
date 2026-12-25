import { PDFDocument, PageSizes } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { unzipSync } from 'fflate'

type Archive = 'docx'|'epub'|'pptx'|'xlsx'
export type Source = 'blank'|'images'|'text'|'md'|'html'|Archive|'rtf'
export type Paper = 'A4'|'A5'|'Letter'
type Line = {text:string; size:number}

// Extract visible body text only. Never interpret fields, objects or embedded files.
const omittedRtf = new Set(('fonttbl colortbl stylesheet info filetbl listtable listoverridetable revtbl rsidtbl generator xmlnstbl '
  + 'pict object objdata fldinst header headerl headerr headerf footer footerl footerr footerf footnote annotation '
  + 'shp shppict nonshppict datastore themedata colorschememapping deleted').split(' '))
const rtfSymbols = new Map(Object.entries({par:'\n',line:'\n',page:'\n',sect:'\n',tab:'\t',cell:'\t',row:'\n',
  emdash:'—',endash:'–',bullet:'•',lquote:'‘',rquote:'’',ldblquote:'“',rdblquote:'”','~':' ','_':'-','{':'{','}':'}','\\':'\\'}))
async function rtfText(files:File[]) {
  if (files.length !== 1 || !/\.rtf$/i.test(files[0].name)) throw Error('rtf')
  if (files[0].size > 20 * 1024 * 1024) throw Error('limit')
  // One code unit per byte so that binary payload lengths remain exact.
  const bytes = new Uint8Array(await files[0].arrayBuffer())
  let raw = ''
  for (let offset=0; offset<bytes.length; offset+=8192) raw += String.fromCharCode(...bytes.subarray(offset,offset+8192))
  if (!/^\{\\rtf1(?!\d)/.test(raw)) throw Error('rtf')
  let state = {skip:false,hidden:false,uc:1,decoder:new TextDecoder('windows-1252')}
  const stack: (typeof state)[] = []
  const control = /\\(?:([a-zA-Z]{1,32})(-?\d{1,10})? ?|'([a-fA-F0-9]{2})|([^a-zA-Z']))/y
  let output = '', fallback = 0
  const buffer = new Uint8Array(1)
  function emit(value:string) {
    if (fallback) { fallback--; return }
    if (state.skip || state.hidden) return
    output += value
    if (output.length > 500000) throw Error('limit')
  }
  function ansi(byte:number) {
    buffer[0] = byte
    emit(byte < 128 ? String.fromCharCode(byte) : state.decoder.decode(buffer))
  }
  for (let i=0; i<raw.length;) {
    const ch = raw[i++]
    if (ch === '{') {
      if (stack.length >= 150) throw Error('limit')
      stack.push({...state}); fallback = 0
    } else if (ch === '}') {
      state = stack.pop()!; fallback = 0
      if (!stack.length) {
        if (raw.slice(i).trim() || !output.trim()) throw Error('rtf')
        return output.trim()
      }
    } else if (ch === '\\') {
      control.lastIndex = i-1
      const token = control.exec(raw)
      if (!token) throw Error('rtf')
      i = control.lastIndex
      const word = token[1] ?? token[4], value = Number(token[2])
      if (word === 'bin') {
        if (!(value >= 0 && value <= raw.length-i)) throw Error('rtf')
        i += value
      } else if (state.skip) continue
      else if (token[3]) ansi(parseInt(token[3],16))
      else if (word === '*' || omittedRtf.has(word)) state.skip = true
      else if (word === 'v') state.hidden = value !== 0
      else if (word === 'plain') state.hidden = false
      else if (word === 'ansicpg') {
        if (!(value >= 1250 && value <= 1258)) throw Error('rtf')
        state.decoder = new TextDecoder('windows-'+value)
      } else if (word === 'uc') {
        if (!(value >= 0 && value <= 255)) throw Error('rtf')
        state.uc = value
      } else if (word === 'u') {
        if (!(value >= -32768 && value <= 65535)) throw Error('rtf')
        fallback = 0
        emit(String.fromCharCode(value)); fallback = state.uc
      } else if (rtfSymbols.has(word)) emit(rtfSymbols.get(word)!)
    } else if (!state.skip && ch >= ' ') ansi(ch.charCodeAt(0))
  }
  throw Error('rtf')
}

// Read only explicitly selected ZIP members. The budget spans all passes over a file.
async function openArchive(files:File[], format:Archive) {
  if (files.length !== 1 || !files[0].name.toLowerCase().endsWith('.'+format)) throw Error(format)
  if (files[0].size > 20 * 1024 * 1024) throw Error('limit')
  const bytes = new Uint8Array(await files[0].arrayBuffer())
  const maxBytes = 4 * 1024 * 1024
  let remaining = format === 'docx' ? maxBytes : 12 * 1024 * 1024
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

async function archiveText(files:File[],format:Archive) {
  try {
    const read = await openArchive(files,format)
    if (format === 'epub') return epubText(read)
    if (format === 'pptx' || format === 'xlsx') return officeText(read,format)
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

function children(parent:Element, name?:string) {
  const result:Element[] = []
  for (let node=parent.firstChild; node; node=node.nextSibling) {
    if (node.nodeType !== 1) continue
    const el = node as Element
    if (el.namespaceURI === parent.namespaceURI && (!name || el.localName === name)) result.push(el)
  }
  return result
}

// Follow the ordered slide/sheet list, never ZIP order or external relationships.
function officeText(read:Awaited<ReturnType<typeof openArchive>>, format:'pptx'|'xlsx') {
  const slides = format === 'pptx'
  const folder = slides ? 'ppt' : 'xl', main = slides ? 'presentation' : 'workbook'
  const kind = slides ? 'slide' : 'worksheet'
  const index = `${folder}/${main}.xml`, links = `${folder}/_rels/${main}.xml.rels`
  const metadata = read([index,links])
  const root = xmlRoot(metadata[index]), rels = xmlRoot(metadata[links])
  const base = 'http://schemas.openxmlformats.org'
  const ns = `${base}/${slides?'presentationml':'spreadsheetml'}/2006/main`
  const rel = `${base}/officeDocument/2006/relationships`
  if (root.localName !== main || root.namespaceURI !== ns || rels.localName !== 'Relationships' ||
      rels.namespaceURI !== base+'/package/2006/relationships') throw Error(format)
  const targets = new Map<string,Element>()
  let strings = ''
  for (const link of children(rels,'Relationship')) {
    const id = link.getAttribute('Id')
    if (!id || targets.has(id)) throw Error(format)
    targets.set(id,link)
    if (!slides && link.getAttribute('Type') === rel+'/sharedStrings') {
      if (strings) throw Error(format)
      strings = localTarget(link,'sharedStrings')
    }
  }
  function localTarget(link:Element, type:string) {
    const target = link.getAttribute('Target') || ''
    const path = target.startsWith('/') ? target.slice(1) : folder+'/'+target
    const allowed = type === 'sharedStrings' ? path === 'xl/sharedStrings.xml' :
      (slides ? /^ppt\/slides\/[\w.-]+\.xml$/ : /^xl\/worksheets\/[\w.-]+\.xml$/).test(path)
    if (!allowed || link.getAttribute('Type') !== rel+'/'+type || (link.getAttribute('TargetMode') || 'Internal') !== 'Internal') throw Error(format)
    return path
  }
  const lists = children(root,slides?'sldIdLst':'sheets')
  if (lists.length !== 1) throw Error(format)
  const parts = new Map<string,string>()
  for (const item of children(lists[0],slides?'sldId':'sheet')) {
    if (!slides && ['hidden','veryHidden'].includes(item.getAttribute('state') || '')) continue
    const link = targets.get(item.getAttributeNS(rel,'id') || '')
    if (!link) throw Error(format)
    const path = localTarget(link,kind)
    if (parts.has(path)) throw Error(format)
    if (parts.size >= 500) throw Error('limit')
    parts.set(path,item.getAttribute('name') || '')
  }
  const archive = read([...parts.keys(),...(strings?[strings]:[])])
  const shared:string[] = []
  if (strings) {
    const sst = xmlRoot(archive[strings])
    if (sst.localName !== 'sst' || sst.namespaceURI !== ns) throw Error(format)
    for (const item of children(sst,'si')) shared.push(cellString(item))
  }
  let remaining = 500000
  const sections:string[] = []
  for (const [path,name] of parts) {
    const page = xmlRoot(archive[path])
    if (page.namespaceURI !== ns || page.localName !== (slides?'sld':'worksheet')) throw Error(format)
    const text = slides ? slideText(page) : sheetText(page,shared,remaining)
    if (!text.trim()) continue
    const section = name ? name+'\n'+text : text
    remaining -= section.length + (sections.length ? 2 : 0)
    if (remaining < 0) throw Error('limit')
    sections.push(section)
  }
  if (!sections.length) throw Error(format)
  return sections.join('\n\n')
}

function slideText(page:Element) {
  const drawing = 'http://schemas.openxmlformats.org/drawingml/2006/main'
  if (['0','false'].includes(page.getAttribute('show') || '')) return ''
  const content = children(page,'cSld')[0]
  if (!content) throw Error('pptx')
  const tree = children(content,'spTree')[0]
  if (!tree) throw Error('pptx')
  const lines:string[] = []
  function visit(node:Element, depth:number) {
    if (depth > 64) throw Error('limit')
    if (node.namespaceURI === drawing && node.localName === 'p') {
      let line = ''
      for (const run of children(node)) {
        if (run.localName === 'br') line += '\n'
        if (run.localName === 'r' || run.localName === 'fld') line += children(run,'t')[0]?.textContent ?? ''
      }
      if (line.trim()) lines.push(line)
      return
    }
    for (let child=node.firstChild; child; child=child.nextSibling) {
      if (child.nodeType === 1) visit(child as Element,depth+1)
    }
  }
  visit(tree,0)
  return lines.join('\n')
}

function cellString(item:Element) {
  return children(item).map(el=>el.localName === 't' ? el.textContent :
    el.localName === 'r' ? children(el,'t')[0]?.textContent : '').join('')
}

function sheetText(page:Element, shared:string[], remaining:number) {
  const data = children(page,'sheetData')[0]
  if (!data) throw Error('xlsx')
  const rows:string[] = []
  for (const row of children(data,'row')) {
    if (['1','true'].includes(row.getAttribute('hidden') || '')) continue
    const cells:string[] = []
    for (const cell of children(row,'c')) {
      const type = cell.getAttribute('t')
      // Read stored values only. Never evaluate formulas or follow references.
      let value = children(cell,'v')[0]?.textContent ?? ''
      if (type === 'inlineStr') {
        const inline = children(cell,'is')[0]
        value = inline ? cellString(inline) : ''
      } else if (type === 's') {
        if (!/^\d+$/.test(value) || Number(value) >= shared.length) throw Error('xlsx')
        value = shared[Number(value)]
      } else if (type === 'b' && value) value = value === '1' ? 'TRUE' : 'FALSE'
      // A tiny sheet can reference the same large shared string thousands of times.
      remaining -= value.length + (cells.length ? 3 : 0)
      if (remaining < 0) throw Error('limit')
      cells.push(value)
    }
    if (cells.some(value=>value.trim())) rows.push(cells.join(' | '))
  }
  return rows.join('\n')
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
  } else {
    if (source === 'rtf') text = await rtfText(files)
    if (source === 'docx' || source === 'epub' || source === 'pptx' || source === 'xlsx') text = await archiveText(files,source)
    await write(doc,paper,source,text)
  }
  return doc.save()
}
