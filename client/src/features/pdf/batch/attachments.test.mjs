import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {PDFDocument,PDFName,PDFRawStream} from 'pdf-lib'
const hooks = registerHooks({resolve(spec,ctx,next){
  return next(['./process','./recipe','../local/engine'].includes(spec)?spec+'.ts':spec,ctx)
}})
const {manageAttachments} = await import('./attachments.ts')
hooks.deregister()
const key = PDFName.of
const run = (file,action='list',opts={})=>manageAttachments({file,action,...opts})
const save = async doc=>new File([await doc.save()],'portfolio.pdf')
async function portfolio() {
  const doc = await PDFDocument.create()
  doc.addPage([400,600]).drawText('keep')
  doc.setTitle('Title')
  await doc.attach(new Uint8Array([0,1,2,255]),'../../evil\u202e.exe')
  await doc.attach(new TextEncoder().encode('hello'),'Chào.txt')
  doc.catalog.set(key('Collection'),doc.context.obj({Type:'Collection'}))
  await doc.flush()
  return doc
}
const root = doc=>doc.catalog.lookup(key('Names')).lookup(key('EmbeddedFiles'))
const streams = doc=>doc.context.enumerateIndirectObjects().map(([,obj])=>obj).filter(obj=>obj instanceof PDFRawStream && obj.dict.get(key('Type'))===key('EmbeddedFile'))

test('nested file list, sanitized inert names and exact bytes',async()=>{
  const doc = await portfolio()
  const tree = root(doc)
  tree.set(key('Kids'),doc.context.obj([{Names:tree.get(key('Names'))}]))
  tree.delete(key('Names'))
  const file = await save(doc)
  const {names} = await run(file)
  assert.equal(names[1],'Chào.txt')
  assert.doesNotMatch(names[0],/[\/\\\u202e]/)
  const result = await run(file,'download',{index:0})
  assert.match(result.filename,/^1-.*\.exe\.bin$/)
  assert.deepEqual([...result.bytes],[0,1,2,255])
  assert.equal(result.pdf,false)
})

test('removal discards stream and AF reference, preserving remaining downloads, pages and info',async()=>{
  const file = await save(await portfolio())
  const result = await run(file,'remove',{indices:[0]})
  const copy = new File([result.bytes],result.filename)
  const doc = await PDFDocument.load(result.bytes)
  assert.equal(doc.getTitle(),'Title')
  assert.equal(doc.getPage(0).getWidth(),400)
  assert.equal(doc.catalog.lookup(key('AF')).size(),1)
  assert.equal(streams(doc).length,1)
  assert.equal(new TextDecoder().decode((await run(copy,'download',{index:0})).bytes),'hello')
  assert.equal((await run(file)).names.length,2)
  const empty = await PDFDocument.load((await run(file,'remove',{indices:[0,1]})).bytes)
  assert.equal(streams(empty).length,0)
  assert.equal(root(empty),undefined)
  assert.equal(empty.catalog.has(key('AF')),false)
  assert.equal(empty.catalog.has(key('Collection')),false)
})

test('rejects invalid selections, shared file references, unsupported filters, oversized and signed documents',async()=>{
  const doc = await portfolio()
  const file = await save(doc)
  for (const indices of [[],[-1],[1,2]]) await assert.rejects(run(file,'remove',{indices}))
  doc.getPage(0).node.set(key('AF'),doc.context.obj([doc.catalog.lookup(key('AF')).get(0)]))
  await assert.rejects(run(await save(doc),'remove',{indices:[0]}),/shared/)
  streams(doc)[0].dict.set(key('Filter'),key('Unsupported'))
  await assert.rejects(run(await save(doc),'download',{index:0}),/filter/)
  await assert.rejects(run({size:51*1024*1024}),/limit/)
  doc.catalog.set(key('ByteRange'),doc.context.obj([0,1]))
  await assert.rejects(run(await save(doc)),/protected/)
})
