import { test } from 'node:test'
import assert from 'node:assert/strict'
import { comparisonReport } from './comparison.ts'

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
