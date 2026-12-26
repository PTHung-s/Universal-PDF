"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import dynamic from "next/dynamic"
import { useTheme } from "next-themes"
import { Search, Stamp, Type, LayoutGrid, Trash2, PanelRightClose, PanelRightOpen, ArrowLeft, FolderOpen, Check, Cloud, FilePlus2, Globe2, Merge, Scissors, RotateCw, Crop, Image as Picture, ListOrdered, Download, Files, FileText, History as Clock, Layers3, LoaderCircle, Moon, Redo2, ScanText, ShieldCheck, SlidersHorizontal, Sun, Undo2, X } from "lucide-react"
import { Viewer, type PageSource, type ViewerHandle } from "./viewer"
import { clearDraft, recoverDraft, saveDraft } from "./draft"
import { append, inspectFile, pdfFile, type History } from "./history"
import type { Resume } from "./server"
import { DocumentArt } from "./document-art"
import { tools, type Tool } from "./local/model"
import "./workspace.css"

const shortcuts = [
  ["merge", Merge, "Ghép PDF", "Merge PDF"],
  ["split", Scissors, "Tách PDF", "Split PDF"],
  ["rotate", RotateCw, "Xoay trang", "Rotate pages"],
  ["crop", Crop, "Cắt lề", "Crop pages"],
  ["numbers", ListOrdered, "Đánh số trang", "Page numbers"],
  ["order", LayoutGrid, "Sắp xếp", "Reorder"],
  ["delete", Trash2, "Xóa trang", "Delete pages"],
  ["text", Type, "Thêm chữ", "Add text"],
  ["watermark", Stamp, "Hình mờ", "Watermark"],
  ["convert", Picture, "PDF sang ảnh", "PDF to image"],
] as const

type Shortcut = Tool | "convert"

function normalize(value:string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("đ","d")
}


const Recent = dynamic(() => import("./server/Recent").then(m => m.Recent), {ssr:false})
const Prepare = dynamic(() => import("./server/Prepare").then(m => m.Prepare), {ssr:false})
const LocalTools = dynamic(() => import("./local").then(m => m.LocalTools), {ssr:false})
const ServerTools = dynamic(() => import("./server").then(m => m.ServerTools), {ssr:false})
const ConvertTools = dynamic(() => import("./convert").then(m => m.ConvertTools), {ssr:false})
const CreateTools = dynamic(() => import("./convert").then(m => m.CreateTools), {ssr:false})
const BatchTools = dynamic(() => import("./batch").then(m => m.BatchTools), {ssr:false})

