import {
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFArray,
  PDFHexString,
  type PDFObject,
  PDFDict,
  PDFString,
  PDFPage,
  PDFTextField,
  PDFCheckBox,
  PDFDropdown,
  PDFRadioGroup,
  degrees,
  rgb,
  pushGraphicsState,
  popGraphicsState,
  concatTransformationMatrix,
  rectangle,
  clip,
  endPath,
} from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { zipSync } from 'fflate'

import type { Job, Info, Result } from './model'
const key = PDFName.of
function check(ok: unknown, reason = 'input'): asserts ok {
  if (!ok) throw Error(reason)
}
export function pages(spec: string, count: number) {
  const result: number[] = []
  for (const item of (spec.trim() || 'all').split(',')) {
    const s = item.trim().toLowerCase()
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(s)
    check(match || ['all', 'odd', 'even'].includes(s), 'range')
    const start = match ? +match[1] : s === 'even' ? 2 : 1
    const end = match ? +(match[2] ?? match[1]) : count
    check(start >= 1 && end >= 1 && start <= count && end <= count, 'range')
    const step = !match && s !== 'all' ? 2 : start > end ? -1 : 1
    for (let n = start; step > 0 ? n <= end : n >= end; n += step) {
      check(result.length < 20000, 'limit')
      result.push(n - 1)
    }
  }
  check(result.length, 'range')
  return result
}
async function load(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true })
  check(doc.getPageCount(), 'range')
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict)
      check(!obj.has(key('ByteRange')) && obj.get(key('FT')) !== key('Sig'), 'signature')
  }
  check(!doc.catalog.lookupMaybe(key('AcroForm'), PDFDict)?.has(key('XFA')), 'form')
  return doc
}
function hasFields(doc: PDFDocument) {
  return doc.catalog.has(key('AcroForm')) && doc.getForm().getFields().length > 0
}
// Be conservative. A rendered white page can still contain meaningful text or scans.
function isBlank(p: PDFPage) {
  return ['Contents', 'Annots'].every((name) => {
    if (!p.node.has(key(name))) return true
    const items = p.node.lookup(key(name))
    return items instanceof PDFArray && items.size() === 0
  })
}
function inspect(doc: PDFDocument): Info {
  const fields = hasFields(doc)
    ? doc
        .getForm()
        .getFields()
        .map((f) => {
          const name = f.getName()
          if (f instanceof PDFTextField && !f.isPassword())
            return { name, value: f.getText() || '' }
          if (f instanceof PDFCheckBox)
            return { name, value: String(f.isChecked()), options: ['true', 'false'] }
          if (f instanceof PDFDropdown || f instanceof PDFRadioGroup)
            return { name, value: String(f.getSelected() ?? ''), options: f.getOptions() }
          return null
        })
        .filter((f) => f !== null)
    : []
  return {
    count: doc.getPageCount(),
    blankPages: doc.getPages().flatMap((page, i) => (isBlank(page) ? [i + 1] : [])),
    fields,
    title: doc.getTitle() || '',
    subject: doc.getSubject() || '',
    author: doc.getAuthor() || '',
    keywords: doc.getKeywords() || '',
  }
}
async function save(doc: PDFDocument) {
  check(doc.getPageCount() > 0, 'empty')
  const bytes = await doc.save({ addDefaultPage: false, updateFieldAppearances: false })
  check(
    (
      await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true })
    ).getPageCount() === doc.getPageCount(),
    'output',
  )
  return bytes
}
async function extract(doc: PDFDocument, indices: number[]) {
  const out = await PDFDocument.create()
  for (const p of await out.copyPages(doc, indices)) out.addPage(p)
  return save(out)
}
function bookmarkRanges(doc: PDFDocument) {
  const indices = new Map<PDFDict, number>(doc.getPages().map((page, i) => [page.node, i]))
  const named = new Map<string, PDFObject>()
  const legacy = doc.catalog.lookup(key('Dests'))
  const names = doc.catalog.lookup(key('Names'))
  // Both PDF trees can contain cycles in damaged files. Visit each node at most once.
  function walk(
    root: PDFObject | undefined,
    visit: (node: PDFDict, push: (child: PDFObject | undefined) => void) => void,
  ) {
    const seen = new Set<PDFDict>()
    const pending = [root]
    const push = (child: PDFObject | undefined) => {
      if (child instanceof PDFDict && !seen.has(child)) pending.push(child)
    }
    while (pending.length) {
      const node = pending.pop()
      if (!(node instanceof PDFDict) || seen.has(node)) continue
      seen.add(node)
      visit(node, push)
    }
  }
  if (names instanceof PDFDict)
    walk(names.lookup(key('Dests')), (node, push) => {
      const kids = node.lookup(key('Kids'))
      if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) push(kids.lookup(i))
      const pairs = node.lookup(key('Names'))
      if (!(pairs instanceof PDFArray)) return
      for (let i = 0; i + 1 < pairs.size(); i += 2) {
        const name = pairs.lookup(i)
        const value = pairs.lookup(i + 1)
        if (value && (name instanceof PDFString || name instanceof PDFHexString))
          named.set(name.decodeText(), value)
      }
    })
  const starts = new Set<number>([0])
  const outlines = doc.catalog.lookup(key('Outlines'))
  if (outlines instanceof PDFDict)
    walk(outlines.lookup(key('First')), (node, push) => {
      push(node.lookup(key('Next')))
      push(node.lookup(key('First')))
      let dest = node.lookup(key('Dest'))
      if (!dest) {
        const action = node.lookup(key('A'))
        if (!(action instanceof PDFDict) || action.lookup(key('S')) !== key('GoTo')) return
        dest = action.lookup(key('D'))
      }
      if (dest instanceof PDFName && legacy instanceof PDFDict) dest = legacy.lookup(dest)
      else if (dest instanceof PDFString || dest instanceof PDFHexString)
        dest = named.get(dest.decodeText())
      if (dest instanceof PDFDict) dest = dest.lookup(key('D'))
      if (!(dest instanceof PDFArray) || !dest.size()) return
      const page = dest.lookup(0)
      if (!(page instanceof PDFDict)) return
      const index = indices.get(page)
      if (index !== undefined) starts.add(index)
    })
  check(starts.size > 1, 'bookmarks')
  return [...starts]
    .sort((a, b) => a - b)
    .map((start, i, sorted) => `${start + 1}-${sorted[i + 1] ?? doc.getPageCount()}`)
}
// Map visible bottom-left coordinates to unrotated PDF user space.
function view(p: PDFPage) {
  const { x, y, width: w, height: h } = p.getCropBox()
  const r = ((p.getRotation().angle % 360) + 360) % 360
  const matrices: Record<number, [number, number, number, number, number, number]> = {
    0: [1, 0, 0, 1, x, y],
    90: [0, 1, -1, 0, x + w, y],
    180: [-1, 0, 0, -1, x + w, y + h],
    270: [0, -1, 1, 0, x, y + h],
  }
  check(matrices[r] && w > 0 && h > 0)
  const [a, b, c, d, e, f] = matrices[r]
  return {
    width: r % 180 ? h : w,
    height: r % 180 ? w : h,
    r,
    matrix: matrices[r],
    rect: (l: number, bottom: number, width: number, height: number) => {
      const x1 = a * l + c * bottom + e,
        y1 = b * l + d * bottom + f,
        x2 = x1 + a * width + c * height,
        y2 = y1 + b * width + d * height
      return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)]
    },
  }
}
async function poster(
  doc: PDFDocument,
  indices: number[],
  w: number,
  h: number,
  overlap: number,
  marks: boolean,
) {
  const out = await PDFDocument.create()
  const margin = marks ? 18 : 0
  const cw = w - 2 * margin,
    ch = h - 2 * margin
  check(overlap < Math.min(cw, ch), 'overlap')
  const dx = cw - overlap,
    dy = ch - overlap
  for (const index of indices) {
    const p = doc.getPage(index)
    check(!p.node.Annots()?.size(), 'annotations')
    const v = view(p),
      box = p.getCropBox()
    const unit = p.node.lookupMaybe(key('UserUnit'), PDFNumber)?.asNumber() ?? 1
    check(unit > 0)
    const width = v.width * unit,
      height = v.height * unit
    const cols = 1 + Math.ceil(Math.max(0, width - cw) / dx)
    const rows = 1 + Math.ceil(Math.max(0, height - ch) / dy)
    check(out.getPageCount() + rows * cols <= 500, 'limit')
    const embedded = p.node.Contents()
      ? await out.embedPage(p, {
          left: box.x,
          bottom: box.y,
          right: box.x + box.width,
          top: box.y + box.height,
        })
      : undefined
    for (let row = 0; row < rows; row++)
      for (let col = 0; col < cols; col++) {
        const sheet = out.addPage([w, h])
        if (embedded) {
          sheet.pushOperators(
            pushGraphicsState(),
            rectangle(margin, margin, cw, ch),
            clip(),
            endPath(),
          )
          sheet.drawPage(embedded, {
            x: margin - col * dx + ([180, 270].includes(v.r) ? width : 0),
            y: h - margin + row * dy - ([90, 180].includes(v.r) ? 0 : height),
            xScale: unit,
            yScale: unit,
            rotate: degrees(-v.r),
          })
          sheet.pushOperators(popGraphicsState())
        }
        if (!marks) continue
        // Adjacent sheets share a trim line halfway through the repeated strip.
        const left = margin + (col ? overlap / 2 : 0)
        const right = margin + (col === cols - 1 ? width - col * dx : cw - overlap / 2)
        const top = h - margin - (row ? overlap / 2 : 0)
        const bottom = h - margin - (row === rows - 1 ? height - row * dy : ch - overlap / 2)
        for (const x of [left, right])
          for (const y of [top, bottom]) {
            const sx = x === left ? -1 : 1,
              sy = y === top ? 1 : -1
            const edgeX = x === left ? margin : Math.min(w - margin, margin + width - col * dx)
            const edgeY = y === top ? h - margin : Math.max(margin, h - margin - height + row * dy)
            sheet.drawLine({
              start: { x: edgeX + sx * 3, y },
              end: { x: edgeX + sx * 12, y },
              thickness: 0.5,
            })
            sheet.drawLine({
              start: { x, y: edgeY + sy * 3 },
              end: { x, y: edgeY + sy * 12 },
              thickness: 0.5,
            })
          }
      }
  }
  return save(out)
}
async function impose(
  doc: PDFDocument,
  indices: number[],
  n: number,
  booklet: boolean,
  w: number,
  h: number,
) {
  check([2, 4, 6, 9, 16].includes(n))
  const out = await PDFDocument.create()
  const columns = Math.ceil(Math.sqrt(n)),
    rows = n / columns
  const order: number[] = []
  if (booklet) {
    const total = Math.ceil(indices.length / 4) * 4
    for (let i = 0; i < total / 2; i += 2)
      order.push(indices[total - i - 1], indices[i], indices[i + 1], indices[total - i - 2])
  } else order.push(...indices)
  let sheet: PDFPage
  for (const [i, index] of order.entries()) {
    if (i % n === 0) sheet = out.addPage([w, h])
    if (index === undefined) continue
    const p = doc.getPage(index)
    check(!p.node.Annots()?.size(), 'annotations')
    if (!p.node.Contents()) continue
    const { width, height, r } = view(p),
      box = p.getCropBox()
    const embedded = await out.embedPage(p, {
      left: box.x,
      bottom: box.y,
      right: box.x + box.width,
      top: box.y + box.height,
    })
    const cw = w / columns,
      ch = h / rows,
      s = Math.min(cw / width, ch / height)
    const x = (i % columns) * cw + (cw - width * s) / 2,
      y = h - (Math.floor((i % n) / columns) + 1) * ch + (ch - height * s) / 2
    sheet!.drawPage(embedded, {
      x: x + ([180, 270].includes(r) ? width * s : 0),
      y: y + ([90, 180].includes(r) ? height * s : 0),
      xScale: s,
      yScale: s,
      rotate: degrees(-r),
    })
  }
  return save(out)
}

