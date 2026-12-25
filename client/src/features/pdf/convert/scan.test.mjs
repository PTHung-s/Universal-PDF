import test from 'node:test'
import assert from 'node:assert/strict'
import {frame,rectify} from './scan.ts'

const pixels=new Uint8ClampedArray(11*11*4)
for(let y=0;y<11;y++) for(let x=0;x<11;x++) pixels.set([20*x,20*y,100,255],(11*y+x)*4)
function scan(points,tone='color') {return rectify(pixels,11,11,points,tone)}

test('scanner preserves full-frame pixels and crops inclusively at all four edges',()=>{
  assert.deepEqual(scan(frame(11,11)).pixels,pixels)
  const crop=scan(frame(6,7).map(({x,y})=>({x:x+5,y:y+4})))
  assert.equal(crop.width,6); assert.equal(crop.height,7)
  assert.deepEqual([...crop.pixels.slice(0,4)],[100,80,100,255])
  assert.deepEqual([...crop.pixels.slice(-4)],[200,200,100,255])
})
test('trapezoid maps centre to intersection of photographed diagonals',()=>{
  const result=scan([{x:2,y:0},{x:8,y:0},{x:10,y:10},{x:0,y:10}])
  assert.equal(result.width,11); assert.equal(result.height,11)
  assert.deepEqual([...result.pixels.slice(240,244)],[100,75,100,255])
  assert.deepEqual([...result.pixels.slice(0,4)],[40,0,100,255])
})
test('rejects crossed, collapsed, nonfinite or oversized inputs',()=>{
  const [a,b,c,d]=frame(11,11)
  for(const points of [[a,b,d,c],[a,a,c,d],[a,b,c],[a,b,c,{x:NaN,y:1}],[a,b,c,{x:0,y:11}]]) assert.throws(()=>scan(points),/corners/)
  assert.throws(()=>rectify(pixels,2600,11,frame(11,11),'color'),/limit/)
})
test('paper filter increases contrast while grayscale preserves luminance',()=>{
  const gray=scan(frame(11,11),'gray').pixels, paper=scan(frame(11,11),'paper').pixels
  assert.deepEqual([...gray.slice(0,4)],[11,11,11,255])
  assert.deepEqual([...paper.slice(0,4)],[0,0,0,255])
  assert.ok(paper.at(-2)>gray.at(-2))
})
