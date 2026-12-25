import {useEffect, useRef, useState} from 'react'
import type {AttachmentJob, AttachmentResult} from './attachments'

const button = 'rounded-md border px-2 py-1 hover:bg-muted disabled:opacity-50'
export function AttachmentBrowser({files,t,download}:{files:File[];t:(en:string,vi:string)=>string;download:(blob:Blob,name:string)=>void}) {
  const [index,setIndex] = useState(0)
  const [names,setNames] = useState<string[]>()
  const [selected,setSelected] = useState<number[]>([])
  const [busy,setBusy] = useState(false)
  const [failed,setFailed] = useState(false)
  const worker = useRef<Worker|null>(null)
  useEffect(()=>()=>worker.current?.terminate(),[])
  const file = files[index]
  function stop(error=false) {
    worker.current?.terminate()
    worker.current = null
    setBusy(false)
    setFailed(error)
  }
  function run(job:AttachmentJob) {
    setBusy(true);setFailed(false)
    try {
      const active = new Worker(new URL('./batch.worker.ts',import.meta.url),{type:'module'})
      worker.current = active
      active.onerror = active.onmessageerror = ()=>{if (worker.current===active) stop(true)}
      active.onmessage = ({data}:MessageEvent<AttachmentResult|{error:true}>)=>{
        if (worker.current!==active) return
        if ('error' in data) return stop(true)
        stop()
        if ('names' in data) setNames(data.names)
        else download(new Blob([data.bytes.buffer as ArrayBuffer],{type:data.pdf?'application/pdf':'application/octet-stream'}),data.filename)
      }
      active.postMessage(job)
    } catch {stop(true)}
  }
  return <details className="min-w-0 rounded-md border p-2">
    <summary className="cursor-pointer font-medium">{t('Browse embedded files','Xem tệp đính kèm')}</summary>
    <div className="mt-2 grid min-w-0 gap-2 text-xs">
      {files.length>1 && <select aria-label={t('Source PDF','PDF nguồn')} className="w-full min-w-0 rounded border bg-background p-1" value={index} disabled={busy} onChange={e=>{setIndex(Number(e.target.value));setNames(undefined);setSelected([]);setFailed(false)}}>
        {files.map((f,i)=><option key={i} value={i}>{i+1} · {f.name}</option>)}
      </select>}
      <p className="text-muted-foreground">{t('Separate from the batch recipe. Only open downloads you trust.','Xử lý riêng với quy trình hàng loạt. Chỉ mở tệp tải về từ nguồn đáng tin cậy.')}</p>
      {!names && !busy && <button type="button" className={button} onClick={()=>run({file,action:'list'})}>{t('List attachments','Liệt kê tệp đính kèm')}</button>}
      {names && !names.length && <p role="status">{t('No files in the embedded file list.','Danh sách tệp đính kèm trống.')}</p>}
      {!!names?.length && <>
        <ul className="grid max-h-48 gap-1 overflow-auto">{names.map((name,i)=><li key={i} className="flex items-center gap-1">
          <label className="flex min-w-0 flex-1 items-center gap-1"><input type="checkbox" disabled={busy} checked={selected.includes(i)} onChange={e=>setSelected(e.target.checked?[...selected,i]:selected.filter(n=>n!==i))}/><span className="truncate" title={name}>{i+1} · {name}</span></label>
          <button type="button" disabled={busy} className={button} aria-label={`${t('Download','Tải')} ${i+1} · ${name}`} onClick={()=>run({file,action:'download',index:i})}>{t('Download','Tải')}</button>
        </li>)}</ul>
        <button type="button" className={button} disabled={busy || !selected.length} onClick={()=>run({file,action:'remove',indices:selected})}>{t('Download PDF without selected files','Tải PDF đã bỏ các tệp đã chọn')} ({selected.length})</button>
      </>}
      {busy && <button type="button" className={button} onClick={()=>stop()}>{t('Processing · Cancel','Đang xử lý · Hủy')}</button>}
      {failed && <p role="alert" className="text-destructive">{t('Unable to process this PDF or attachment. Check protection, shared files, compression and limits (100 files, 50 MiB each).','Không thể xử lý PDF hoặc tệp đính kèm. Kiểm tra bảo vệ, tệp dùng chung, kiểu nén và giới hạn (100 tệp, mỗi tệp 50 MiB).')}</p>}
    </div>
  </details>
}
