import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { DOMParser } from '@xmldom/xmldom'
import { PdfAnnotationSubtype as Kind } from '@embedpdf/models'
import { decodeAnnotations, decodeXfdf, encodeAnnotations, encodeXfdf } from './viewer-annotations.ts'

before(() => { globalThis.DOMParser = DOMParser })
after(() => { delete globalThis.DOMParser })
const page = { size: {width: 200, height: 300}, boxes: {crop: {left: 20, bottom: -10}}, rotation: 0 }
const doc = { pages: [page, page] }
const rect = { origin: { x: 5, y: 7 }, size: { width: 25, height: 12 } }
const note = { id: 'n1', type: Kind.TEXT, pageIndex: 0, rect, author: 'Lê <"A">', contents: 'Ghi chú & <x>\nB', flags: ['print','lockedContents'] }
const wrap = data => `<xfdf xmlns="http://ns.adobe.com/xfdf/"><annots>${data}</annots></xfdf>`
const text = '<text name="n" page="0" rect="25,271,50,283"><contents>Note</contents></text>'

test('review JSON keeps binary stamps and dates and rejects collisions', async () => {
  const stamp = {annotation: {...note, type: Kind.STAMP, created: new Date(0)}, ctx: {data: new Uint8Array([0, 255]).buffer, mimeType:'image/png'}}
  const json = await encodeAnnotations([stamp]).text()
  assert.deepEqual(decodeAnnotations(json, 1, new Set()), [stamp])
  assert.throws(() => decodeAnnotations(json, 1, new Set(['n1'])))
})

test('XFDF uses PDF coordinates and preserves plain text, replies and locks', async () => {
  const reply = {...note, id: 'r', inReplyToId: 'n1', replyType: 1, state: 'Completed', stateModel: 'Review'}
  const {blob, skipped} = encodeXfdf([{annotation:note}, {annotation:reply}, {annotation:{...note,type:Kind.LINK}}], doc)
  assert.equal(skipped, 1)
  assert.equal(blob.type, 'application/vnd.adobe.xfdf')
  const xml = await blob.text()
  assert.match(xml, /rect="25,271,50,283"/)
  assert.match(xml, /&lt;x&gt;/)
  const [first, second] = decodeXfdf(xml, doc, new Set())
  for (const [key, value] of Object.entries(note)) assert.deepEqual(first.annotation[key], value)
  assert.equal(second.annotation.inReplyToId, note.id)
  assert.equal(second.annotation.replyType, 1)
  assert.equal(second.annotation.state, 'Completed')
  assert.equal(second.annotation.stateModel, 'Review')
})

test('XFDF geometry round trips each page rotation, shape and markup type', async () => {
  for (const rotation of [0,1,2,3]) {
    const pdf = {pages: [page, {...page, rotation}]}
    const kinds = [Kind.SQUARE, Kind.CIRCLE, Kind.HIGHLIGHT, Kind.UNDERLINE, Kind.SQUIGGLY, Kind.STRIKEOUT]
    const items = kinds.map((type, i) => ({annotation: {...note, id:String(i), type, pageIndex:1, opacity:0.5,
      ...(i < 2 ? {color:'#FF0000', strokeColor:'#000000', strokeWidth:2} : {segmentRects:[rect, rect]})}}))
    const xml = await encodeXfdf(items, pdf).blob.text()
    if (rotation === 0) assert.match(xml, /coords="25,283,50,283,25,271,50,271,/)
    const result = decodeXfdf(xml, pdf, new Set())
    items.forEach(({annotation}, i) => {
      for (const [key, value] of Object.entries(annotation)) assert.deepEqual(result[i].annotation[key], value)
    })
  }
})

test('XFDF rejects external resources, invalid geometry, duplicate IDs and unsupported or broken threads', () => {
  for (const xml of [
    '<!DOCTYPE xfdf SYSTEM "file:///external">' + wrap(text), wrap(text).replace('ns.adobe.com','bad'),
    wrap(text + '<link/>'), wrap(text.replace('Note','<script/>')), wrap(text + text), wrap(''),
    wrap(text.replace('page="0"','page="2"')), wrap(text.replace('25,','NaN,')), wrap(text.replace('25,','51,')),
    wrap(text.replace('name="n"','name="constructor"')), wrap(text.replace('<text','<text inreplyto="n"')),
    wrap(text.replace('<text','<text inreplyto="missing"')), wrap(text.replace('<text','<text color="url(example)"')),
    wrap('<highlight name="h" page="0" rect="1,2,3,4" coords="1,2,3"/>'),
  ]) assert.throws(() => decodeXfdf(xml, doc, new Set()), xml)
  assert.throws(() => decodeXfdf(wrap(text), doc, new Set(['n'])))
  assert.throws(() => encodeXfdf([{annotation: {...note, type:Kind.STAMP}}], doc))
})
