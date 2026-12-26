// From client: node --test src/features/pdf/local/engine.test.mjs (Node 24)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'

const python = process.env.PYTHON || (process.platform === 'win32' ? '../.venv/Scripts/python.exe' : '../.venv/bin/python')
import { PDFDocument, degrees, PDFName, PDFString, PDFHexString } from 'pdf-lib'
import { unzipSync } from 'fflate'
import { execute, pages } from './engine.ts'

const font = () => readFile(new URL('./NotoSans-Regular.ttf', import.meta.url))
const source = await PDFDocument.create()
source.setTitle('Example')
for (const n of [1, 2, 3, 4, 5]) {
  const page = source.addPage([300 + n, 420])
  page.drawText(`P${n}`, { x: 65, y: 150, size: 16 })
  page.setRotation(degrees(((n - 1) * 90) % 360))
}
const original = await source.save()
const run = (op, args = {}, bytes = original, files = []) =>
  execute({ op, args, bytes, files }, font)
const read = async (result) => PDFDocument.load((await result).bytes)
const order = async (result) => (await read(result)).getPages().map((p) => p.getWidth() - 300)
const pdf = new File([original], 'test.pdf')

test('ordered ranges, split ZIP, invalid selections', async () => {
  assert.deepEqual(pages('odd, 4 - 2,even', 5), [0, 2, 4, 3, 2, 1, 1, 3])
  for (const range of ['0', '1,', '6', '-1', '2.5']) assert.throws(() => pages(range, 5), /range/)
  assert.deepEqual(await order(run('extract', { range: '4,2-1' })), [4, 2, 1])
  const parts = Object.values(unzipSync((await run('split', { range: '1-3;5,4' })).bytes))
  assert.equal(parts.length, 2)
  assert.deepEqual(await order({ bytes: parts[1] }), [5, 4])
  await assert.rejects(run('delete'), /empty/)
  await assert.rejects(run('order', { range: '1,1,3-5' }), /range/)
})
test('bookmark split sorts nested and named destinations, keeps front matter and ignores remote actions', async () => {
  const doc = await PDFDocument.load(original)
  const ctx = doc.context
  const dest = (n) => [doc.getPage(n - 1).ref, 'Fit']
  const tree = ctx.obj({ Names: [PDFString.of('chapter'), { D: dest(3) }] })
  const ref = ctx.register(tree)
  doc.catalog.set(PDFName.of('Names'), ctx.obj({ Dests: { Kids: [ref] } }))
  doc.catalog.set(PDFName.of('Dests'), ctx.obj({ appendix: dest(5) }))
  const first = ctx.obj({ Dest: 'appendix' })
  const start = ctx.register(first)
  first.set(
    PDFName.of('First'),
    ctx.obj({ A: { S: 'GoTo', D: PDFHexString.fromText('chapter') }, Next: { Dest: dest(4) } }),
  )
  first.set(
    PDFName.of('Next'),
    ctx.obj({ Dest: dest(4), Next: { A: { S: 'GoToR', D: dest(2) }, Next: start } }),
  )
  doc.catalog.set(PDFName.of('Outlines'), ctx.obj({ First: start }))
  const result = await run('split', { mode: 'bookmarks' }, await doc.save())
  assert.equal(result.download, 'zip')
  const parts = Object.values(unzipSync(result.bytes))
  assert.deepEqual(await Promise.all(parts.map((bytes) => order({ bytes }))), [
    [1, 2],
    [3],
    [4],
    [5],
  ])
})
test('bookmark split requires an internal target after page one', async () => {
  const args = { mode: 'bookmarks' }
  await assert.rejects(run('split', args), /bookmarks/)
  const doc = await PDFDocument.load(original)
  doc.catalog.set(
    PDFName.of('Outlines'),
    doc.context.obj({
      First: {
        Dest: [doc.getPage(0).ref, 'Fit'],
        Next: { A: { S: 'URI', D: [doc.getPage(2).ref, 'Fit'] }, Next: { Dest: 'missing' } },
      },
    }),
  )
  await assert.rejects(run('split', args, await doc.save()), /bookmarks/)
})
test('page assembly and document info', async () => {
  assert.deepEqual(await order(run('order', { range: '5-1' })), [5, 4, 3, 2, 1])
  assert.deepEqual(await order(run('delete', { range: 'even' })), [1, 3, 5])
  assert.deepEqual(await order(run('duplicate', { range: '2,4' })), [1, 2, 2, 3, 4, 4, 5])
  assert.deepEqual(
    await order(run('blank', { after: '0', w: '308', h: '400' })),
    [8, 1, 2, 3, 4, 5],
  )
  assert.deepEqual(
    await order(run('merge', { after: '1', source: '2' }, original, [pdf, pdf])),
    [1, 2, 2, 2, 3, 4, 5],
  )
  assert.deepEqual(
    await order(run('replace', { range: '3,1', source: '5,4' }, original, [pdf])),
    [4, 2, 5, 4, 5],
  )
  await assert.rejects(run('replace', { range: '3' }, original, [pdf]), /match/)
  const edited = await run('metadata', {
    title: 'Thử nghiệm',
    author: 'An',
    subject: 'A',
    keywords: 'B',
  })
  assert.equal((await run('inspect', {}, edited.bytes)).info.title, 'Thử nghiệm')
  assert.equal((await read(run('rotate', { angle: '90' }))).getPage(3).getRotation().angle, 0)
  const cropped = await read(run('crop', { left: '10', right: '20', bottom: '5', top: '8' }))
  assert.deepEqual(cropped.getPage(1).getCropBox(), { x: 8, y: 10, width: 289, height: 390 })
})
const stamp = {
  x: '25',
  y: '35',
  w: '60',
  h: '40',
  size: '12',
  opacity: '85',
  color: '#323dd6',
  text: 'Tiếng Việt {page}',
}
test('Vietnamese overlays, rotated links, images, shapes and layout rendered by PDFium', async () => {
  const png = new File(
    [
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ),
    ],
    'pixel.png',
  )
  for (const op of ['header', 'footer', 'numbers', 'watermark', 'text', 'shape', 'image'])
    assert.equal((await read(run(op, stamp, original, [png]))).getPageCount(), 5)
  await assert.rejects(run('link', { ...stamp, url: 'javascript:void(0)' }), /url/)
  const link = await run('link', { ...stamp, url: 'https://example.org/' })
  await assert.rejects(run('nup', { w: '842', h: '595', n: '2' }, link.bytes), /annotations/)
  const docs = [link]
  for (const op of ['nup', 'booklet', 'resize'])
    docs.push(await run(op, { w: '842', h: '595', n: '4' }))
  const result = spawnSync(
    python,
    [
      '-c',
      `
import sys,json,base64,pypdfium2 as pdfium,pypdf,io
raw=[base64.b64decode(x) for x in json.load(sys.stdin)]
for i,data in enumerate(raw):
 d=pdfium.PdfDocument(data)
 assert len(d)==[5,2,4,5][i]
 for j,p in enumerate(d):
  bitmap=p.render(scale=0.5)
  text=p.get_textpage().get_text_bounded()
  if i==0:
   assert 'Tiếng Việt '+str(j+1) in text,repr(text)
   assert len(pypdf.PdfReader(io.BytesIO(data)).pages[j]['/Annots'])==1
  else:
   assert tuple(map(round,p.get_size()))==(842,595)
   expected=[[1,2,3,4],[5]] if i==1 else [[1],[2],[3],[4,5]] if i==2 else [[k] for k in range(1,6)]
   for n in expected[j]: assert 'P'+str(n) in text,(i,j,text)
`,
    ],
    {
      input: JSON.stringify(docs.map((d) => Buffer.from(d.bytes).toString('base64'))),
      encoding: 'utf8',
      env: { ...process.env, PYTHONUTF8: '1' },
    },
  )
  assert.equal(result.status, 0, result.stderr || String(result.error))
})
test('fill AcroForm then flatten and reject protected inputs', async () => {
  const doc = await PDFDocument.create()
  const p = doc.addPage()
  const f = doc.getForm()
  f.createTextField('Name').addToPage(p)
  f.createCheckBox('OK').addToPage(p)
  const bytes = await doc.save()
  await assert.rejects(run('extract', {}, bytes), /form/)
  const filled = await run('fill', { field: 'Name', value: 'Nguyễn' }, bytes)
  assert.equal((await read(filled)).getForm().getTextField('Name').getText(), 'Nguyễn')
  const checked = await run('fill', { field: 'OK', value: 'true' }, filled.bytes)
  assert.ok((await read(checked)).getForm().getCheckBox('OK').isChecked())
  assert.equal((await read(run('flatten', {}, checked.bytes))).getForm().getFields().length, 0)
  p.node.set(PDFName.of('ByteRange'), doc.context.obj([0, 1, 2, 3]))
  await assert.rejects(run('delete', {}, await doc.save()), /signature/)
})

