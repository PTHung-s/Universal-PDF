import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toPdfBox } from './region.ts'

test('region selection respects crop offsets, scale and four page rotations', () => {
  const rect = [.25, 0, .75, .5]
  for (const [pixels_to_pdf, width, height, expected] of [
    [[.5,0,0,-.5,10,420],400,800,[60,220,160,420]],
    [[0,.5,.5,0,10,20],800,400,[10,120,110,320]],
    [[-.5,0,0,.5,210,20],400,800,[60,20,160,220]],
    [[0,-.5,-.5,0,210,420],800,400,[110,120,210,320]],
  ]) assert.deepEqual(toPdfBox({pixels_to_pdf,width,height},rect),expected)
})
