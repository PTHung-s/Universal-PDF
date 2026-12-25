"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import dynamic from "next/dynamic"
import { useTheme } from "next-themes"
import { ArrowLeft, ArrowUpFromLine, Check, ChevronRight, Download, Files, FileText, History as Clock, Layers3, LoaderCircle, Moon, Redo2, ScanText, ShieldCheck, Sparkles, Sun, Undo2, X } from "lucide-react"
import { Viewer, type ViewerHandle } from "./viewer"
import { clearDraft, recoverDraft, saveDraft } from "./draft"
import { append, inspectFile, pdfFile, type History } from "./history"
import type { Resume } from "./server"
import "./workspace.css"

const Recent = dynamic(() => import("./server/Recent").then(m => m.Recent), {ssr:false})
const Prepare = dynamic(() => import("./server/Prepare").then(m => m.Prepare), {ssr:false})
const LocalTools = dynamic(() => import("./local").then(m => m.LocalTools), {ssr:false})
const ServerTools = dynamic(() => import("./server").then(m => m.ServerTools), {ssr:false})
const ConvertTools = dynamic(() => import("./convert").then(m => m.ConvertTools), {ssr:false})
const CreateTools = dynamic(() => import("./convert").then(m => m.CreateTools), {ssr:false})
const BatchTools = dynamic(() => import("./batch").then(m => m.BatchTools), {ssr:false})

const panels = [
  ["local", Layers3, "Trang & nội dung", "Pages & content"],
  ["convert", ScanText, "Chuyển đổi", "Convert"],
  ["server", Sparkles, "Máy chủ & AI", "Server & AI"],
  ["batch", Files, "Hàng loạt", "Batch"],
  ["history", Clock, "Lịch sử", "History"],
] as const

type Panel = typeof panels[number][0]
type Preview = {file:File; label:string; accept:()=>Promise<void>; reject:()=>void; revision:number}
type Language = "vi" | "en"

function ThemeSwitch({lang}:{lang:Language}) {
  const { resolvedTheme, setTheme } = useTheme()
  return <button className="ps-icon" aria-label={lang === "vi" ? "Đổi giao diện" : "Change theme"}
    onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}><Moon className="dark:hidden"/><Sun className="hidden dark:block"/></button>
}

