import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PDFDocument, PDFName, degrees } from 'pdf-lib'
import { execute } from './engine.ts'
import * as reader from '../convert/export.ts'

globalThis.fetch = async (url) => {
  assert.equal(url, '/pdfium.wasm')
  return new Response(await readFile('node_modules/@embedpdf/snippet/dist/pdfium.wasm'))
}
const run = (op, bytes, range = '') =>
  execute({ op, bytes, args: { range }, files: [] }, undefined, async () => reader)
const doc = await PDFDocument.create()
doc.addPage()
doc.addPage().drawText('CON\nQuarterly: Report / Q1?.pdf', { x: 40, y: 670, size: 16 })
const page = doc.addPage()
page.setRotation(degrees(90))
page.drawText('Visit https://example.org/test?q=1 now', { x: 40, y: 420, size: 16 })
page.drawText('hello@example.org', { x: 40, y: 350, size: 16 })
doc.addPage().drawText('Other http://example.com', { x: 40, y: 400, size: 16 })
const bytes = await doc.save()

test('name a byte-identical copy using safe text from the requested pages', async () => {
  const copy = await run('autoName', bytes)
  assert.equal(copy.filename, 'Quarterly Report Q1.pdf')
  assert.equal(copy.download, 'pdf')
  assert.deepEqual(copy.bytes, bytes)
  assert.match((await run('autoName', bytes, '4,2')).filename, /^Other /)
  await assert.rejects(run('autoName', bytes, '1'), /noText/)
})

test('link only new HTTP(S) URLs on selected pages, preserving rotated geometry', async () => {
  const result = await run('autoLink', bytes, '3,3')
  assert.equal(result.links, 1)
  const output = await PDFDocument.load(result.bytes)
  assert.equal(output.getPage(3).node.Annots()?.size() ?? 0, 0)
  const annots = output.getPage(2).node.Annots()
  assert.equal(annots.size(), 1)
  const annot = annots.lookup(0)
  const key = PDFName.of
  assert.equal(annot.lookup(key('Subtype')), key('Link'))
  assert.equal(annot.lookup(key('A')).lookup(key('URI')).decodeText(), 'https://example.org/test?q=1')
  const {x, y, width, height} = annot.lookup(key('Rect')).asRectangle()
  assert.ok(x > 60 && x < 90 && y < 425 && y + height > 425 && width > 100)
  await assert.rejects(run('autoLink', result.bytes, '3'), /noLinks/)
  assert.equal((await run('autoLink', result.bytes)).links, 1)
})
