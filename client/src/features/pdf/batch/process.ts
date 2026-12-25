import {PDFDocument, PDFDict, PDFName, PDFObjectCopier, degrees, EncryptedPDFError} from 'pdf-lib'
import {zipSync} from 'fflate'
import {pages} from '../local/engine'
import {MiB, recipeSchema, withinLimits, type Job, type Update, type Failure, type Recipe} from './recipe'

const key = PDFName.of
const safeStem = (file:File) => file.name.replace(/\.pdf$/i,'').replace(/[^\p{L}\p{M}\d _-]/gu,'_').slice(0,80) || 'document'
function check(ok:unknown, message:Failure): asserts ok {
  if (!ok) throw new Error(message)
}
export async function open(file:File) {
  const doc = await PDFDocument.load(await file.arrayBuffer(), {updateMetadata:false, throwOnInvalidObject:true})
  check(doc.getPageCount() > 0, 'invalid')
  check(doc.getPageCount() <= 1000,'limit')
  for (const [,object] of doc.context.enumerateIndirectObjects()) {
    if (object instanceof PDFDict) check(!object.has(key('ByteRange')) && object.get(key('FT')) !== key('Sig'),'protected')
  }
  const form = doc.catalog.lookupMaybe(key('AcroForm'), PDFDict)
  check(!form?.has(key('XFA')) && (!form || !doc.getForm().getFields().length),'protected')
  return doc
}

function groups(recipe:Recipe, count:number) {
  const selected = pages(recipe.pages,count)
  check(selected.length <= 1000,'limit')
  if (recipe.reverse) selected.reverse()
  const split = recipe.split
  if (split.by === 'pages') {
    return Array.from({length:Math.ceil(selected.length / split.count)}, (_,i) => selected.slice(i*split.count,(i+1)*split.count))
  }
  if (split.by !== 'ranges') return [selected]
  let total = 0
  return split.ranges.split(';').map(group => {
    const indices = pages(group, selected.length)
    total += indices.length
    check(total <= 1000, 'limit')
    return indices.map(i => selected[i])
  })
}

async function render(source:PDFDocument, indices:number[], recipe:Recipe, attachments:File[], reuse:boolean, overlay?:PDFDocument) {
  const out = reuse ? source : await PDFDocument.create({updateMetadata:false})
  if (!reuse) {
    for (const page of await out.copyPages(source,indices)) out.addPage(page)
    if (!recipe.clearInfo) {
      const info = source.context.lookupMaybe(source.context.trailerInfo.Info, PDFDict)
      if (info) {
        out.context.trailerInfo.Info = out.context.register(PDFObjectCopier.for(source.context,out.context).copy(info))
      }
    }
  }
  if (recipe.clearInfo) {
    const info = out.context.lookupMaybe(out.context.trailerInfo.Info, PDFDict)
    if (info) for (const name of info.keys()) info.delete(name)
    out.catalog.delete(key('Metadata'))
  }
  const stamp = overlay?.getPage(0)
  const box = stamp?.getCropBox()
  const layer = stamp && box ? await out.embedPage(stamp,{left:box.x,bottom:box.y,right:box.x+box.width,top:box.y+box.height}) : undefined
  const font = recipe.numbers ? await out.embedFont('Helvetica') : null
  for (const [i,page] of out.getPages().entries()) {
    const angle = ((page.getRotation().angle + recipe.rotation) % 360 + 360) % 360
    if (recipe.rotation) page.setRotation(degrees(angle))
    const {x,y,width:w,height:h} = page.getCropBox()
    if (layer && stamp) {
      const rotation = ((angle - stamp.getRotation().angle) % 360 + 360) % 360
      const width = rotation%180 ? layer.height : layer.width
      const height = rotation%180 ? layer.width : layer.height
      const scale = Math.min(w / width,h / height)
      check(Number.isFinite(scale) && scale > 0 && rotation % 90 === 0,'invalid')
      // Rotate about the embedded page origin, then center its rotated bounds in the target crop box.
      page.drawPage(layer,{
        x:x+(w-width*scale)/2+([90,180].includes(rotation)?width*scale:0),
        y:y+(h-height*scale)/2+([180,270].includes(rotation)?height*scale:0),
        rotate:degrees(rotation),xScale:scale,yScale:scale,opacity:0.35,
      })
    }
    if (!font) continue
    const text = `${i+1} / ${indices.length}`
    const half = font.widthOfTextAtSize(text,10) / 2
    const positions:Record<number,number[]> = {
      0:[x+w/2-half,y+14], 90:[x+w-14,y+h/2-half],
      180:[x+w/2+half,y+h-14], 270:[x+14,y+h/2+half],
    }
    check(positions[angle] && Math.min(w,h) >= 30 && (angle%180?h:w) > 2*half, 'invalid')
    const [left,bottom] = positions[angle]
    page.drawText(text,{font,size:10,x:left,y:bottom,rotate:degrees(angle)})
  }
  if (recipe.attachments !== 'none') {
    check(!out.catalog.lookupMaybe(key('Names'),PDFDict)?.has(key('EmbeddedFiles')) && !out.catalog.has(key('Collection')),'attachment')
    for (const [i,file] of attachments.entries()) {
      await out.attach(await file.arrayBuffer(),`${i+1}-${safeStem(file)}.pdf`,{mimeType:'application/pdf'})
    }
    if (recipe.attachments === 'portfolio') {
      out.catalog.set(key('Version'),key('1.7'))
      out.catalog.set(key('Collection'),out.context.obj({Type:'Collection',View:'D'}))
    }
  }
  return out.save({addDefaultPage:false,updateFieldAppearances:false})
}

