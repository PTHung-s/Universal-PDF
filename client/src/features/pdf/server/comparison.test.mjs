import { test } from 'node:test'
import assert from 'node:assert/strict'
import { comparePages, comparisonPages, comparisonReport } from './comparison.ts'

const en = text => text
const sample = page => ({from: 1, to: 2, page, status: 'unchanged'})

test('accepts single pages and ranges, preserving selection order and deduplicating', () => {
  assert.deepEqual(comparisonPages('1500'), [1500])
  assert.deepEqual(comparisonPages('5, 1 - 3, 3-4'), [5, 1, 2, 3, 4])
  assert.equal(comparisonPages('1-12').length, 12)
  for (const input of ['', '1,', '0', '1.2', '1e2', '1501', '3-2', '1-13', '1-12,55']) assert.deepEqual(comparisonPages(input), [])
})

test('requests one page at a time, preserving page and status in print order', async () => {
  const calls = []
  const results = await comparePages([2, 4, 1], new AbortController().signal, en, async (page, index) => {
    assert.equal(calls.length, index)
    await Promise.resolve()
    calls.push(page)
    return {...sample(page), status: ['changed', 'removed', 'unchanged'][index]}
  })
  assert.deepEqual(calls, [2, 4, 1])
  const html = comparisonReport(results, 'a.pdf', 'en')
  assert.match(html, /Pages with differences · 2 \/ 3.*Page 2 · Changed.*Page 4 · Page removed.*Page 1 · Unchanged/s)
  assert.match(html, /break-before:page/)
})

test('cancellation, failed requests and oversized images stop the batch before the next page', async () => {
  for (const mode of ['cancel', 'failure', 'size']) {
    const controller = new AbortController()
    const calls = []
    await assert.rejects(comparePages([1, 2, 3], controller.signal, en, async page => {
      calls.push(page)
      if (mode === 'size') return {...sample(page), diff: {data_base64: 'a'.repeat(9 * 1024 * 1024)}}
      if (page === 2) {
        if (mode === 'failure') throw new Error('conflict')
        controller.abort()
      }
      return sample(page)
    }), mode === 'size' ? /16 MiB/ : mode === 'failure' ? /conflict/ : /AbortError/)
    assert.deepEqual(calls, [1, 2])
  }
})

test('offline comparison report shows exact page, revision and pixel counts and escapes file names', () => {
  const html = comparisonReport({from:2,to:5,page:4,status:'changed',changed_pixels:5,pixel_count:20,geometry_changed:true,text_changed:false,diff:{data_base64:'iVBORw0KGgo='}},'<img src=x> & tài liệu.pdf','vi')
  for (const token of ['v2 → v5','Trang 4','5 / 20 (25.00%)','&lt;img src=x&gt; &amp; tài liệu.pdf','data:image/png;base64,iVBORw0KGgo=',"default-src 'none'"]) assert.ok(html.includes(token))
  assert.ok(!html.includes('<img src=x>'))
})

test('added or removed pages have no fictitious pixel count or unsafe image', () => {
  for (const status of ['added','removed']) {
    const html = comparisonReport({from:1,to:2,page:8,status,diff:{data_base64:'" onerror="alert(1)'}},'a.pdf','en')
    assert.ok(html.includes('Page '+status))
    assert.doesNotMatch(html, /<img|NaN|undefined|onerror/)
  }
})