function editPageLabels(doc: PDFDocument, selected: Set<number>, args: Job['args']) {
  const start = Number(args.start)
  const prefix = (args.prefix ?? '').normalize()
  check(['D', 'R', 'r', 'A', 'a'].includes(args.style) && prefix.length <= 100)
  check(Number.isInteger(start) && start >= 1 && start <= 10000)
  const ctx = doc.context
  const rules = new Map<number, PDFDict>([[0, ctx.obj({ S: 'D' })]])
  const root = doc.catalog.lookup(key('PageLabels'))
  // Existing number trees may have several levels. Avoid traversing cycles in damaged files.
  if (root && selected.size < doc.getPageCount()) {
    const pending = [root]
    const seen = new Set<PDFDict>()
    while (pending.length) {
      const node = pending.pop()
      check(node instanceof PDFDict && !seen.has(node))
      seen.add(node)
      const kids = node.lookupMaybe(key('Kids'), PDFArray)
      if (kids) for (let i = 0; i < kids.size(); i++) pending.push(kids.lookup(i, PDFDict))
      const nums = node.lookupMaybe(key('Nums'), PDFArray)
      if (nums) for (let i = 0; i < nums.size(); i += 2)
        rules.set(nums.lookup(i, PDFNumber).asNumber(), nums.lookup(i + 1, PDFDict))
    }
  }
  const nums = ctx.obj([])
  const label = ctx.obj({ S: args.style, P: PDFHexString.fromText(prefix) })
  let previous = 0, next = start
  for (let i = 0; i < doc.getPageCount(); i++) {
    if (rules.has(i)) previous = i
    const edited = selected.has(i)
    if (edited) {
      if (!selected.has(i - 1)) {
        const rule = label.clone()
        rule.set(key('St'), PDFNumber.of(next))
        nums.push(PDFNumber.of(i))
        nums.push(rule)
      }
      next++
    } else if (rules.has(i) || selected.has(i - 1)) {
      // Restore the original sequence after every edited range, including prefix-only labels.
      const rule = rules.get(previous)!.clone()
      if (rule.has(key('S'))) {
        const first = rule.lookupMaybe(key('St'), PDFNumber)?.asNumber() ?? 1
        rule.set(key('St'), PDFNumber.of(first + i - previous))
      }
      nums.push(PDFNumber.of(i))
      nums.push(rule)
    }
  }
  doc.catalog.set(key('PageLabels'), ctx.obj({ Nums: nums }))
}

