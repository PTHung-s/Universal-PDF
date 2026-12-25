import {PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFObject, PDFRawStream, PDFRef, PDFString} from 'pdf-lib'
import {open} from './process'
import {MiB} from './recipe'

const key = PDFName.of
const limit = 50 * MiB
export type AttachmentJob = {file:File} & ({action:'list'} | {action:'download';index:number} | {action:'remove';indices:number[]})
export type AttachmentResult = {names:string[]} | {bytes:Uint8Array; filename:string; pdf:boolean}

type Entry = {label:PDFObject; spec:PDFObject; stream:PDFRawStream; name:string}
function entries(doc:PDFDocument) {
  const root = doc.catalog.lookupMaybe(key('Names'),PDFDict)?.lookupMaybe(key('EmbeddedFiles'),PDFDict)
  const seen = new Set<PDFDict>()
  const files:Entry[] = []
  function visit(node:PDFDict, depth:number) {
    if (depth>16 || seen.has(node) || seen.size>=256) throw Error('tree')
    seen.add(node)
    const kids = node.lookupMaybe(key('Kids'),PDFArray)
    if (kids) {
      if (node.has(key('Names'))) throw Error('tree')
      for (let i=0;i<kids.size();i++) visit(kids.lookup(i,PDFDict),depth+1)
      return
    }
    const names = node.lookup(key('Names'),PDFArray)
    if (names.size()%2 || files.length+names.size()/2>100) throw Error('tree')
    for (let i=0;i<names.size();i+=2) {
      const spec = names.lookup(i+1,PDFDict)
      const ef = spec.lookup(key('EF'),PDFDict)
      const stream = ef.lookup(key(ef.has(key('UF'))?'UF':'F'))
      if (!(stream instanceof PDFRawStream)) throw Error('stream')
      if (ef.values().some(ref=>doc.context.lookup(ref)!==stream)) throw Error('multiple streams')
      const text = spec.lookup(key('UF')) ?? spec.lookup(key('F')) ?? names.lookup(i)
      if (!(text instanceof PDFString || text instanceof PDFHexString)) throw Error('filename')
      const name = text.decodeText().normalize('NFC').replace(/[^\p{L}\p{M}\d ._-]/gu,'_').slice(0,100).replace(/^[. ]+|[. ]+$/g,'') || 'attachment'
      files.push({label:names.get(i),spec:names.get(i+1),stream,name})
    }
  }
  if (root) visit(root,0)
  return files
}

async function extract(stream:PDFRawStream) {
  const raw = stream.getContents().slice()
  if (raw.length>limit || stream.dict.has(key('F'))) throw Error('stream')
  if (!stream.dict.has(key('Filter'))) return raw
  const filter = stream.dict.lookup(key('Filter'))
  const method = filter instanceof PDFArray && filter.size()===1 ? filter.lookup(0) : filter
  if (method!==key('FlateDecode') || stream.dict.has(key('DecodeParms'))) throw Error('filter')
  // Embedded Size can be forged. Enforce the limit on the actual decompressed bytes.
  const reader = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
  const chunks:Uint8Array<ArrayBuffer>[] = []
  let length = 0
  while (true) {
    const {value,done} = await reader.read()
    if (done) break
    length += value.length
    if (length>limit) {await reader.cancel(); throw Error('limit')}
    chunks.push(value)
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer())
}

// pdf-lib writes even unreferenced streams. Keep only objects reachable from the trailer,
// and refuse removal when another structure (e.g. a page annotation) still uses the file.
function prune(doc:PDFDocument, removed:Entry[]) {
  const reachable = new Set<PDFObject>()
  const queue:(PDFObject|undefined)[] = Object.values(doc.context.trailerInfo)
  while (queue.length) {
    const item = queue.pop()
    if (!item || reachable.has(item)) continue
    reachable.add(item)
    if (item instanceof PDFRef) queue.push(doc.context.lookup(item))
    if (item instanceof PDFRawStream) queue.push(item.dict)
    if (item instanceof PDFDict) for (const value of item.values()) queue.push(value)
    if (item instanceof PDFArray) for (let i=0;i<item.size();i++) queue.push(item.get(i))
  }
  if (removed.some(file=>reachable.has(file.stream) || reachable.has(file.spec))) throw Error('shared')
  for (const [ref] of doc.context.enumerateIndirectObjects()) if (!reachable.has(ref)) doc.context.delete(ref)
}

export async function manageAttachments(job:AttachmentJob):Promise<AttachmentResult> {
  if (job.file.size>limit) throw Error('limit')
  const doc = await open(job.file)
  const files = entries(doc)
  if (job.action==='list') return {names:files.map(file=>file.name)}
  if (job.action==='download') {
    const file = files[job.index]
    const bytes = await extract(file.stream)
    const filename = `${job.index+1}-${file.name}` + (/\.(pdf|txt|png|jpe?g)$/i.test(file.name)?'':'.bin')
    return {bytes,filename,pdf:false}
  }
  const selected = new Set(job.indices)
  const removed = files.filter((_,i)=>selected.has(i))
  if (!removed.length || removed.length!==selected.size) throw Error('selection')
  const retained = files.filter((_,i)=>!selected.has(i))
  const names = doc.catalog.lookup(key('Names'),PDFDict)
  if (retained.length) {
    const pairs = doc.context.obj([])
    for (const file of retained) {pairs.push(file.label); pairs.push(file.spec)}
    names.set(key('EmbeddedFiles'),doc.context.obj({Names:pairs}))
    doc.catalog.lookupMaybe(key('Collection'),PDFDict)?.delete(key('D'))
  } else {
    names.delete(key('EmbeddedFiles'))
    doc.catalog.delete(key('Collection'))
  }
  const af = doc.catalog.lookupMaybe(key('AF'),PDFArray)
  if (af) {
    for (let i=af.size()-1;i>=0;i--) if (removed.some(file=>file.spec===af.get(i))) af.remove(i)
    if (!af.size()) doc.catalog.delete(key('AF'))
  }
  prune(doc,removed)
  const bytes = await doc.save({updateFieldAppearances:false,addDefaultPage:false})
  const checked = await PDFDocument.load(bytes,{updateMetadata:false,throwOnInvalidObject:true})
  const result = entries(checked)
  if (checked.getPageCount()!==doc.getPageCount() || result.length!==retained.length || result.some((file,i)=>file.name!==retained[i].name)) throw Error('verification')
  return {bytes,filename:'edited-attachments.pdf',pdf:true}
}