test('resize clips cropped-out content even in the new margins', async () => {
  const d = await PDFDocument.create(),
    p = d.addPage([200, 100])
  p.drawRectangle({ x: 0, y: 0, width: 200, height: 100 })
  p.setCropBox(50, 0, 100, 100)
  const resized = await run('resize', { w: '200', h: '100' }, await d.save())
  const result = spawnSync(
    python,
    [
      '-c',
      `
import sys,pypdfium2 as pdfium
d=pdfium.PdfDocument(sys.stdin.buffer.read())
b=d[0].render()
assert b.buffer[50*b.stride+25*b.n_channels]==255
assert b.buffer[50*b.stride+100*b.n_channels]==0
`,
    ],
    { input: resized.bytes },
  )
  assert.equal(result.status, 0, result.stderr.toString())
})

test('poster tiles retain scale on rotated cropped pages, with marks outside shared content', async () => {
  const doc = await PDFDocument.create()
  const p = doc.addPage([200, 220])
  p.setCropBox(10, 20, 160, 170)
  p.setRotation(degrees(90))
  p.drawRectangle({ x: 95, y: 105, width: 10, height: 10 })
  p.drawRectangle({ x: 10, y: 0, width: 160, height: 20 })
  const bytes = await doc.save()
  const args = { w: '136', h: '136', overlap: '20', marks: 'on' }
  const tiled = await run('poster', args, bytes)
  const result = spawnSync(
    python,
    [
      '-c',
      `
import sys,pypdfium2 as pdfium
d=pdfium.PdfDocument(sys.stdin.buffer.read())
assert len(d)==4
for i,p in enumerate(d):
 assert tuple(p.get_size())==(136,136)
 b=p.render(scale=2)
 def ink(x,y): return b.buffer[int(y*2)*b.stride+int(x*2)*b.n_channels]<230
 x=108-80*(i%2)
 y=108-80*(i//2)
 assert ink(x,y) and not ink(x-6,y), (i,x,y)
 assert not ink(15,50)
 assert any(ink(x+offset,10) for offset in [-0.5,0]), i
 assert any(ink(10,y+offset) for offset in [-0.5,0]), i
`,
    ],
    { input: tiled.bytes },
  )
  assert.equal(result.status, 0, result.stderr.toString())
  assert.equal(
    (await read(run('poster', { w: '170', h: '160', overlap: '0' }, bytes))).getPageCount(),
    1,
  )
  await assert.rejects(run('poster', { ...args, overlap: '100' }, bytes), /overlap/)
  await assert.rejects(run('poster', { ...args, overlap: '99' }, bytes), /limit/)
  await assert.rejects(
    run('poster', args, (await run('link', { ...stamp, url: 'https://example.org/' })).bytes),
    /annotations/,
  )
})