const panels = [
  ["local", Layers3, "Chỉnh sửa", "Edit"],
  ["convert", ScanText, "Chuyển đổi", "Convert"],
  ["server", SlidersHorizontal, "Nâng cao", "Advanced"],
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
  const intent = useRef<Shortcut | undefined>(undefined)
  const [search,setSearch] = useState("")
  const [extras,setExtras] = useState<File[]>([])
  const [shortcut,setShortcut] = useState<Shortcut>()
  function choose(tool?: Shortcut) {
    intent.current = tool
    if (input.current) {
      input.current.multiple = !tool || tool === "merge"
      input.current.click()
    }
  }
  const [file,setFile] = useState<File>()
  const [draft,setDraft] = useState<File|null>()
  const [resume,setResume] = useState<Resume>()
  const [mode,setMode] = useState<"open"|"create"|"batch"|"recent">("open")
  const [visited,setVisited] = useState({create:false, batch:false})
  const [drag,setDrag] = useState(false)
  const [message,setMessage] = useState("")
  const [loading,setLoading] = useState(false)
  useEffect(() => { recoverDraft().then(setDraft).catch(() => setDraft(null)) }, [])
  async function open(source?:File, saved?:Resume, tool?:Shortcut, more:File[] = []) {
    if (!source || loading) return
    setLoading(true); setMessage("")
    try {
      const check = await inspectFile(source)
      if (check === "size") return setMessage(t("Tệp vượt quá 128 MiB.","File exceeds 128 MiB."))
      if (check === "format") return setMessage(t("Hãy chọn tệp PDF hợp lệ.","Choose a valid PDF file."))
      if (check === "signature" && !confirm(t("Tệp có thể có chữ ký số. Chỉnh sửa có thể làm mất hiệu lực chữ ký. Giữ bản gốc và mở bản sao?", "Possible digital signature. Edits may invalidate it. Keep the original and open a copy?"))) return
      setExtras(more)
      setShortcut(tool)
      setResume(saved)
      setFile(source)
    } catch { setMessage(t("Không đọc được tệp.","Unable to read the file.")) }
    finally { setLoading(false) }
  }
  function openFiles(files: FileList | null, tool?: Shortcut) {
    const [first, ...more] = Array.from(files ?? [])
    void open(first, undefined, more.length ? "merge" : tool, more)
  }
  const query = normalize(search.trim())
  const matches = (Object.keys(tools) as Tool[]).filter(key => {
    const quick = shortcuts.find(([id]) => id === key)
    return normalize([...tools[key],quick?.[2],quick?.[3]].join(" ")).includes(query)
  })
  const conversion = normalize("PDF sang ảnh PDF to image").includes(query)
  if (file) return <Editor extras={extras} shortcut={shortcut} file={file} lang={lang} resume={resume} close={() => {setResume(undefined);setExtras([]);setFile(undefined); setMode("open");recoverDraft().then(setDraft).catch(()=>setDraft(null))}} />
  const tabs = [
    ["open", FolderOpen, t("Mở PDF", "Open PDF")],
    ["create", FilePlus2, t("Tạo PDF", "Create PDF")],
    ["batch", Files, t("Hàng loạt", "Batch")],
    ["recent", Cloud, t("Đã đồng bộ", "Synced")],
  ] as const
  return <main className="ps-home" lang={lang}>
    <header className="ps-mast">
      <div className="ps-brand"><svg viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="9" fill="currentColor"/>
        <path d="M8 9v8a8 8 0 0 0 16 0V9m-5 0v8a3 3 0 0 1-6 0V9" fill="none" stroke="white" strokeWidth="2.6" strokeLinecap="round"/>
      </svg>Universal PDF</div>
      <nav aria-label={t("Tài liệu", "Documents")}>
        {tabs.map(([id,Icon,label]) => <button key={id} disabled={loading} aria-pressed={mode===id}
          onClick={()=>{
            if (id === "create" || id === "batch") setVisited(previous => ({...previous,[id]:true}))
            setMode(id)
            setMessage("")
            setDrag(false)
          }}><Icon/>{label}</button>)}
      </nav>
      <div className="ps-options">
        <a href={t("/en/pdf", "/vi/pdf")} hrefLang={t("en", "vi")} aria-label={t("English", "Tiếng Việt")}><Globe2/>{t("EN", "VI")}</a>
        <ThemeSwitch lang={lang}/>
      </div>
    </header>
    <section className="ps-launch" data-mode={mode}>
      <h1 className={mode === "open" ? "sr-only" : undefined}>{tabs.find(([id])=>id===mode)?.[2]}</h1>
      {mode === "open" && <>
        <input type="file" accept="application/pdf,.pdf" hidden ref={input} onChange={event=>{openFiles(event.target.files,intent.current);event.target.value=""}}/>
        <button className="ps-drop" data-drag={drag} disabled={loading} onClick={()=>choose()}
          onDragOver={e=>{e.preventDefault();setDrag(true)}} onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);openFiles(e.dataTransfer.files)}}>
          <DocumentArt/>
          <strong>{drag ? t("Thả để mở", "Drop to open") : t("Thả PDF vào đây", "Drop PDFs here")}</strong>
          <span className="ps-primary">{loading ? <LoaderCircle className="animate-spin"/> : <FolderOpen/>}{loading ? t("Đang mở…", "Opening…") : t("Chọn tệp", "Choose file")}</span>
          <span className="ps-limit">{t("Chọn nhiều tệp để ghép · Tối đa 128 MiB", "Select multiple files to merge · Up to 128 MiB")}</span>
        </button>
        {draft && <div className="ps-recovery"><button onClick={()=>void open(draft)}>{t("Mở bản nháp trong thẻ này","Recover tab draft")}</button><button className="ps-icon" aria-label={t("Xóa nháp","Remove draft")} onClick={()=>void clearDraft().then(()=>setDraft(null)).catch(()=>setMessage(t("Không thể xóa nháp","Cannot remove draft")))}><X/></button></div>}
        {message && <p role="alert">{message}</p>}
        <div className="ps-quick">
          <header><h2>{t("Công cụ nhanh", "Quick tools")}</h2>
            <label><Search size={16}/><input type="search" aria-label={t("Tìm công cụ","Search tools")} placeholder={t("Tìm công cụ…","Search tools…")} value={search} onChange={e=>setSearch(e.target.value)}/></label>
          </header>
          {query ? <div>
            {matches.map(key=><button key={key} disabled={loading} onClick={()=>choose(key)}>{tools[key][lang==="vi"?1:0]}</button>)}
            {conversion && <button disabled={loading} onClick={()=>choose("convert")}>{t("PDF sang ảnh","PDF to image")}</button>}
            {!matches.length && !conversion && <p role="status">{t("Không tìm thấy công cụ","No matching tools")}</p>}
          </div> : <div>{shortcuts.map(([key,Icon,vi,en]) => <button key={key} disabled={loading} onClick={()=>choose(key)}
            title={t(`${vi} · Chọn tệp PDF`, `${en} · Choose a PDF`)}>
            <span><Icon/></span>{t(vi,en)}
          </button>)}</div>}
        </div>
        <div className="ps-utilities">
          <span><ShieldCheck/>{t("Mở tệp trên thiết bị", "Files open locally")}</span>
          <Prepare lang={lang} open={open}/>
        </div>
      </>}
      {mode === "recent" && <Recent lang={lang} open={open}/>}
      {visited.create && <div hidden={mode !== "create"}><CreateTools lang={lang} open={open}/></div>}
      {visited.batch && <div hidden={mode !== "batch"}><BatchTools lang={lang}/></div>}
      {mode !== "open" && message && <p role="alert">{message}</p>}
    </section>
  </main>
}