export function PdfWorkspace({ lang = "vi" }: { lang?: Language }) {
  useEffect(() => { document.documentElement.lang = lang }, [lang])
  const t = (vi:string,en:string) => lang === "vi" ? vi : en
  const input = useRef<HTMLInputElement>(null)
  const [file,setFile] = useState<File>()
  const [draft,setDraft] = useState<File|null>()
  const [resume,setResume] = useState<Resume>()
  const [mode,setMode] = useState<"open"|"create"|"batch"|"recent">("open")
  const [drag,setDrag] = useState(false)
  const [message,setMessage] = useState("")
  const [loading,setLoading] = useState(false)
  useEffect(() => { recoverDraft().then(setDraft).catch(() => setDraft(null)) }, [])
  async function open(source?:File, saved?:Resume) {
    if (!source || loading) return
    setLoading(true); setMessage("")
    try {
      const check = await inspectFile(source)
      if (check === "size") return setMessage(t("Tệp vượt quá 128 MiB.","File exceeds 128 MiB."))
      if (check === "format") return setMessage(t("Hãy chọn tệp PDF hợp lệ.","Choose a valid PDF file."))
      if (check === "signature" && !confirm(t("Tệp có thể có chữ ký số. Chỉnh sửa có thể làm mất hiệu lực chữ ký. Giữ bản gốc và mở bản sao?", "Possible digital signature. Edits may invalidate it. Keep the original and open a copy?"))) return
      setResume(saved)
      setFile(source)
    } catch { setMessage(t("Không đọc được tệp.","Unable to read the file.")) }
    finally { setLoading(false) }
  }
  if (file) return <Editor file={file} lang={lang} resume={resume} close={() => {setResume(undefined);setFile(undefined); setMode("open");recoverDraft().then(setDraft).catch(()=>setDraft(null))}} />
  return <main className="ps-home">
    <header className="ps-mast"><span><FileText/> Universal <b>PDF</b></span><span><a href={t("/en/pdf", "/vi/pdf")} hrefLang={t("en", "vi")}>{t("English", "Tiếng Việt")}</a><ThemeSwitch lang={lang}/></span></header>
    <div className="ps-intro">
      <div className="ps-copy">
        <span className="ps-eyebrow"><ShieldCheck/>{t("Xử lý ngay trên thiết bị", "Local processing")}</span>
        <h1>{t("Làm việc với PDF", "Work with PDFs")}<span>.</span></h1>
        <p>{t("Đọc và ghi chú, sắp xếp lại trang hoặc chuyển đổi tài liệu. Bạn chọn khi nào gửi bản sao lên máy chủ.", "Read and annotate, rearrange pages or convert documents. You decide when to send a copy to the server.")}</p>
        <nav aria-label={t("Bắt đầu","Start")}>
          {([["open", FileText, t("Mở PDF","Open PDF")],["create",Layers3,t("Tạo tài liệu","Create document")],["batch",Files,t("Xử lý hàng loạt","Batch processing")],["recent",Clock,t("PDF đã đồng bộ","Synced PDFs")]] as const).map(([id,Icon,label]) =>
            <button key={id} aria-pressed={mode===id} onClick={()=>setMode(id)}><Icon/>{label}<ChevronRight/></button>)}
        </nav>
      </div>
      <section className="ps-launch">
        {mode === "open" && <>
          <input type="file" accept="application/pdf,.pdf" hidden ref={input} onChange={event=>{void open(event.target.files?.[0]);event.target.value=""}}/>
          <button className="ps-drop" data-drag={drag} disabled={loading} onClick={()=>input.current?.click()}
            onDragOver={e=>{e.preventDefault();setDrag(true)}} onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);void open(e.dataTransfer.files[0])}}>
            <span className="ps-paper" aria-hidden><i/><i/><i/><i/><strong>PDF</strong></span>
            <strong>{t("Thả tài liệu vào đây","Drop your document here")}</strong>
            <span>{t("Một tệp PDF, tối đa 128 MiB","One PDF, up to 128 MiB")}</span>
            <span className="ps-primary">{loading ? <LoaderCircle className="animate-spin"/> : <ArrowUpFromLine/>}{t("Chọn tệp PDF","Choose PDF")}</span>
          </button>
          <Prepare lang={lang} open={open}/>
          {draft && <div className="ps-recovery"><button onClick={()=>void open(draft)}>{t("Mở bản nháp trong thẻ này","Recover tab draft")}</button><button className="ps-icon" aria-label={t("Xóa nháp","Remove draft")} onClick={()=>void clearDraft().then(()=>setDraft(null)).catch(()=>setMessage(t("Không thể xóa nháp","Cannot remove draft")))}><X/></button></div>}
        </>}
        {mode === "recent" && <Recent lang={lang} open={open}/>}
        {mode === "create" && <CreateTools lang={lang} open={open}/>}
        {mode === "batch" && <BatchTools lang={lang}/>}
        {message && <p role="alert">{message}</p>}
      </section>
    </div>
  </main>
}

