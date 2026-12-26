import { test } from 'node:test'
import assert from 'node:assert/strict'
import { previewBox, toPdfBox } from './region.ts'

test('region selection respects crop offsets, scale and four page rotations', () => {
  const rect = [.25, 0, .75, .5]
  for (const [pixels_to_pdf, width, height, expected] of [
    [[.5,0,0,-.5,10,420],400,800,[60,220,160,420]],
    [[0,.5,.5,0,10,20],800,400,[10,120,110,320]],
    [[-.5,0,0,.5,210,20],400,800,[60,20,160,220]],
    [[0,-.5,-.5,0,210,420],800,400,[110,120,210,320]],
  ]) {
    const page = {pixels_to_pdf,width,height}
    assert.deepEqual(toPdfBox(page,rect),expected)
    assert.deepEqual(previewBox(page,expected),rect)
    assert.deepEqual(previewBox({...page,width:width*2,height:height*2,
      pixels_to_pdf:pixels_to_pdf.map((n,i)=>i<4?n/2:n)},expected),rect)
  }
})

test('citation boxes clip to the visible crop and reject empty regions', () => {
  const page = {width:100,height:100,pixels_to_pdf:[1,0,0,-1,20,120]}
  assert.deepEqual(previewBox(page,[0,70,70,150]),[0,0,.5,.5])
  assert.equal(previewBox(page,[0,0,10,10]),undefined)
  assert.equal(previewBox({...page,pixels_to_pdf:[0,0,0,0,0,0]},[20,30,70,90]),undefined)
})