function setInitialView(doc: PDFDocument, a: Job['args']) {
  check(a.layout || a.mode || a.page, 'view')
  if (a.layout) {
    check(['SinglePage', 'OneColumn', 'TwoColumnLeft', 'TwoColumnRight', 'TwoPageLeft', 'TwoPageRight'].includes(a.layout))
    doc.catalog.set(key('PageLayout'), key(a.layout))
  }
  if (a.mode) {
    check(['UseNone', 'UseOutlines', 'UseThumbs', 'FullScreen', 'UseOC', 'UseAttachments'].includes(a.mode))
    doc.catalog.set(key('PageMode'), key(a.mode))
  }
  if (a.page) {
    const n = Number(a.page)
    check(Number.isInteger(n) && n >= 1 && n <= doc.getPageCount(), 'range')
    const ref = doc.getPage(n - 1).ref
    check(['Fit', 'FitH', 'XYZ'].includes(a.zoom))
    const dest = a.zoom === 'Fit' ? [ref, 'Fit'] : a.zoom === 'FitH' ? [ref, 'FitH', null] : [ref, 'XYZ', null, null, 1]
    doc.catalog.set(key('OpenAction'), doc.context.obj(dest))
  }
}

function addLink(p: PDFPage, url: URL, rect: number[]) {
  check(['https:', 'http:'].includes(url.protocol), 'url')
  const ctx = p.doc.context
  const annotation = ctx.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: rect,
    Border: [0, 0, 0],
    A: {
      Type: 'Action',
      S: 'URI',
      URI: PDFString.of(url.href.replaceAll('(', '%28').replaceAll(')', '%29').replaceAll('\\', '%5C')),
    },
  })
  p.node.addAnnot(ctx.register(annotation))
}