function Editor({file,lang,close,resume}:{file:File;lang:Language;close:()=>void;resume?:Resume}) {
  const t = (vi:string,en:string) => lang === "vi" ? vi : en
  const viewer = useRef<ViewerHandle>(null)
  const [history,setHistory] = useState<History>({entries:[{file,label:t("Bản gốc","Original")}],index:0})
  const active = history.entries[history.index]
  const [revision,setRevision] = useState(1)
  const epoch = useRef(1)
  const [panel,setPanel] = useState<Panel>()
  const [ready,setReady] = useState(false)
  const [loadId,setLoadId] = useState(0)
  const [dirty,setDirty] = useState(false)
  const [message,setMessage] = useState("")
  const [pending,setPending] = useState<Preview>()
  const [before,setBefore] = useState(false)
  const [reviewed,setReviewed] = useState(false)
  const [busy,setBusy] = useState(false)
  const [autosave,setAutosave] = useState(false)
  const [saved,setSaved] = useState(0)
  const [downloaded,setDownloaded] = useState(1)
  const capture = useRef<{file:File;version:number}|undefined>(undefined)
  const unsaved = downloaded !== revision
  const error = t("Không thể lưu thay đổi. Tài liệu hiện tại vẫn được giữ.","Unable to save. Your current document has been preserved.")
  const conflict = t("Tài liệu đã thay đổi. Hãy chạy lại thao tác.","Document changed. Run the operation again.")
  const changed = useCallback(()=>{
    epoch.current++
    setRevision(epoch.current)
  },[])
  const snapshot = useCallback(async()=>{
    const handle = viewer.current
    if (!ready || !handle || revision !== epoch.current) throw Error(conflict)
    const bytes = dirty ? await handle.snapshot() : new Uint8Array(await active.file.arrayBuffer())
    if (revision !== epoch.current) throw Error(conflict)
    capture.current = {file:pdfFile(bytes,file.name),version:revision}
    return bytes
  },[active.file,dirty,conflict,file.name,ready,revision])
  useEffect(()=>{
    if (!unsaved) return
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true}
    window.addEventListener("beforeunload",warn)
    return ()=>window.removeEventListener("beforeunload",warn)
  },[unsaved])
  useEffect(()=>{
    if (!autosave || !ready || !unsaved || pending) return
    let live = true
    const timer = setTimeout(async()=>{
      const current=()=>live && revision===epoch.current
      try {
        const bytes=await snapshot()
        await saveDraft(pdfFile(bytes,file.name),current)
        if(current()) setSaved(revision)
      } catch {if(current()) {setMessage(error);setAutosave(false)}}
    },1500)
    return ()=>{live=false;clearTimeout(timer)}
  },[autosave,ready,revision,unsaved,pending,snapshot,file.name,error])

  function move(next:History) {
    setReady(false)
    setLoadId(id => id + 1)
    setDirty(false);setMessage("");setHistory(next);changed();capture.current=undefined
  }
  function apply(bytes:Uint8Array,label:string) {
    if (revision !== epoch.current || (dirty && capture.current?.version!==revision)) return setMessage(conflict)
    const base = dirty && capture.current ? append(history,{file:capture.current.file,label:t("Chú thích & biểu mẫu","Annotations & forms")}) : history
    move(append(base,{file:pdfFile(bytes,file.name),label}))
  }
  async function jump(index:number) {
    if (busy || pending || index<0 || index>=history.entries.length) return
    setBusy(true)
    try {
      let next = history
      if (dirty) {
        const bytes = await snapshot()
        next = append(history,{file:pdfFile(bytes,file.name),label:t("Chỉnh sửa","Edits")})
        index=next.entries.indexOf(history.entries[index])
        if (index<0) return setMessage(t("Vượt giới hạn lịch sử.","History limit reached."))
      }
      move({...next,index})
    } catch {setMessage(error)} finally {setBusy(false)}
  }
  async function download() {
    setBusy(true)
    try {
      const pdf = dirty ? pdfFile(await snapshot(),file.name) : active.file
      const url = URL.createObjectURL(pdf)
      const a=document.createElement("a")
      a.href=url;a.download=file.name.replace(/\.pdf$/i,"")+"-edited.pdf";a.click()
      setTimeout(()=>URL.revokeObjectURL(url),60000)
      setDownloaded(revision)
    } catch {setMessage(error)} finally {setBusy(false)}
  }
  async function approve() {
    if (!pending || busy || !reviewed) return
    setBusy(true)
    try {
      if (epoch.current !== pending.revision) return setMessage(conflict)
      const bytes = new Uint8Array(await pending.file.arrayBuffer())
      await pending.accept()
      apply(bytes,pending.label);setPending(undefined)
    } catch {setMessage(error)} finally {setBusy(false)}
  }
  const props = {lang,snapshot,apply,name:file.name}
  const title = panels.find(([id])=>id===panel)
  const [serverOpened,setServerOpened] = useState(!!resume)
  return <main className="ps-editor">
    <header className="ps-bar">
      <button className="ps-icon" disabled={busy||!!pending} title={t("Đóng tài liệu","Close document")} onClick={()=>{if(!unsaved||confirm(t("Đóng tài liệu chưa tải xuống?","Close without downloading?"))) close()}}><ArrowLeft/></button>
      <div className="ps-name"><strong title={file.name}>{file.name}</strong><small>{saved===revision && autosave ? t("Đã lưu nháp","Draft saved") : unsaved ? t("Chưa tải xuống","Not downloaded") : `${(active.file.size/1048576).toFixed(2)} MiB`}</small></div>
      <button className="ps-icon" disabled={busy||!!pending||(!dirty&&!history.index)} title={t("Hoàn tác phiên bản","Undo version")} onClick={()=>void jump(history.index-(dirty?0:1))}><Undo2/></button>
      <button className="ps-icon" disabled={busy||!!pending||dirty||history.index===history.entries.length-1} title={t("Làm lại phiên bản","Redo version")} onClick={()=>void jump(history.index+1)}><Redo2/></button>
      <ThemeSwitch lang={lang}/>
      <button className="ps-primary" disabled={!ready||busy||!!pending} aria-label={t("Tải bản sao","Download copy")} onClick={()=>void download()}><Download/><span>{t("Tải bản sao","Download copy")}</span></button>
    </header>
    {message && <div role="alert" className="ps-alert">{message}<button className="ps-icon" aria-label={t("Đóng","Dismiss")} onClick={()=>setMessage("")}><X/></button></div>}
    {pending && <div className="ps-approval"><strong>{pending.label}</strong>
      <button onClick={()=>setBefore(!before)}>{before?t("Xem sau","Show after"):t("Xem trước khi sửa","Show original")}</button>
      <button disabled={busy} onClick={()=>{pending.reject();setPending(undefined)}}>{t("Từ chối","Reject")}</button>
      <button className="ps-primary" disabled={busy||!reviewed||before} onClick={()=>void approve()}><Check/>{t("Chấp nhận","Accept")}</button>
    </div>}
    <div className="ps-body">
      <div className="ps-canvas">
        <div className="h-full" inert={!!pending || busy} hidden={!!pending && !before}>
          <Viewer key={loadId} ref={viewer} file={active.file} lang={lang} onDirty={()=>{setDirty(true);changed()}} onError={setMessage} onReady={()=>setReady(true)}/>
        </div>
        {pending && <div hidden={before} className="h-full"><Viewer file={pending.file} lang={lang} onReady={()=>setReviewed(true)} onDirty={()=>{setReviewed(false);setMessage(t("Bản xem thử đã thay đổi. Hãy từ chối và xem lại.","Preview was edited. Reject and preview again."))}} onError={setMessage}/></div>}
      </div>
      <aside hidden={!panel||!!pending} className="ps-panel">
        <header><strong>{title?.[lang==="vi"?2:3]}</strong><button className="ps-icon" aria-label={t("Thu gọn","Collapse")} onClick={()=>setPanel(undefined)}><X/></button></header>
        <div className="ps-scroll">
          {panel==="local" && <LocalTools key={loadId} {...props}/>}
          {panel==="convert" && <ConvertTools {...props}/>}
          {panel==="batch" && <BatchTools lang={lang}/>}
          {serverOpened && <div hidden={panel!=="server"}><ServerTools {...props} resume={resume} revision={revision} selection={async()=>await viewer.current?.selection()??""} goTo={page=>viewer.current?.goTo(page)}
            preview={(bytes,label,accept,reject)=>{if(revision!==epoch.current){reject();return setMessage(conflict)}setReviewed(false);setBefore(false);setPending({file:pdfFile(bytes,file.name),label,accept,reject,revision})}}/></div>}
          {panel==="history" && <div className="ps-history">
            <label><input type="checkbox" checked={autosave} onChange={e=>{setAutosave(e.target.checked);if(!e.target.checked){setSaved(0);void clearDraft().catch(()=>setMessage(error))}}}/>{t("Tự lưu bản nháp trong thẻ này","Autosave a draft in this tab")}</label>
            <p>{t("Khôi phục khi tải lại trong 24 giờ. Đóng thẻ sẽ mất khóa khôi phục. Hãy tải bản sao để giữ lâu dài.","Reload this tab within 24 hours to recover. Closing it discards the key. Download a copy to keep it.")}</p>
            {dirty && <button disabled={!ready||busy} onClick={()=>void snapshot().then(bytes=>{move(append(history,{file:pdfFile(bytes,file.name),label:t("Chỉnh sửa","Edits")}))}).catch(()=>setMessage(error))}>{t("Lưu mốc chỉnh sửa","Save checkpoint")}</button>}
            {history.entries.map(({label},index)=><button key={index} aria-current={index===history.index&&!dirty} disabled={busy||(!dirty&&index===history.index)} onClick={()=>void jump(index)}>{index+1}. {label}</button>)}
          </div>}
        </div>
      </aside>
      {!pending && <nav className="ps-rail" aria-label={t("Công cụ PDF","PDF tools")}>{panels.map(([id,Icon,vi,en])=><button key={id} disabled={!ready||busy} aria-pressed={panel===id} title={t(vi,en)} onClick={()=>{if(id==="server")setServerOpened(true);setPanel(panel===id?undefined:id)}}><Icon/><span>{t(vi,en)}</span></button>)}</nav>}
    </div>
  </main>
}
