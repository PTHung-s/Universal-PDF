import test from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument, PDFName, PDFHexString } from 'pdf-lib'
import { execute } from './engine.ts'

const key = PDFName.of
const doc = await PDFDocument.create()
for (let i = 0; i < 6; i++) doc.addPage()
doc.catalog.set(key('PageLabels'), doc.context.obj({ Kids: [
  { Nums: [0, { S: 'r', St: 3 }] },
  { Nums: [4, { P: PDFHexString.fromText('Appendix') }] },
] }))
doc.catalog.set(key('OpenAction'), doc.context.obj([doc.getPage(0).ref, 'Fit']))
const bytes = await doc.save()
async function run(op, args) {
  const result = await execute({ op, bytes, args, files: [] })
  return PDFDocument.load(result.bytes)
}

test('selected label runs retain nested original numbering and prefix-only labels outside edits', async () => {
  const out = await run('pageLabels', { range: '5,2-3', style: 'A', prefix: 'Chương ', start: '8' })
  const nums = out.catalog.lookup(key('PageLabels')).lookup(key('Nums'))
  const rules = []
  for (let i = 0; i < nums.size(); i += 2) {
    const rule = nums.lookup(i + 1)
    rules.push([nums.lookup(i).asNumber(), rule.lookup(key('S'))?.decodeText(),
      rule.lookup(key('St'))?.asNumber(), rule.lookup(key('P'))?.decodeText()])
  }
  assert.deepEqual(rules, [
    [0, 'r', 3, undefined], [1, 'A', 8, 'Chương '], [3, 'r', 6, undefined],
    [4, 'A', 10, 'Chương '], [5, undefined, undefined, 'Appendix'],
  ])
  for (const style of ['r', 'R', 'D', 'a', 'A']) {
    const changed = await run('pageLabels', { style, start: '1' })
    const labels = changed.catalog.lookup(key('PageLabels')).lookup(key('Nums'))
    assert.equal(labels.size(), 2)
    assert.equal(labels.lookup(1).lookup(key('S')), key(style))
  }
  await assert.rejects(run('pageLabels', { style: 'D', start: '0' }), /input/)
  await assert.rejects(run('pageLabels', { style: 'X', start: '1' }), /input/)
})

test('opening view preserves omitted preferences and uses page references for explicit destinations', async () => {
  const out = await run('initialView', { layout: 'TwoColumnRight', mode: 'UseOutlines' })
  assert.equal(out.catalog.lookup(key('PageLayout')), key('TwoColumnRight'))
  assert.equal(out.catalog.lookup(key('PageMode')), key('UseOutlines'))
  assert.equal(out.catalog.lookup(key('OpenAction')).get(0), out.getPage(0).ref)
  for (const [zoom, size] of [['Fit', 2], ['FitH', 3], ['XYZ', 5]]) {
    const updated = await run('initialView', { page: '4', zoom })
    const dest = updated.catalog.lookup(key('OpenAction'))
    assert.equal(dest.get(0), updated.getPage(3).ref)
    assert.equal(dest.lookup(1), key(zoom))
    assert.equal(dest.size(), size)
    if (zoom === 'XYZ') assert.equal(dest.lookup(4).asNumber(), 1)
  }
  await assert.rejects(run('initialView', { page: '7', zoom: 'Fit' }), /range/)
  await assert.rejects(run('initialView', {}), /view/)
  await assert.rejects(run('initialView', { mode: 'Invalid' }), /input/)
})
