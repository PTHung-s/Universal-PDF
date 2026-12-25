import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pageHistory } from './viewer-navigation.ts'

test('back and forward revisit jumps without recording SDK echoes', () => {
  const history = pageHistory(20)
  assert.equal(history.move(-1), undefined)
  history.visit(13)
  history.visit(5)
  assert.equal(history.move(-1), 13)
  assert.equal(history.visit(13), false)
  assert.equal(history.canForward, true)
  assert.equal(history.move(-1), 1)
  assert.equal(history.canBack, false)
  assert.equal(history.move(1), 13)
  assert.equal(history.move(1), 5)
  assert.equal(history.move(1), undefined)
})

test('only a new valid page truncates the forward branch', () => {
  const history = pageHistory(10)
  history.visit(4)
  history.visit(6)
  history.move(-1)
  for (const page of [0, -1, 1.5, NaN, 11, 4]) assert.equal(history.visit(page), false)
  assert.equal(history.canForward, true)
  assert.equal(history.visit(9), true)
  assert.equal(history.canForward, false)
  assert.equal(history.move(-1), 4)
})

test('long scrolls retain the last hundred visits per document', () => {
  const history = pageHistory(300)
  for (let page = 2; page <= 300; page++) history.visit(page)
  while (history.canBack) history.move(-1)
  assert.equal(history.page, 201)
  assert.equal(pageHistory(300).canBack, false)
})
