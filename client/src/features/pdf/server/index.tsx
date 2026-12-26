'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isAxiosError } from 'axios'
import { CloudCheck, CloudUpload, Download, History, LoaderCircle, LockKeyhole, RefreshCw, Sparkles, Trash2, Wrench, X } from 'lucide-react'
import { TokenField } from './TokenField'
import { apiClient, MissingToken } from '@/lib/api-client'
import { action, primary, ToolForm } from './ToolForm'
import type { PreviewPage } from './region'
import { Chat, type Answer } from './Chat'
import { comparePages, comparisonPages, comparisonReport, comparisonStatus, maxComparisonPages, type Comparison } from './comparison'
import { Result } from './Result'
import { IndexJob } from './IndexJob'
import { saveFile, toolTitle, type Command, type Tool, type Translate } from './schema'

export type Resume = { document: DocumentInfo; catalog: Catalog }

export interface ServerToolsProps {
  resume?: Resume
  lang: 'vi' | 'en'
  snapshot: () => Promise<Uint8Array>
  name: string
  revision: number
  selection: () => Promise<string>
  goTo: (page: number) => void
  preview: (bytes: Uint8Array, label: string, accept: () => Promise<void>, reject: () => void) => void
  apply: (bytes: Uint8Array, label: string) => void
}

type DocumentInfo = { id: string; version: number; sha256: string; page_count: number }
type Version = Pick<DocumentInfo, 'version' | 'sha256'> & { operation: string }
type Catalog = { ai: boolean; tools: Tool[]; version: number; page_count: number; signed: boolean }
const base = '/api/pdf/documents'
const endpoint = (doc: DocumentInfo) => `${base}/${encodeURIComponent(doc.id)}`
const maxSize = 32 * 1024 * 1024

function errorText(error: unknown, t: Translate) {
  const retry = t('Check your connection and try again.', 'Kiểm tra kết nối và thử lại.')
  if (error instanceof MissingToken) return t('Enter your access token.', 'Hãy nhập mã truy cập.')
  if (!isAxiosError(error)) return error instanceof Error ? error.message : retry
  const response = error.response
  if (!response) return retry
  let body = response.data
  if (body instanceof ArrayBuffer) {
    try { body = JSON.parse(new TextDecoder().decode(body)) } catch { body = null }
  }
  const detail = body?.detail ?? body?.message
  if (detail === 'pdfa_must_be_last') return t('Move PDF/A conversion to the last step.', 'Hãy chuyển sang PDF/A ở bước cuối cùng.')
  if (detail === 'pdfa_validation_failed') return t('The converted PDF failed validation. No output was saved.', 'Bản chuyển đổi không đạt chuẩn PDF/A. Chưa lưu kết quả.')
  if (detail === 'pdfa_unavailable') return t('PDF/A conversion is unavailable.', 'Hiện chưa thể chuyển sang PDF/A.')
  if (detail === 'signed_document') return t('Editing could invalidate a digital signature. Use an unsigned copy.', 'Chỉnh sửa có thể làm mất hiệu lực chữ ký số. Hãy dùng bản chưa ký.')
  if (response.status === 401) return t('Enter a valid access token.', 'Hãy nhập mã truy cập hợp lệ.')
  if (response.data?.detail === 'index_not_found') return t('Index deleted. Reopen the index to refresh.', 'Chỉ mục đã bị xóa. Mở lại phần Chỉ mục tài liệu để cập nhật.')
  if (response.data?.detail === 'remove_existing_index') return t('Delete the existing index first.', 'Hãy xóa chỉ mục hiện có trước.')
  if (response.data?.detail === 'index_not_ready') return t('Index is not ready.', 'Chỉ mục chưa sẵn sàng.')
  if (response.status === 404) return t('PDF service disabled or copy expired. Check with your administrator or upload a fresh copy.', 'Dịch vụ PDF chưa bật hoặc bản sao đã hết hạn. Liên hệ quản trị viên hoặc tải bản mới lên.')
  if (response.status === 409) return t('Server version changed. Refresh history before syncing.', 'Phiên bản trên máy chủ đã thay đổi. Làm mới lịch sử trước khi đồng bộ.')
  if (response.status === 413) return t('Limit PDFs to 32 MiB and tool attachments to 3 MB.', 'Giới hạn PDF ở 32 MiB và tệp đính kèm ở 3 MB.')
  if (response.data?.detail === 'empty_region') return t('No complete text block in this region. Expand the selection.', 'Vùng này chưa chứa trọn khối chữ nào. Hãy mở rộng vùng chọn.')
  if (response.status === 422) return t('Check the PDF, page range and tool values. Unlock encrypted files first.', 'Kiểm tra PDF, khoảng trang và thông số công cụ. Mở khóa tệp đã mã hóa trước.')
  if (response.status === 502 || response.status === 503) return t('Service unavailable. Try again later or contact your administrator.', 'Dịch vụ chưa sẵn sàng. Thử lại sau hoặc liên hệ quản trị viên.')
  if (response.status === 429) return t('Too many requests. Try again shortly.', 'Quá nhiều yêu cầu. Hãy thử lại sau.')
  const message = typeof detail === 'string' ? detail : Array.isArray(detail) ? detail.map(item => item?.msg).join(', ') : detail?.message
  return `${response.status} · ${typeof message === 'string' && message ? message.slice(0, 500) : t('Check the input or try again later.', 'Kiểm tra dữ liệu hoặc thử lại sau.')}`
}

