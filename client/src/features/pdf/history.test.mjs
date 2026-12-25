import { test } from 'node:test'
import assert from 'node:assert/strict'
import { append, inspectFile, pdfFile } from './history.ts'

const snapshot = (label, size = 1) => ({ label, file: { size } })

test('undo followed by a new edit discards only the redo branch', () => {
  const initial = { entries: [snapshot('source'), snapshot('a'), snapshot('b')], index: 1 }
  const next = append(initial, snapshot('c'))
  assert.deepEqual(next.entries.map(x => x.label), ['source', 'a', 'c'])
  assert.equal(initial.entries[2].label, 'b')
  assert.equal(next.index, 2)
})

test('history evicts oldest edits and retains original and latest', () => {
  const source = snapshot('source')
  let state = { entries: [source], index: 0 }
  for (let i = 0; i < 30; i++) state = append(state, snapshot(i))
  assert.equal(state.entries.length, 18)
  state = append(state, snapshot('large', 192 * 1024 ** 2))
  assert.deepEqual(state.entries.map(x => x.label), ['source', 'large'])
  assert.equal(state.entries[0], source)
})

test('ingress validates content and flags signatures before editing', async () => {
  const data = new TextEncoder().encode('%PDF-1.7\n/FT /Sig')
  const file = pdfFile(data, 'test.pdf')
  data.fill(0)
  assert.equal(await inspectFile(file), 'signature')
  assert.equal(await inspectFile(new File(['bad'], 'test.pdf')), 'format')
  assert.equal(await inspectFile({ size: 129 * 1024 ** 2 }), 'size')
  assert.throws(() => pdfFile(data, 'bad.pdf'))
})
