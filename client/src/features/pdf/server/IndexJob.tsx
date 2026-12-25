import { useEffect, useRef, useState } from 'react'
import { Download, Trash2 } from 'lucide-react'
import { apiClient } from '@/lib/api-client'
import { action, input, primary } from './ToolForm'
import { pageList, saveFile, type Translate } from './schema'

type Job = {
  id: string; version: number; pages: number[]; completed: number; ocr: boolean
  status: 'queued' | 'running' | 'ready' | 'failed' | 'cancelled'
}

export function IndexJob({ url, version, pageCount, t, run, errorText }: {
  url: string; version: number; pageCount: number; t: Translate
  run: (label: string, request: (signal: AbortSignal) => Promise<void>) => Promise<boolean | undefined>
  errorText: (error: unknown, t: Translate) => string
}) {
  const panel = useRef<HTMLDetailsElement>(null)
  const [visible, setVisible] = useState(false)
  const [job, setJob] = useState<Job | null>()
  const [failure, setFailure] = useState<unknown>()
  const [pending, setPending] = useState(false)
  const [scope, setScope] = useState(pageCount === 1 ? '1' : `1-${Math.min(pageCount, 64)}`)
  const [invalid, setInvalid] = useState(false)
  const active = job?.version === version && (job.status === 'queued' || job.status === 'running')

  // Both the workspace and the tool tabs keep their hidden panels mounted.
  useEffect(() => {
    const element = panel.current!
    let inView = false
    function update() {
      const shown = inView && element.open && !document.hidden
      setVisible(shown)
      if (!shown) { setJob(undefined); setFailure(undefined) }
    }
    const observer = new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; update() })
    observer.observe(element)
    element.addEventListener('toggle', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      observer.disconnect()
      element.removeEventListener('toggle', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])

  useEffect(() => {
    if (!visible || pending || failure || (job !== undefined && !active)) return
    const controller = new AbortController()
    const { signal } = controller
    const timer = window.setTimeout(async () => {
      try {
        const { data } = await apiClient.get<Job | null>(url, { signal })
        if (!signal.aborted) setJob(data)
      } catch (error) {
        if (!signal.aborted) setFailure(error)
      }
    }, active ? 4000 : 0)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [url, visible, pending, failure, job, active])

  async function change(pages?: number[]) {
    setPending(true)
    const ok = await run(pages ? t('Starting index…', 'Đang bắt đầu lập chỉ mục…') : t('Deleting index…', 'Đang xóa chỉ mục…'), async signal => {
      const { data } = pages
        ? await apiClient.post<Job>(url, { expected_version: version, pages }, { signal })
        : await apiClient.delete<null>(url, { params: { job_id: job!.id, expected_version: version }, signal })
      signal.throwIfAborted()
      setJob(data)
    })
    if (!ok) setJob(undefined)
    setPending(false)
  }

  const statuses = {
    queued: t('Queued', 'Đang chờ'), running: t('Indexing', 'Đang lập chỉ mục'),
    ready: t('Ready', 'Sẵn sàng'), failed: t('Indexing failed', 'Lập chỉ mục thất bại'), cancelled: t('Cancelled', 'Đã hủy'),
  }
  return <details ref={panel} className="mb-4 rounded-lg border border-border p-3">
    <summary className="cursor-pointer font-medium">{t('Document index', 'Chỉ mục tài liệu')}</summary>
    <p className="my-3 text-xs text-muted-foreground">{t(
      'The server stores text blocks and their coordinates until deleted. Changing the PDF version makes this index unavailable. When enabled, OCR also handles scans with short headers or footers.',
      'Máy chủ lưu các khối văn bản và tọa độ cho đến khi bạn xóa. Khi phiên bản PDF thay đổi, bạn không thể dùng lại chỉ mục này. Khi bật OCR, hệ thống có thể đọc cả bản quét có đầu hoặc chân trang ngắn.',
    )}</p>
    {failure ? <div role="alert">{errorText(failure, t)}
      <button className={action} onClick={() => { setJob(undefined); setFailure(undefined) }}>{t('Retry', 'Thử lại')}</button>
    </div> : job === undefined ? <p role="status">{t('Loading index…', 'Đang tải chỉ mục…')}</p> : job === null ?
      <form className="space-y-2" onSubmit={event => {
        event.preventDefault()
        let pages: number[]
        try { pages = pageList(scope, pageCount, '') } catch { return setInvalid(true) }
        if (!pages.length || pages.length > 64) return setInvalid(true)
        void change(pages)
      }}>
        <label className="block">{t('Pages to index (up to 64)', 'Trang cần lập chỉ mục (tối đa 64)')}
          <input className={input} required maxLength={400} placeholder="1, 3-5" value={scope} onChange={e => { setScope(e.target.value); setInvalid(false) }} />
        </label>
        {invalid && <p role="alert">{t(`Select 1–64 pages within 1–${pageCount}.`, `Chọn từ 1 đến 64 trang trong phạm vi 1–${pageCount}.`)}</p>}
        <button className={primary}>{t('Create index', 'Lập chỉ mục')}</button>
      </form> : job.version !== version ? <p role="alert">{t('Server version changed. Refresh history.', 'Phiên bản đã đổi. Hãy làm mới lịch sử.')}</p> :
      <div className="space-y-2">
        <p role="status">{statuses[job.status]} · {job.completed}/{job.pages.length} {t('pages', 'trang')}</p>
        {active && <progress className="w-full" aria-label={t('Index progress', 'Tiến độ lập chỉ mục')} value={job.completed} max={job.pages.length} />}
        <p className="break-words text-xs text-muted-foreground">{t('Pages', 'Trang')} {job.pages.join(', ')} · {job.ocr ? t('OCR on', 'Bật OCR') : t('OCR off', 'Tắt OCR')}</p>
        {job.status === 'ready' && <button className={action} onClick={() => void run(t('Downloading text…', 'Đang tải văn bản…'), async signal => {
          const { data } = await apiClient.get<{ text: string }>(`${url}/text`, { params: { job_id: job.id, expected_version: version }, signal })
          signal.throwIfAborted()
          saveFile(new Blob([data.text], { type: 'text/plain;charset=utf-8' }), `index-v${version}.txt`)
        })}><Download size={14} />{t('Download text', 'Tải văn bản')}</button>}
        <button className={action} onClick={() => void change()}><Trash2 size={14} />
          {active ? t('Cancel and delete index', 'Hủy và xóa chỉ mục') : t('Delete index', 'Xóa chỉ mục')}
        </button>
      </div>}
  </details>
}
