// Node 24, from client: node --test src/features/pdf/batch/process.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {PDFDocument,PDFName,PDFDict} from 'pdf-lib'
import {unzipSync} from 'fflate'
import {initial,recipeSchema,withinLimits} from './recipe.ts'

// Match the app's extensionless TypeScript imports under Node's ESM resolver.
const hooks = registerHooks({resolve(spec,context,next) {
  return next(['./recipe','../local/engine'].includes(spec) ? spec+'.ts' : spec,context)
}})
const {runBatch} = await import('./process.ts')
hooks.deregister()
const source = await PDFDocument.create()
source.setTitle('Example')
for(let n=1;n<=6;n++) source.addPage([300+n,400]).drawText(`Page ${n}`)
const file = new File([await source.save()],'../../bad.pdf')
async function run(patch={},files=[file],attachments=[],overlay) {
  const events=[]
  await runBatch({recipe:{...initial,...patch},files,attachments,overlay},update=>events.push(update))
  const {zip}=events.pop()
  const entries=zip?unzipSync(zip):{}
  const docs=await Promise.all(Object.values(entries).map(bytes=>PDFDocument.load(bytes)))
  return {events,entries,docs,order:docs.map(doc=>doc.getPages().map(page=>page.getWidth()-300))}
}
test('strict portable recipes and file limits',()=>{
  for(const patch of [{version:2},{pages:'1,0'},{rotation:'90'},{numbers:1},{url:'https://invalid'},{split:{by:'pages',count:0}},{split:{by:'size',kib:1,extra:true}},{split:{by:'ranges',ranges:'1;;3'}}]) {
    assert.equal(recipeSchema.safeParse({...initial,...patch}).success,false)
  }
  assert.equal(withinLimits(Array(26).fill(file),[]),false)
  assert.equal(withinLimits([{size:51*1024*1024}],[]),false)
})
test('reorder, reverse, split ranges, rotate, number and clear document info',async()=>{
  const {docs,order}=await run({pages:'odd,even',reverse:true,rotation:90,numbers:true,clearInfo:true,split:{by:'ranges',ranges:'1-3;6-4'}})
  assert.deepEqual(order,[[6,4,2],[1,3,5]])
  assert.equal(docs[0].getPage(0).getRotation().angle,90)
  assert.equal(docs[0].getTitle(),undefined)
  assert.ok(docs[0].getPage(0).node.Contents().size()>1)
  assert.equal((await PDFDocument.load(await file.arrayBuffer())).getTitle(),'Example')
})
test('bad inputs fail independently, duplicate names produce unique safe entries',async()=>{
  const {events,entries,order}=await run({split:{by:'pages',count:4}},[file,new File(['bad'],'bad.pdf'),file])
  assert.deepEqual(order,[[1,2,3,4],[5,6],[1,2,3,4],[5,6]])
  assert.ok(Object.keys(entries).every(name=>!name.includes('/')))
  assert.deepEqual(events.filter(e=>e.state!=='working').map(e=>e.state),['done','invalid','done'])
})
test('measured size splitting keeps page order and fails atomic oversized outputs',async()=>{
  const {entries,order}=await run({numbers:true,split:{by:'size',kib:2}})
  assert.ok(order.length>1)
  assert.deepEqual(order.flat(),[1,2,3,4,5,6])
  assert.ok(Object.values(entries).every(bytes=>bytes.length<=2048))
  const failed=await run({attachments:'attach',split:{by:'size',kib:1}},[file],[file])
  assert.equal(failed.events.at(-1).state,'oversize')
  assert.deepEqual(failed.entries,{})
})
test('repeated overlay embeds on rotated output pages',async()=>{
  const {docs}=await run({overlay:true,rotation:90,split:{by:'pages',count:3}},[file],[],file)
  assert.equal(docs.length,2)
  for(const page of docs.flatMap(doc=>doc.getPages())) {
    assert.equal(page.getRotation().angle,90)
    const objects=page.node.Resources().lookup(PDFName.of('XObject'),PDFDict)
    assert.equal(objects.keys().length,1)
  }
})
test('forms and invalid per-file page selections fail safely',async()=>{
  const doc=await PDFDocument.create()
  doc.getForm().createTextField('field').addToPage(doc.addPage())
  const form=new File([await doc.save()],'form.pdf')
  const {events,entries}=await run({pages:'7'},[form,file])
  assert.deepEqual(events.filter(e=>e.state!=='working').map(e=>e.state),['protected','range'])
  assert.deepEqual(entries,{})
})
test('portfolio includes embedded PDFs and collection dictionary',async()=>{
  const {docs}=await run({attachments:'portfolio'},[file],[file])
  const catalog=docs[0].catalog
  assert.ok(catalog.has(PDFName.of('Collection')))
  assert.ok(catalog.lookup(PDFName.of('Names'),PDFDict).has(PDFName.of('EmbeddedFiles')))
})