export async function runBatch(job:Job, send:(update:Update)=>void) {
  const recipe = recipeSchema.parse(job.recipe)
  const {files, attachments} = job
  check(withinLimits(files,attachments,job.overlay),'limit')
  const overlay = recipe.overlay && job.overlay ? await open(job.overlay) : undefined
  if (recipe.overlay) check(overlay?.getPage(0).node.Contents(),'invalid')
  if (recipe.attachments !== 'none') {
    check(attachments.length,'attachment')
    for (const file of attachments) await open(file)
  }
  const entries:Record<string,Uint8Array> = {}
  let used = 0
  for (const [index,file] of files.entries()) {
    send({index,state:'working',parts:0})
    try {
      const source = await open(file)
      const sets = groups(recipe, source.getPageCount())
      check(sets.length <= 100,'limit')
      check(sets.every(group => new Set(group).size === group.length),'range')
      const parts:Uint8Array[] = []
      let size = 0
      // Split oversized groups at page boundaries. Measure the actual final bytes, including attachments.
      async function write(indices:number[]) {
        check(parts.length < 100,'limit')
        const reuse = recipe.split.by === 'none' && indices.length === source.getPageCount() && indices.every((v,i)=>v===i)
        const bytes = await render(source,indices,recipe,attachments,reuse,overlay)
        if (recipe.split.by === 'size' && bytes.length > recipe.split.kib * 1024) {
          check(indices.length > 1,'oversize')
          const mid = Math.floor(indices.length/2)
          await write(indices.slice(0,mid))
          await write(indices.slice(mid))
          return
        }
        size += bytes.length
        check(used + size <= 100 * MiB,'limit')
        const verified = await PDFDocument.load(bytes,{updateMetadata:false,throwOnInvalidObject:true})
        check(verified.getPageCount() === indices.length,'invalid')
        parts.push(bytes)
        send({index,state:'working',parts:parts.length})
      }
      for (const group of sets) await write(group)
      // Commit whole files only, so failed splits never leave incomplete documents in the ZIP.
      parts.forEach((bytes,i) => { entries[`${index+1}-${safeStem(file)}-${String(i+1).padStart(3,'0')}.pdf`] = bytes })
      used += size
      send({index,state:'done',parts:parts.length})
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      const state = error instanceof EncryptedPDFError ? 'protected' :
        ['protected','range','limit','oversize','attachment'].includes(message) ? message as Failure : 'invalid'
      send({index,state,parts:0})
    }
  }
  send({zip:used ? zipSync(entries,{level:0}) : null})
}