function Editor({extras,file,lang,close,resume,shortcut}:{extras:File[];shortcut?:Shortcut;file:File;lang:Language;close:()=>void;resume?:Resume}) {
  const t = (vi:string,en:string) => lang === "vi" ? vi : en
  const [notice,setNotice] = useState("")
  useEffect(()=>{
    if (!notice) return
    const timer = setTimeout(()=>setNotice(""), 2400)
    return ()=>clearTimeout(timer)
  },[notice])
  const [pages,setPages] = useState<PageSource>()
  const viewer = useRef<ViewerHandle>(null)
  const [history,setHistory] = useState<History>({entries:[{file,label:t("Bản gốc","Original")}],index:0})
  const active = history.entries[history.index]
  const [revision,setRevision] = useState(1)
  const epoch = useRef(1)
  const [panel,setPanel] = useState<Panel | undefined>(shortcut === "convert" ? "convert" : shortcut ? "local" : undefined)
  const [operation,setOperation] = useState<Tool>(shortcut && shortcut !== "convert" ? shortcut : "merge")
  const [ready,setReady] = useState(false)
  const [loadId,setLoadId] = useState(0)
  const [dirty,setDirty] = useState(false)
  const [message,setMessage] = useState("")
  const [pending,setPending] = useState<Preview>()
  const reviewing = useRef(false)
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
    setPages(undefined)
    setReady(false)
    setLoadId(id => id + 1)
    setDirty(false);setMessage("");setHistory(next);changed();capture.current=undefined
  }
  function apply(bytes:Uint8Array,label:string) {
    if (reviewing.current || revision !== epoch.current || (dirty && capture.current?.version!==revision)) return setMessage(conflict)
    const base = dirty && capture.current ? append(history,{file:capture.current.file,label:t("Chú thích & biểu mẫu","Annotations & forms")}) : history
    move(append(base,{file:pdfFile(bytes,file.name),label}))
    setNotice(t("Đã áp dụng","Applied") + " · " + label)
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
      setNotice(next.entries[index].label)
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
      reviewing.current=false
      apply(bytes,pending.label);setPending(undefined)
    } catch {setMessage(error)} finally {setBusy(false)}
  }
  const props = {lang,snapshot,apply,name:file.name}
  const title = panels.find(([id])=>id===panel)
  const [opened,setOpened] = useState<Partial<Record<Panel,boolean>>>(()=>({server:!!resume, ...(panel ? {[panel]:true} : {})}))
  const [reading,setReading] = useState(false)
  const collapse = useRef<HTMLButtonElement>(null)
  const rail = useRef<HTMLElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const toggleLabel = reading ? t("Hiện công cụ","Show tools") : t("Ẩn công cụ","Hide tools")
  useEffect(()=>{
    if (pending || reading || !panel) return
    if (scroll.current) scroll.current.scrollTop = 0
    collapse.current?.focus({preventScroll:true})
  },[panel, pending, reading])
  function closePanel() {
    rail.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus()
    setPanel(undefined)
  }
  return <main className="ps-editor">
    <header className="ps-bar">
      <button className="ps-icon" disabled={busy||!!pending} title={t("Đóng tài liệu","Close document")} onClick={()=>{if(!unsaved||confirm(t("Đóng tài liệu chưa tải xuống?","Close without downloading?"))) close()}}><ArrowLeft/></button>
      <FileText className="ps-file-icon"/><div className="ps-name"><strong title={file.name}>{file.name}</strong><small>{saved===revision && autosave ? t("Đã lưu nháp","Draft saved") : unsaved ? t("Chưa tải xuống","Not downloaded") : active.file.size < 1048576 ? `${Math.ceil(active.file.size/1024)} KiB` : `${(active.file.size/1048576).toFixed(2)} MiB`}</small></div>
      <button className="ps-icon" disabled={busy||!!pending||(!dirty&&!history.index)} title={t("Hoàn tác phiên bản","Undo version")} onClick={()=>void jump(history.index-(dirty?0:1))}><Undo2/></button>
      <button className="ps-icon" disabled={busy||!!pending||dirty||history.index===history.entries.length-1} title={t("Làm lại phiên bản","Redo version")} onClick={()=>void jump(history.index+1)}><Redo2/></button>
      <span className="ps-divider"/>
      {!pending && <button className="ps-icon" title={toggleLabel} aria-label={toggleLabel} aria-controls="pdf-tools" aria-expanded={!reading} onClick={()=>setReading(value=>!value)}>
        {reading ? <PanelRightOpen/> : <PanelRightClose/>}
      </button>}
      <ThemeSwitch lang={lang}/>
      <button className="ps-primary" disabled={!ready||busy||!!pending} aria-label={t("Tải bản sao","Download copy")} onClick={()=>void download()}><Download/><span>{t("Tải bản sao","Download copy")}</span></button>
    </header>
    {message && <div role="alert" className="ps-alert">{message}<button className="ps-icon" aria-label={t("Đóng","Dismiss")} onClick={()=>setMessage("")}><X/></button></div>}
    {pending && <div className="ps-approval"><strong>{pending.label}</strong>
      <button onClick={()=>setBefore(!before)}>{before?t("Xem sau","Show after"):t("Xem trước khi sửa","Show original")}</button>
      <button disabled={busy} onClick={()=>{pending.reject();reviewing.current=false;setPending(undefined)}}>{t("Từ chối","Reject")}</button>
      <button className="ps-primary" disabled={busy||!reviewed||before} onClick={()=>void approve()}><Check/>{t("Chấp nhận","Accept")}</button>
    </div>}
    <div className="ps-body">
      <div className="ps-canvas" aria-busy={!ready}>
        {ready && notice && !pending && <div className="ps-notice" role="status"><Check size={16}/>{notice}</div>}
        {!ready && !message && <div className="ps-loading" role="status"><LoaderCircle size={22} className="animate-spin"/>{t("Đang mở PDF…","Opening PDF…")}</div>}
        <div className="h-full" inert={!!pending || busy} hidden={!!pending && !before}>
          <Viewer key={loadId} ref={viewer} file={active.file} lang={lang} onDirty={()=>{setDirty(true);changed()}} onError={setMessage} onReady={source=>{setPages(source);setReady(true)}}/>
        </div>
        {pending && <div hidden={before} className="h-full"><Viewer file={pending.file} lang={lang} onReady={()=>setReviewed(true)} onDirty={()=>{setReviewed(false);setMessage(t("Bản xem thử đã thay đổi. Hãy từ chối và xem lại.","Preview was edited. Reject and preview again."))}} onError={setMessage}/></div>}
      </div>
      <aside id="pdf-panel" aria-labelledby="pdf-panel-title" hidden={reading||!panel||!!pending} className="ps-panel"
        onKeyDown={event=>{
          if (event.key!=="Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return
          if ((event.target as HTMLElement).closest('input, textarea, select, [contenteditable=true], [role=combobox], [role=dialog], dialog')) return
          event.preventDefault()
          closePanel()
        }}>
        <header><strong id="pdf-panel-title">{title?.[lang==="vi"?2:3]}</strong><button className="ps-icon" aria-label={t("Thu gọn","Collapse")} ref={collapse} onClick={closePanel}><X/></button></header>
        <div ref={scroll} className="ps-scroll" inert={!ready || busy} aria-busy={!ready || busy}>
          {opened.local && pages && <div hidden={panel!=="local"}><LocalTools key={loadId} pages={pages} extras={loadId===0 ? extras : []} {...props} initialTool={operation} onToolChange={setOperation}/></div>}
          {opened.convert && <div hidden={panel!=="convert"}><ConvertTools {...props}/></div>}
          {opened.batch && <div hidden={panel!=="batch"}><BatchTools lang={lang}/></div>}
          {opened.server && <div hidden={panel!=="server"}><ServerTools {...props} resume={resume} revision={revision} selection={async()=>await viewer.current?.selection()??""} goTo={page=>viewer.current?.goTo(page)}
            preview={(bytes,label,accept,reject)=>{if(revision!==epoch.current){reject();return setMessage(conflict)}reviewing.current=true;setReviewed(false);setBefore(false);setPending({file:pdfFile(bytes,file.name),label,accept,reject,revision})}}/></div>}
          {panel==="history" && <div className="ps-history">
            <label><input type="checkbox" checked={autosave} onChange={e=>{setAutosave(e.target.checked);if(!e.target.checked){setSaved(0);void clearDraft().catch(()=>setMessage(error))}}}/>{t("Tự lưu bản nháp","Autosave a draft in this tab")}</label>
            <p>{t("Nháp giữ 24 giờ trong thẻ này. Tải bản sao trước khi đóng thẻ.","Reload this tab within 24 hours to recover. Closing it discards the key. Download a copy to keep it.")}</p>
            {dirty && <button disabled={!ready||busy} onClick={()=>void snapshot().then(bytes=>{move(append(history,{file:pdfFile(bytes,file.name),label:t("Chỉnh sửa","Edits")}))}).catch(()=>setMessage(error))}>{t("Lưu mốc chỉnh sửa","Save checkpoint")}</button>}
            {history.entries.map(({label},index)=><button key={index} aria-current={index===history.index&&!dirty} disabled={busy||(!dirty&&index===history.index)} onClick={()=>void jump(index)}>{index+1}. {label}</button>)}
          </div>}
        </div>
      </aside>
      {!pending && <nav id="pdf-tools" ref={rail} hidden={reading} className="ps-rail" aria-label={t("Công cụ PDF","PDF tools")}>{panels.map(([id,Icon,vi,en])=><button key={id} disabled={!ready||busy} aria-controls="pdf-panel" aria-expanded={panel===id} aria-pressed={panel===id} title={t(vi,en)} onClick={()=>{setOpened(old=>({...old,[id]:true}));setPanel(panel===id?undefined:id)}}><Icon/><span>{t(vi,en)}</span></button>)}</nav>}
    </div>
  </main>
}