export function ServerTools({ resume, lang, snapshot, name, revision, selection, goTo, preview, apply }: ServerToolsProps) {
  const t: Translate = (en, vi) => lang === 'vi' ? vi : en
  const [doc, setDoc] = useState<DocumentInfo | undefined>(resume?.document)
  const [synced, setSynced] = useState<number | undefined>(resume ? 1 : undefined)
  const [catalog, setCatalog] = useState<Catalog | undefined>(resume?.catalog)
  const [comparePage, setComparePage] = useState('1')
  const pages = comparisonPages(comparePage)
  const [comparisons, setComparisons] = useState<Comparison[]>([])
  const [previewIndex, setPreviewIndex] = useState(0)
  const comparison = comparisons[previewIndex]
  const [versions, setVersions] = useState<Version[]>([])
  const [tab, setTab] = useState<'tools' | 'ai' | 'history'>('tools')
  const [result, setResult] = useState<unknown>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [reviewing, setReviewing] = useState(false)
  const [missing, setMissing] = useState(false)
  const active = useRef<AbortController | null>(null)
  const current = useRef(revision)
  const stale = synced !== revision
  const changed = t('Local edits detected. Sync to continue.', 'Đã có chỉnh sửa trên máy. Đồng bộ để tiếp tục.')
  useLayoutEffect(() => { current.current = revision }, [revision])
  useEffect(() => () => { active.current?.abort() }, [])

  function checkRevision() {
    if (current.current !== revision) throw new Error(changed)
  }

  async function run(label: string, request: (signal: AbortSignal) => Promise<void>, propagate = false) {
    if (active.current) {
      if (propagate) throw new Error(t('Another request is running.', 'Đang xử lý yêu cầu khác.'))
      return
    }
    const controller = new AbortController()
    active.current = controller
    setBusy(label)
    setError('')
    try {
      await request(controller.signal)
      controller.signal.throwIfAborted()
      return true
    } catch (e) {
      const message = controller.signal.aborted ? t('Request cancelled.', 'Đã hủy yêu cầu.') : errorText(e, t)
      if (isAxiosError(e) && e.response?.status === 409 && !['remove_existing_index', 'index_not_ready'].includes(e.response.data?.detail)) setSynced(undefined)
      if (doc && isAxiosError(e) && e.response?.status === 404 && e.response.data?.detail !== 'index_not_found') setMissing(true)
      setError(message)
      if (propagate) throw new Error(message)
      return false
    } finally {
      active.current = null
      setBusy('')
    }
  }

  async function loadCatalog(info: DocumentInfo, signal: AbortSignal) {
    const { data } = await apiClient.get<Catalog>(`${endpoint(info)}/tools`, { signal })
    if (!Array.isArray(data.tools)) throw new Error(t('Check the PDF service configuration.', 'Kiểm tra cấu hình dịch vụ PDF.'))
    if (data.version !== info.version) {
      setSynced(undefined)
      throw new Error(t('Server version changed. Refresh history.', 'Phiên bản đã đổi. Hãy làm mới lịch sử.'))
    }
    setCatalog(data)
  }

  async function upload(bytes: Uint8Array, signal: AbortSignal, commandId: string, accepted = false, historyCommand?: Command) {
    if (bytes.length > maxSize) throw new Error(t('Choose a PDF up to 32 MiB.', 'Chọn PDF tối đa 32 MiB.'))
    signal.throwIfAborted()
    checkRevision()
    const { data } = await apiClient.request<DocumentInfo>({
      method: doc ? 'PUT' : 'POST', url: doc ? endpoint(doc) : base,
      headers: { 'Content-Type': 'application/pdf' }, data: bytes.slice().buffer, signal,
      params: doc ? { expected_version: doc.version, command_id: commandId,
        history_action: historyCommand?.operation, target_version: historyCommand?.params.version } : undefined,
    })
    if (!data.id || !Number.isInteger(data.version)) throw new Error(t('Check the PDF service configuration.', 'Kiểm tra cấu hình dịch vụ PDF.'))
    setDoc(data)
    setCatalog(undefined)
    setMissing(false)
    setVersions([])
    setComparisons([])
    setResult(undefined)
    setSynced(undefined)
    checkRevision()
    // The parent applies approved bytes immediately after accept resolves.
    setSynced(revision + (accepted ? 1 : 0))
    return data
  }

  function sync() {
    void run(t('Syncing PDF…', 'Đang đồng bộ PDF…'), async signal => {
      const info = await upload(await snapshot(), signal, crypto.randomUUID())
      setTab('tools')
      await loadCatalog(info, signal)
    })
  }

  function review(commands: Command[], label: string, dismissed?: () => void) {
    if (!doc || stale) return
    void run(t('Preparing preview…', 'Đang tạo bản xem trước…'), async signal => {
      checkRevision()
      const { data } = await apiClient.post<ArrayBuffer>(`${endpoint(doc)}/preview`, {
        expected_version: doc.version, commands: commands.map(({ operation, params }) => ({ operation, params })),
      }, { responseType: 'arraybuffer', signal })
      checkRevision()
      if (commands.length === 1 && commands[0].operation === 'pdf.encrypt') {
        return saveFile(new Blob([data], { type: 'application/pdf' }), `${name.replace(/\.pdf$/i, '')}-encrypted.pdf`)
      }
      const bytes = new Uint8Array(data)
      const commandId = crypto.randomUUID()
      setReviewing(true)
      preview(bytes.slice(), label, async () => {
        await run(t('Saving approved version…', 'Đang lưu phiên bản đã duyệt…'), async signal => {
          const history = ['pdf.undo', 'pdf.redo', 'pdf.restore_version'].includes(commands[0].operation)
          const saved = await upload(bytes, signal, commandId, true, history ? commands[0] : undefined)
          // A discovery failure must not undo an acknowledged save.
          try { await loadCatalog(saved, signal) } catch (e) { setError(errorText(e, t)) }
        }, true)
        setReviewing(false)
      }, () => { setReviewing(false); dismissed?.() })
    })
  }

  function history() {
    if (!doc) return
    setTab('history')
    void run(t('Loading versions…', 'Đang tải lịch sử…'), async signal => {
      const { data } = await apiClient.get<Version[]>(`${endpoint(doc)}/history`, { signal })
      const sorted = data.sort((a, b) => b.version - a.version)
      setVersions(sorted)
      if (sorted.length && sorted[0].version !== doc.version) {
        setSynced(undefined)
        setDoc({ ...doc, version: sorted[0].version, sha256: sorted[0].sha256 })
      }
    })
  }

  function compare(version: number) {
    if (!doc || stale || !pages.length) return
    const label = t('Comparing…', 'Đang so sánh…')
    void run(label, async signal => {
      setComparisons([])
      setPreviewIndex(0)
      const results = await comparePages(pages, signal, t, async (page, index) => {
        checkRevision()
        setBusy(`${label} ${index + 1}/${pages.length}`)
        const { data } = await apiClient.get(`${endpoint(doc)}/compare`, {
          params: { version, expected_version: doc.version, page }, signal,
        })
        return { ...data, from: version, to: doc.version }
      })
      checkRevision()
      setComparisons(results)
    })
  }

  function getVersion(version: number, restore: boolean) {
    if (!doc) return
    if (restore && !window.confirm(t('Replace local work with this version? Sync separately to save it as a new version.', 'Thay bản đang mở bằng phiên bản này? Đồng bộ riêng để lưu thành phiên bản mới.'))) return
    void run(t('Loading PDF…', 'Đang tải PDF…'), async signal => {
      const { data } = await apiClient.get<ArrayBuffer>(`${endpoint(doc)}/file`, { params: { version }, responseType: 'arraybuffer', signal })
      if (!restore) return saveFile(new Blob([data], { type: 'application/pdf' }), `${name.replace(/\.pdf$/i, '')}-v${version}.pdf`)
      // Preserve any unsynced viewer edits in the parent's undo history.
      await snapshot()
      signal.throwIfAborted()
      checkRevision()
      setSynced(undefined)
      apply(new Uint8Array(data), `${t('Restore', 'Khôi phục')} v${version}`)
    })
  }

  function disconnect() {
    setDoc(undefined)
    setCatalog(undefined)
    setSynced(undefined)
    setResult(undefined)
    setVersions([])
    setComparisons([])
    setMissing(false)
    setError('')
  }

  function remove() {
    if (!doc || !window.confirm(t('Permanently delete all server versions? The local PDF stays open.', 'Xóa vĩnh viễn mọi phiên bản trên máy chủ? PDF trên máy vẫn mở.'))) return
    void run(t('Deleting…', 'Đang xóa…'), async signal => {
      await apiClient.delete(endpoint(doc), { signal, params: { expected_version: doc.version } })
      disconnect()
    })
  }

  const tabs = [['tools', Wrench, t('Tools', 'Công cụ')], ['ai', Sparkles, t('Ask AI', 'Hỏi AI')], ['history', History, t('History', 'Lịch sử')]] as const
  const loading = t('Loading tools…', 'Đang tải công cụ…')
  const renderPage = (page: number, receive: (image: PreviewPage) => void) => run(loading, async signal => {
    if (!doc) throw Error(t('Sync the PDF first.', 'Hãy đồng bộ PDF trước.'))
    checkRevision()
    const { data } = await apiClient.post<PreviewPage>(`${endpoint(doc)}/run`, {
      expected_version: doc.version, operation: 'pdf.render_page', params: { page, scale: 1 },
    }, { signal })
    checkRevision()
    receive(data)
  })
  return <section className="h-full w-[340px] max-w-full overflow-y-auto overscroll-contain bg-card text-[13px] leading-relaxed text-card-foreground [overflow-wrap:anywhere] [&_button:enabled]:cursor-pointer" aria-label={t('Server tools', 'Công cụ máy chủ')}>
    <div className="sticky top-0 z-10 bg-card">
      {doc && <div className="flex items-center gap-2 border-b border-border px-4 py-2 text-xs">
        {stale ? <CloudUpload size={16} className="text-warning" /> : <CloudCheck size={16} className="text-success" />}
        <span className="flex-1">{stale ? t('Local changes', 'Chưa đồng bộ') : t('Synced', 'Đã đồng bộ')} · v{doc.version}</span>
        {stale && <button disabled={!!busy || reviewing} className={primary} onClick={sync}>{t('Sync PDF', 'Đồng bộ PDF')}</button>}
        <button disabled={!!busy || reviewing} className={`${action} text-muted-foreground hover:text-destructive`} title={t('Delete server copy', 'Xóa bản trên máy chủ')} aria-label={t('Delete server copy', 'Xóa bản trên máy chủ')} onClick={remove}><Trash2 size={15} /></button>
      </div>}
      {busy && <div role="status" className="flex items-center gap-2 bg-accent px-4 py-2 text-xs text-accent-foreground">
        <LoaderCircle className="animate-spin" size={15} /><span className="flex-1">{busy}</span>
        <button className={action} onClick={() => active.current?.abort()}>{t('Cancel', 'Hủy')}</button>
      </div>}
      {error && <div role="alert" className="flex items-start gap-1 bg-destructive/10 px-4 py-2 text-xs text-destructive"><span className="flex-1">{error}</span><button aria-label={t('Dismiss', 'Đóng')} onClick={() => setError('')}><X size={16} /></button></div>}
    </div>
    <fieldset disabled={!!busy || reviewing} className="min-w-0">
      <details className="p-2" open={!doc}>
        <summary>{t('Server access','Kết nối máy chủ')}</summary>
        <TokenField lang={lang}/>
      </details>
      {missing && <button className={`${action} m-2 text-primary`} onClick={disconnect}>{t('Disconnect and start a new upload', 'Ngắt kết nối để tải lại từ đầu')}</button>}
      {!doc ? <div className="space-y-3 py-3">
        <div className="mt-2 inline-flex rounded-xl bg-accent p-3 text-primary"><LockKeyhole size={21} /></div>
        <h2 className="text-base font-semibold">{t('Server tools & AI', 'Công cụ máy chủ và AI')}</h2>
        <p className="text-muted-foreground">{t('Upload a copy for advanced tools and chat. The original stays on your device.', 'Tải bản sao lên để dùng công cụ và hỏi đáp. Bản gốc vẫn trên thiết bị.')}</p>
        <div className="rounded-lg border border-border p-3"><strong>{name}</strong><p className="mt-1 text-xs text-muted-foreground">{t('32 MiB max · 30-day retention', 'Tối đa 32 MiB · Lưu 30 ngày')}</p></div>
        <button onClick={sync} className={`${primary} w-full`}><CloudUpload size={16} />{t('Upload PDF to server', 'Tải PDF lên máy chủ')}</button>
        <p className="text-xs text-muted-foreground">{t('Sync further edits manually. Delete the server copy at any time.', 'Đồng bộ thủ công. Có thể xóa bản trên máy chủ bất cứ lúc nào.')}</p>
      </div> : <>
        <div className="flex border-b border-border px-2">{tabs.map(([id, Icon, label]) => <button key={id} aria-pressed={tab === id} onClick={() => id === 'history' ? history() : setTab(id)} className={`flex flex-1 items-center justify-center gap-1.5 border-b-2 py-3 text-xs font-medium ${tab === id ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}><Icon size={14} />{label}</button>)}</div>
        <div className="p-4">
          {tab === 'history' ? <>
            <button onClick={history} className={action}><RefreshCw size={14} />{t('Refresh history', 'Làm mới lịch sử')}</button>
            {!stale && versions.length > 1 && <label className="block py-2">{t('Pages to compare', 'Trang cần so sánh')}
              <input className="block w-full rounded border bg-background p-1" maxLength={100} disabled={!!busy} aria-invalid={!pages.length}
                value={comparePage} onChange={e => { setComparePage(e.target.value); setComparisons([]) }} />
              <span className={pages.length ? 'text-muted-foreground' : 'text-destructive'}>{t(`Example 1-3, 5 · Up to ${maxComparisonPages} pages (1–1500)`, `Ví dụ 1-3, 5 · Tối đa ${maxComparisonPages} trang (1–1500)`)}</span>
            </label>}
            {!stale && comparison?.to === doc.version && <div role="status" className="rounded border p-2">
              <strong>v{comparison.from} → v{comparison.to} · {t('Page', 'Trang')} {comparison.page}</strong>
              {comparisons.length > 1 && <select className="block w-full rounded border bg-background p-1" aria-label={t('Preview page', 'Xem trước trang')}
                value={previewIndex} onChange={e => setPreviewIndex(Number(e.target.value))}>
                {comparisons.map((c, i) => <option key={c.page} value={i}>{t('Page', 'Trang')} {c.page} · {comparisonStatus(c.status, t)}</option>)}
              </select>}
              <p>{comparison.status === 'added' ? t('Page added', 'Trang được thêm') : comparison.status === 'removed' ? t('Page removed', 'Trang đã xóa') : comparison.status === 'unchanged' ? t('No detected changes', 'Không phát hiện thay đổi') : t('Changes in red', 'Thay đổi màu đỏ')} {comparison.changed_pixels ?? ''}</p>
              {comparison.diff && <div className="aspect-[3/4] bg-contain bg-center bg-no-repeat" role="img" aria-label={t('Page comparison', 'So sánh trang')} style={{backgroundImage:`url(data:image/png;base64,${comparison.diff.data_base64})`}} />}
              <button className={action} onClick={() => saveFile(new Blob([comparisonReport(comparisons, name, lang)], { type: 'text/html;charset=utf-8' }),
                `comparison-v${comparison.from}-v${comparison.to}-p${comparisons.map(c => c.page).join('_')}.html`)}>
                <Download size={14} />{t('Printable report (HTML)', 'Báo cáo để in (HTML)')}
              </button>
              <Result data={comparison} t={t} />
            </div>}
            {versions.map(v => <div key={v.version} className="flex items-center justify-between gap-2 border-b border-border py-3">
              <div><strong>v{v.version}</strong> · {toolTitle(v.operation, t)}<div title={v.sha256} className="font-mono text-xs text-muted-foreground">{v.sha256.slice(0, 12)}</div></div>
              <div className="flex shrink-0">{!stale && v.version < doc.version && <button className={action} disabled={!pages.length || !!busy} onClick={() => compare(v.version)}>{t('Compare', 'So sánh')}</button>}<button onClick={() => getVersion(v.version, false)} className={action} aria-label={`${t('Download', 'Tải về')} v${v.version}`}><Download size={15} /></button>
              <button className={`${action} text-primary`} onClick={() => getVersion(v.version, true)}>{t('Restore', 'Khôi phục')}</button></div>
            </div>)}
          </> : stale ? <p className="text-muted-foreground">{changed}</p> : !catalog && <button className={action} onClick={() => void run(loading, signal => loadCatalog(doc, signal))}><RefreshCw size={15} />{t('Retry loading tools', 'Tải lại công cụ')}</button>}
          {catalog && !stale && <div hidden={tab !== 'tools'} key={doc.version}>
            <IndexJob key={`${doc.id}-${doc.version}`} url={`${endpoint(doc)}/index`} version={doc.version}
              pageCount={doc.page_count} t={t} run={run} errorText={errorText} />
            <ToolForm renderPage={renderPage} t={t} tools={catalog.tools} pageCount={doc.page_count} reset={() => setResult(undefined)} submit={(tool, params) => {
              const command = { operation: tool.name, params }
              setResult(undefined)
              if (tool.mutating) review([command], toolTitle(tool.name, t))
              else void run(t('Running tool…', 'Đang xử lý…'), async signal => {
                checkRevision()
                const { data } = await apiClient.post(`${endpoint(doc)}/run`, { expected_version: doc.version, ...command }, { signal })
                checkRevision()
                setResult(data)
              })
            }} />
            {result !== undefined && <Result data={result} t={t} />}
          </div>}
          {catalog && <div hidden={tab !== 'ai' || stale}>
            {catalog.ai ? <Chat key={`${doc.id}-${doc.version}`} t={t} pageCount={doc.page_count} version={doc.version} goTo={goTo} review={review}
              renderPage={renderPage}
              ask={(question, pages, includeSelection, region, receive) => run(t('Reading PDF…', 'Đang đọc PDF…'), async signal => {
                const text = includeSelection ? await selection() : ''
                if (text.length > 3000) throw new Error(t('Select at most 3,000 characters.', 'Chọn tối đa 3.000 ký tự.'))
                if (includeSelection && !text.trim()) throw new Error(t('Select text in the PDF first.', 'Hãy chọn văn bản trong PDF trước.'))
                checkRevision()
                const { data } = await apiClient.post<Answer>(`${endpoint(doc)}/ask`, { expected_version: doc.version, question, pages, region, selection: text, lang }, { signal })
                checkRevision()
                receive(data)
              })} /> : <p>{t('AI is disabled. Ask your administrator to enable PDF chat.', 'AI chưa được bật. Liên hệ quản trị viên để bật trò chuyện với PDF.')}</p>}
          </div>}
        </div>
      </>}
    </fieldset>
  </section>
}
