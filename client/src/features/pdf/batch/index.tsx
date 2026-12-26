'use client'

import {useEffect, useRef, useState} from 'react'
import {AttachmentBrowser} from './AttachmentBrowser'
import {initial, recipeSchema, withinLimits, type Recipe, type Update} from './recipe'

const field = 'mt-1 block w-full min-w-0 rounded-md border bg-background p-2 text-sm'
const button = 'rounded-md border px-2 py-1.5 font-medium hover:bg-muted disabled:opacity-50'
const hint = 'text-xs leading-relaxed text-muted-foreground'
type Row = Extract<Update,{index:number}>

function download(blob:Blob, name:string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),60000)
}

export function BatchTools({lang}:{lang:'vi'|'en'}) {
  const t = (en:string,vi:string) => lang === 'vi' ? vi : en
  const [files,setFiles] = useState<File[]>([])
  const [selection,setSelection] = useState(0)
  const [overlay,setOverlay] = useState<File>()
  const [importId,setImportId] = useState(0)
  const [extras,setExtras] = useState<File[]>([])
  const [recipe,setRecipe] = useState(initial)
  const [busy,setBusy] = useState(false)
  const [reading,setReading] = useState(false)
  const [rows,setRows] = useState<Record<number,Row>>({})
  const [zip,setZip] = useState<Blob|null>(null)
  const [error,setError] = useState<'import'|'worker'|'cancelled'|null>(null)
  const worker = useRef<Worker|null>(null)
  useEffect(()=>()=>worker.current?.terminate(),[])
  const reset = () => {setRows({});setZip(null);setError(null)}
  const change = (patch:Partial<Recipe>) => {reset();setRecipe({...recipe,...patch})}
  const split = recipe.split
  const valid = recipeSchema.safeParse(recipe).success
  const attachments = recipe.attachments === 'none' ? [] : extras
  const allowed = withinLimits(files,attachments,overlay)
  const labels = {
    working:t('Processing','Đang xử lý'),done:t('Ready','Xong'),invalid:t('Unreadable PDF','Không đọc được PDF'),
    protected:t('Locked, signed or form PDF','PDF có khóa, chữ ký hoặc biểu mẫu'),range:t('Invalid pages','Trang không hợp lệ'),
    limit:t('Limit exceeded','Vượt giới hạn'),oversize:t('One page exceeds size','Một trang vượt kích thước'),
    attachment:t('Already contains attachments','Đã có tệp đính kèm'),
    import:t('Invalid recipe JSON (max 8 KiB).','JSON không hợp lệ (tối đa 8 KiB).'),
    worker:t('Could not finish. Check the attached PDFs and try again.','Không thể hoàn tất. Kiểm tra PDF đính kèm và thử lại.'),
    cancelled:t('Cancelled. No ZIP created.','Đã hủy. Không tạo ZIP.'),
  }
  async function loadRecipe(file:File) {
    reset();setReading(true)
    try {
      if (file.size > 8192) throw Error()
      setRecipe(recipeSchema.parse(JSON.parse(await file.text())))
      setExtras([])
      setOverlay(undefined)
      setImportId(id=>id+1)
    } catch {setError('import')} finally {setReading(false)}
  }
  function stop(reason:'worker'|'cancelled'|null) {
    worker.current?.terminate()
    worker.current = null
    setBusy(false)
    if (reason) {setRows({});setError(reason)}
  }
  function run() {
    reset();setBusy(true)
    try {
      const active = new Worker(new URL('./batch.worker.ts',import.meta.url),{type:'module'})
      worker.current = active
      active.onerror = active.onmessageerror = () => {if (worker.current === active) stop('worker')}
      active.onmessage = ({data}:MessageEvent<Update|{error:true}>) => {
        if (worker.current !== active) return
        if ('error' in data) return stop('worker')
        if ('zip' in data) {
          if (data.zip) setZip(new Blob([data.zip.buffer as ArrayBuffer],{type:'application/zip'}))
          return stop(null)
        }
        setRows(old=>({...old,[data.index]:data}))
      }
      active.postMessage({files,recipe,attachments,overlay})
    } catch {stop('worker')}
  }
  const complete = Object.values(rows).filter(row=>row.state!=='working').length
  return <section className="grid w-full min-w-0 max-w-[340px] gap-3 text-sm">
    <fieldset disabled={busy || reading} className="grid min-w-0 gap-3">
      <label>{t('Local PDFs','PDF trên thiết bị')}
        <input type="file" accept=".pdf,application/pdf" multiple className={field} onChange={e=>{reset();setSelection(n=>n+1);setFiles(Array.from(e.target.files || []))}} />
      </label>
      {files.length>0 && files.length<=25 && <AttachmentBrowser key={selection} files={files} t={t} download={download}/>}
      <p className={hint}>{t('Up to 25 PDFs · 50 MiB total · 1,000 pages and 100 parts per file · 100 MiB output. Originals stay on this device.','Tối đa 25 PDF · tổng 50 MiB · 1.000 trang và 100 phần mỗi tệp · đầu ra 100 MiB. Bản gốc ở lại trên thiết bị.')}</p>
      <details><summary>{t('Saved recipes','Quy trình đã lưu')}</summary>
      <div className="flex gap-2 text-xs">
        <label className={button+' cursor-pointer focus-within:ring-2'}>{t('Import recipe','Nhập quy trình')}
          <input className="sr-only" type="file" accept=".json" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f) void loadRecipe(f)}} />
        </label>
        <button className={button} type="button" disabled={!valid} onClick={()=>download(new Blob([JSON.stringify(recipe,null,2)],{type:'application/json'}),'pdf-recipe.json')}>{t('Export recipe','Xuất quy trình')}</button>
      </div>
      </details>
      <label>{t('Page order','Thứ tự trang')}
        <input className={field} value={recipe.pages} maxLength={500} onChange={e=>change({pages:e.target.value})} />
        <span className={hint}>all · odd ({t('odd','lẻ')}) · even ({t('even','chẵn')}) · 3, 5-4, 1</span>
      </label>
      <div className="grid grid-cols-2 items-end gap-2">
        <label>{t('Rotate','Xoay')}<select className={field} value={recipe.rotation} onChange={e=>change({rotation:Number(e.target.value) as Recipe['rotation']})}>
          {[0,90,180,270].map(n=><option key={n} value={n}>{n}°</option>)}
        </select></label>
        <label>{t('Split by','Tách theo')}<select className={field} value={split.by} onChange={e=>{
          const by=e.target.value
          change({split:by==='ranges'?{by,ranges:'odd;even'}:by==='pages'?{by,count:1}:by==='size'?{by,kib:1024}:{by:'none'}})
        }}>
          <option value="none">{t('No split','Không tách')}</option><option value="ranges">{t('Ranges','Khoảng trang')}</option>
          <option value="pages">{t('Page count','Số trang')}</option><option value="size">{t('File size','Dung lượng')}</option>
        </select></label>
      </div>
      {split.by==='ranges' && <label>{t('Groups after reordering','Nhóm sau khi sắp xếp')}<input className={field} value={split.ranges} maxLength={1000} placeholder="1-2;3,5;4" onChange={e=>change({split:{by:'ranges',ranges:e.target.value}})} /></label>}
      {split.by==='pages' && <label>{t('Pages per part','Số trang mỗi phần')}<input className={field} type="number" min={1} max={1000} value={split.count || ''} onChange={e=>change({split:{by:'pages',count:Number(e.target.value)}})} /></label>}
      {split.by==='size' && <label>{t('Maximum KiB per part','KiB tối đa mỗi phần')}<input className={field} type="number" min={1} max={51200} value={split.kib || ''} onChange={e=>change({split:{by:'size',kib:Number(e.target.value)}})} /></label>}
      {([['reverse',t('Reverse selection','Đảo thứ tự trang')],['numbers',t('Number each part from 1','Đánh số mỗi phần từ 1')],['clearInfo',t('Clear document info and XMP link','Xóa thông tin tài liệu và liên kết XMP')]] as const).map(([k,label])=>
        <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={recipe[k]} onChange={e=>change({[k]:e.target.checked})}/>{label}</label>)}
      <details open={recipe.overlay || recipe.attachments !== 'none'}>
      <summary>{t('Overlay & attachments','Lớp phủ và tệp đính kèm')}</summary>
      <div className="grid gap-3">
      <label className="flex items-center gap-2"><input type="checkbox" checked={recipe.overlay} onChange={e=>{setOverlay(undefined);change({overlay:e.target.checked})}}/>{t('Overlay PDF · 35% opacity','Phủ PDF · độ đậm 35%')}</label>
      {recipe.overlay && <label>{t('First page on all pages · excluded from recipe','Phủ trang đầu lên mọi trang · không lưu tệp vào quy trình')}<input key={importId} className={field} type="file" accept=".pdf,application/pdf" onChange={e=>{reset();setOverlay(e.target.files?.[0])}}/></label>}
      <label>{t('Additional PDFs','PDF bổ sung')}<select className={field} value={recipe.attachments} onChange={e=>{setExtras([]);change({attachments:e.target.value as Recipe['attachments']})}}>
        <option value="none">{t('None','Không')}</option><option value="attach">{t('Attach to each output','Đính kèm vào mỗi kết quả')}</option><option value="portfolio">{t('Create PDF portfolio','Tạo bộ sưu tập PDF')}</option>
      </select></label>
      {recipe.attachments!=='none' && <label>{t('Select up to 10 PDFs · excluded from recipe','Chọn tối đa 10 PDF · không lưu vào quy trình')}<input key={recipe.attachments+importId} className={field} type="file" multiple accept=".pdf,application/pdf" onChange={e=>{reset();setExtras(Array.from(e.target.files || []))}}/></label>}
      </div></details>
      <p className={hint}>{t('Page extraction and splitting may drop bookmarks, links and existing attachments. Use unsigned PDFs without forms or encryption.','Trích và tách trang có thể mất dấu trang, liên kết và tệp đính kèm. Dùng PDF chưa ký, không có biểu mẫu hoặc mã hóa.')}</p>
      {(!valid || (files.length>0 && !allowed)) && <p role="alert" className="text-xs text-destructive">{valid?labels.limit:t('Check page ranges and split settings.','Kiểm tra khoảng trang và tùy chọn tách.')}</p>}
      <button type="button" className="rounded-md bg-primary p-2 font-medium text-primary-foreground disabled:opacity-50" disabled={!valid || !allowed || (recipe.overlay && !overlay) || (recipe.attachments!=='none' && !attachments.length)} onClick={run}>{t('Run locally','Xử lý trên thiết bị')} ({files.length})</button>
    </fieldset>
    {busy && <progress className="w-full" max={files.length} value={complete} aria-label={t('Processed files','Số tệp đã xử lý')}/>}
    {busy && <button type="button" className={button} onClick={()=>stop('cancelled')}>{t('Cancel','Hủy')} · {complete}/{files.length}</button>}
    {error && <p role="alert" className="text-xs text-destructive">{labels[error]}</p>}
    {allowed && <ol aria-live="polite" className="grid max-h-48 gap-1 overflow-auto text-xs">{files.map((file,i)=>{
      const row = rows[i]
      return <li key={i} className="flex min-w-0 justify-between gap-2"><span title={file.name} className="min-w-0 flex-1 truncate">{file.name}</span>
        {row && <span className={row.state==='done' || row.state==='working'?'':'text-destructive'}>{labels[row.state]}{row.parts ? ` · ${row.parts}` : ''}</span>}</li>
    })}</ol>}
    {zip && <button type="button" className={button} onClick={()=>download(zip,'pdf-batch.zip')}>{t('Download ZIP','Tải ZIP')}</button>}
  </section>
}