function filenameFromText(text: string) {
  for (const line of text.split('\n')) {
    const cleaned = line.normalize().replace(/[\p{Cc}\p{Cf}<>:"/\\|?*]+/gu, ' ').replace(/\s+/g, ' ').trim()
    // Even 60 four-byte code points leave room for the extension on byte-limited filesystems.
    const stem = [...cleaned].slice(0, 60).join('').replace(/^[. ]+|[. ]+$/g, '').replace(/\.pdf$/i, '').replace(/[. ]+$/g, '')
    if (!/\p{L}/u.test(stem) || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(\.|$)/i.test(stem)) continue
    return `${stem}.pdf`
  }
}

type Reader = Pick<typeof import('../convert/export'), 'load' | 'memory' | 'textOf'>
type Engine = Awaited<ReturnType<Reader['load']>>

function linkPage(e: Engine, memory: Reader['memory'], page: number, p: PDFPage) {
  const text = e.FPDFText_LoadPage(page)
  check(text)
  const heap = e.pdfium.wasmExports
  let web = 0, ptr = 0, added = 0
  try {
    web = e.FPDFLink_LoadWebLinks(text)
    check(web)
    const count = e.FPDFLink_CountWebLinks(web)
    check(count <= 2000, 'limit')
    if (!count) return 0
    ptr = heap.malloc(8192)
    check(ptr, 'limit')
    const occupied = []
    for (const ref of p.node.Annots()?.asArray() ?? []) {
      const annot = p.doc.context.lookup(ref)
      if (!(annot instanceof PDFDict)) continue
      const rect = annot.lookup(key('Rect'))
      if (rect instanceof PDFArray && rect.size() === 4) occupied.push(rect.asRectangle())
    }
    const decoder = new TextDecoder('utf-16le')
    for (let i = 0; i < count; i++) {
      const length = e.FPDFLink_GetURL(web, i, ptr, 4096)
      if (length <= 1 || length >= 4096) continue
      const raw = decoder.decode(memory(e).subarray(ptr, ptr + 2 * (length - 1)))
      if (!/^https?:\/\//i.test(raw) || !URL.canParse(raw)) continue
      const url = new URL(raw)
      if (url.username || url.password) continue
      const boxes = []
      const n = e.FPDFLink_CountRects(web, i)
      if (n < 1 || n > 64) continue
      for (let j = 0; j < n; j++) {
        if (!e.FPDFLink_GetRect(web, i, j, ptr, ptr + 8, ptr + 16, ptr + 24)) break
        // PDFium returns unrotated user-space coordinates, also used by /Rect.
        const [left, top, right, bottom] = new Float64Array(memory(e).buffer, ptr, 4)
        if (!(left < right && bottom < top)) break
        if (occupied.some(({ x, y, width, height }) =>
          left < x + width && right > x && bottom < y + height && top > y)) break
        boxes.push([left, bottom, right, top])
      }
      if (boxes.length !== n) continue
      for (const box of boxes) addLink(p, url, box)
      added++
    }
    return added
  } finally {
    if (ptr) heap.free(ptr)
    if (web) e.FPDFLink_CloseWebLinks(web)
    e.FPDFText_ClosePage(text)
  }
}

async function processText(op: 'autoLink' | 'autoName', bytes: Uint8Array, doc: PDFDocument,
  selected: Set<number>, { load, memory, textOf }: Reader): Promise<Result> {
  const e = await load()
  const heap = e.pdfium.wasmExports
  const ptr = heap.malloc(bytes.length)
  check(ptr, 'limit')
  let handle = 0, links = 0
  try {
    memory(e).set(bytes, ptr)
    handle = e.FPDF_LoadMemDocument(ptr, bytes.length, '')
    check(handle && e.FPDF_GetPageCount(handle) === doc.getPageCount())
    for (const i of selected) {
      const page = e.FPDF_LoadPage(handle, i)
      check(page)
      try {
        if (op === 'autoName') {
          const filename = filenameFromText(textOf(e, page))
          if (filename) return { bytes, download: 'pdf', filename }
        } else {
          links += linkPage(e, memory, page, doc.getPage(i))
          check(links <= 20000, 'limit')
        }
      } finally { e.FPDF_ClosePage(page) }
    }
  } finally {
    if (handle) e.FPDF_CloseDocument(handle)
    heap.free(ptr)
  }
  check(links, op === 'autoName' ? 'noText' : 'noLinks')
  return { bytes: await save(doc), links }
}

export async function execute(
  { op, bytes, args: a, files }: Job,
  readFont: () => Promise<Uint8Array>,
  reader: () => Promise<Reader> = () => import('../convert/export'),
): Promise<Result> {
  const doc = await load(bytes),
    original = doc.getPages(),
    count = original.length
  if (op === 'inspect') return { info: inspect(doc) }
  const number = (k: string, min = 0, max = 14400) => {
    const v = Number(a[k])
    check(a[k]?.trim() && v >= min && v <= max)
    return v
  }
  const font = async () => {
    doc.registerFontkit(fontkit)
    // Subsetting this Noto Sans build preserves extracted text but drops visible glyphs.
    return doc.embedFont(await readFont(), { features: { liga: false, clig: false } })
  }
  if (op === 'initialView') {
    setInitialView(doc, a)
  } else if (op === 'pageLabels') {
    editPageLabels(doc, new Set(pages(a.range || '', count)), a)
  } else if (op === 'metadata') {
    doc.setTitle(a.title)
    doc.setAuthor(a.author)
    doc.setSubject(a.subject)
    doc.setKeywords([a.keywords])
  } else if (op === 'flatten' || op === 'fill') {
    check(hasFields(doc), 'form')
    const form = doc.getForm()
    if (op === 'flatten') {
      if (form.getFields().some((f) => f.needsAppearancesUpdate()))
        form.updateFieldAppearances(await font())
      form.flatten({ updateFieldAppearances: false })
    } else {
      const field = form.getField(a.field)
      check(!field.isReadOnly(), 'form')
      if (field instanceof PDFTextField && !field.isPassword()) {
        field.setText(a.value.normalize())
        field.updateAppearances(await font())
      } else if (field instanceof PDFCheckBox) {
        if (a.value === 'true') field.check()
        else field.uncheck()
      } else if (field instanceof PDFDropdown || field instanceof PDFRadioGroup) {
        check(field.getOptions().includes(a.value), 'input')
        field.select(a.value)
        if (field instanceof PDFDropdown) field.updateAppearances(await font())
      } else throw Error('form')
    }
  } else if (op === 'split') {
    check(!hasFields(doc), 'form')
    const specs =
      a.mode === 'bookmarks' ? bookmarkRanges(doc) : a.range?.trim() ? a.range.split(';') : null
    check((specs?.length ?? count) <= 500, 'limit')
    let total = 0
    const groups = specs
      ? specs.map((s) => {
          check(s.trim(), 'range')
          const group = pages(s, count)
          total += group.length
          check(total <= 20000, 'limit')
          return group
        })
      : original.map((_, i) => [i])
    const parts: Record<string, Uint8Array> = {}
    let size = 0
    for (const [i, group] of groups.entries()) {
      const part = await extract(doc, group)
      size += part.length
      check(size <= 200 * 1024 * 1024, 'limit')
      parts[`part-${String(i + 1).padStart(3, '0')}.pdf`] = part
    }
    return { bytes: zipSync(parts, { level: 0 }), download: 'zip' }
  } else {
    const ids = pages(a.range || '', count),
      selected = new Set(ids)
    if (op === 'autoLink' || op === 'autoName') return processText(op, bytes, doc, selected, await reader())
    const paper = (): [number, number] => [number('w', 10), number('h', 10)]
    if (
      [
        'extract',
        'duplicate',
        'delete',
        'removeBlank',
        'replace',
        'nup',
        'booklet',
        'poster',
      ].includes(op)
    )
      check(!hasFields(doc), 'form')
    if (op === 'poster')
      return { bytes: await poster(doc, ids, ...paper(), number('overlap'), a.marks === 'on') }
    if (op === 'removeBlank')
      check(a.range?.trim() && ids.every((i) => isBlank(original[i])), 'blank')
    if (op === 'extract') return { bytes: await extract(doc, ids), download: 'pdf' }
    if (op === 'nup' || op === 'booklet')
      return {
        bytes: await impose(
          doc,
          ids,
          op === 'booklet' ? 2 : number('n'),
          op === 'booklet',
          ...paper(),
        ),
      }
    if (op === 'merge' || op === 'replace' || op === 'blank') {
      const pos = op === 'replace' ? ids[0] : a.after ? number('after', 0, count) : count
      check(Number.isInteger(pos), 'range')
      if (op === 'blank') doc.insertPage(pos, paper())
      else {
        check(files.length, 'input')
        const imports: PDFPage[] = []
        for (const file of files) {
          const src = await load(new Uint8Array(await file.arrayBuffer()))
          check(!hasFields(src), 'form')
          imports.push(...(await doc.copyPages(src, pages(a.source || '', src.getPageCount()))))
        }
        if (op === 'replace') {
          check(imports.length === ids.length && selected.size === ids.length, 'match')
          ids.forEach((i, j) => {
            doc.removePage(i)
            doc.insertPage(i, imports[j])
          })
        } else imports.forEach((p, i) => doc.insertPage(pos + i, p))
      }
    } else if (op === 'order') {
      check(ids.length === count && selected.size === count, 'range')
      // Materialize inherited page properties before moving leaves between parents.
      for (const p of original)
        for (const prop of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
          const v = p.node.getInheritableAttribute(key(prop))
          if (v) p.node.set(key(prop), v)
        }
      for (let i = count - 1; i >= 0; i--) doc.removePage(i)
      for (const id of ids) doc.addPage(original[id])
    } else if (op === 'delete' || op === 'removeBlank' || op === 'duplicate') {
      if (op !== 'duplicate') check(selected.size < count, 'empty')
      for (const i of [...selected].sort((x, y) => y - x)) {
        if (op !== 'duplicate') doc.removePage(i)
        else doc.insertPage(i + 1, (await doc.copyPages(doc, [i]))[0])
      }
    } else {
      const typeface = ['header', 'footer', 'numbers', 'text', 'watermark', 'link'].includes(op)
        ? await font()
        : null
      const supported = typeface ? new Set(typeface.getCharacterSet()) : null
      const image =
        op === 'image'
          ? await (async () => {
              check(files[0])
              const data = new Uint8Array(await files[0].arrayBuffer())
              return data[0] === 137 ? doc.embedPng(data) : doc.embedJpg(data)
            })()
          : null
      for (const i of selected) {
        const p = original[i],
          v = view(p)
        if (op === 'rotate') {
          p.setRotation(degrees((v.r + number('angle')) % 360))
          continue
        }
        if (op === 'crop') {
          const l = number('left'),
            b = number('bottom'),
            w = v.width - l - number('right'),
            h = v.height - b - number('top')
          check(w > 0 && h > 0)
          const [x, y, x2, y2] = v.rect(l, b, w, h)
          p.setCropBox(x, y, x2 - x, y2 - y)
          continue
        }
        if (op === 'resize') {
          check(!p.node.Annots()?.size(), 'annotations')
          const [w, h] = paper(),
            s = Math.min(w / v.width, h / v.height),
            box = p.getCropBox()
          const width = v.r % 180 ? h : w,
            height = v.r % 180 ? w : h
          // Clip in original coordinates so fitting a cropped page never reveals its margins.
          if (p.node.Contents()) {
            p.node.normalize()
            const before = doc.context.contentStream([
              pushGraphicsState(),
              concatTransformationMatrix(
                s,
                0,
                0,
                s,
                (width - box.width * s) / 2 - box.x * s,
                (height - box.height * s) / 2 - box.y * s,
              ),
              rectangle(box.x, box.y, box.width, box.height),
              clip(),
              endPath(),
            ])
            check(
              p.node.wrapContentStreams(
                doc.context.register(before),
                doc.context.getPopGraphicsStateContentStream(),
              ),
              'output',
            )
          }
          p.setMediaBox(0, 0, width, height)
          p.setCropBox(0, 0, width, height)
          for (const k of ['TrimBox', 'ArtBox', 'BleedBox']) p.node.delete(key(k))
          continue
        }
        const opacity = number('opacity', 1, 100) / 100
        const color = rgb(
          ...([1, 3, 5].map((k) => parseInt((a.color || '#000000').slice(k, k + 2), 16) / 255) as [
            number,
            number,
            number,
          ]),
        )
        p.pushOperators(pushGraphicsState(), concatTransformationMatrix(...v.matrix))
        if (typeface) {
          const text = a.text
            .replaceAll('{page}', String(i + 1))
            .replaceAll('{total}', String(count))
            .normalize()
          check(text.trim() && !/[\r\n]/.test(text))
          check(
            [...text].every((c) => supported?.has(c.codePointAt(0)!)),
            'glyph',
          )
          const size = number('size', 1, 500),
            width = typeface.widthOfTextAtSize(text, size)
          if (op === 'watermark') {
            const angle = a.angle ? number('angle', -90, 90) : 0
            const radians = angle * Math.PI / 180
            const cos = Math.cos(radians), sin = Math.sin(radians)
            const centerY = v.height * (a.position === 'top' ? .75 : a.position === 'bottom' ? .25 : .5)
            const halfHeight = (Math.abs(width * sin) + size * cos) / 2
            check(width * cos + Math.abs(size * sin) <= v.width + .01 &&
              halfHeight <= Math.min(centerY, v.height - centerY) + .01, 'bounds')
            p.drawText(text, {
              x: (v.width - width * cos + size * sin) / 2,
              y: centerY - (width * sin + size * cos) / 2,
              size, color, opacity, font: typeface, rotate: degrees(angle),
            })
            p.pushOperators(popGraphicsState())
            continue
          }
          const manual = op === 'text' || op === 'link'
          const x = manual ? number('x') : (v.width - width) / 2
          const y = manual
            ? number('y')
            : op === 'header'
              ? v.height - size - 18
              : 18
          check(x >= 0 && y >= 0 && x + width <= v.width + 0.01 && y + size <= v.height, 'bounds')
          p.drawText(text, { x, y, size, color, opacity, font: typeface })
          if (op === 'link') {
            addLink(p, new URL(a.url), v.rect(x, y - size * 0.25, width, size * 1.25))
          }
        } else {
          const x = number('x'),
            y = number('y'),
            width = number('w', 1),
            height = image ? (width * image.height) / image.width : number('h', 1)
          check(x + width <= v.width && y + height <= v.height, 'bounds')
          if (image) p.drawImage(image, { x, y, width, height, opacity })
          else if (a.shape === 'line')
            p.drawLine({
              start: { x, y },
              end: { x: x + width, y: y + height },
              color,
              opacity,
              thickness: 2,
            })
          else if (a.shape === 'ellipse')
            p.drawEllipse({
              x: x + width / 2,
              y: y + height / 2,
              xScale: width / 2,
              yScale: height / 2,
              borderWidth: 2,
              borderColor: color,
              borderOpacity: opacity,
            })
          else
            p.drawRectangle({
              x,
              y,
              width,
              height,
              borderWidth: 2,
              borderColor: color,
              borderOpacity: opacity,
            })
        }
        p.pushOperators(popGraphicsState())
      }
    }
  }
  return { bytes: await save(doc) }
}