test('blank review removes only explicitly selected, still empty pages', async () => {
  const doc = await PDFDocument.create()
  for (const n of [1, 2, 3, 4]) doc.addPage([300 + n, 420])
  doc.getPage(1).drawText('Keep')
  doc
    .getPage(2)
    .node.set(
      PDFName.of('Annots'),
      doc.context.obj([{ Type: 'Annot', Subtype: 'Text', Rect: [1, 1, 20, 20] }]),
    )
  const bytes = await doc.save()
  assert.deepEqual((await run('inspect', {}, bytes)).info.blankPages, [1, 4])
  assert.deepEqual(await order(run('removeBlank', { range: '4' }, bytes)), [1, 2, 3])
  for (const range of ['', '1,2', '3'])
    await assert.rejects(run('removeBlank', { range }, bytes), /blank/)
  const empty = await PDFDocument.create()
  empty.addPage()
  await assert.rejects(run('removeBlank', { range: '1' }, await empty.save()), /empty/)
})

test('angled watermark respects visible bounds on rotated pages', async () => {
  const args = { ...stamp, position: 'top', angle: '-35', text: 'Draft' }
  assert.equal((await read(run('watermark', args))).getPageCount(), 5)
  await assert.rejects(run('watermark', { ...args, angle: '100' }), /input/)
  await assert.rejects(run('watermark', { ...args, size: '200' }), /bounds/)
})

test('PDFium paints every line of inserted text, including Vietnamese', async () => {
  const doc = await PDFDocument.create()
  doc.addPage([320,160])
  const first = await run('text', { ...stamp, size:'20', text:'Public report', y:'90' }, await doc.save())
  const second = await run('text', { ...stamp, size:'20', text:'Thử nghiệm tiếng Việt' }, first.bytes)
  const rendered = spawnSync(python, ['-c', `
import sys,pypdfium2 as pdfium
doc = pdfium.PdfDocument(sys.stdin.buffer.read())
image = doc[0].render().to_pil().convert('L')
for y,minimum in [(70,90),(125,140)]:
    ink = sum(any(image.getpixel((x,j)) < 215 for j in range(y-24,y+7)) for x in range(image.width))
    assert ink >= minimum, (ink,minimum)
`], {input:second.bytes})
  assert.equal(rendered.status, 0, rendered.stderr.toString())
})
