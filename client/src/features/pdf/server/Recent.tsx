'use client'

import { useEffect, useRef, useState } from 'react'
import { isAxiosError } from 'axios'
import { TokenField } from './TokenField'
import { apiClient, MissingToken } from '@/lib/api-client'
import { pdfFile } from '../history'
import { action } from './ToolForm'
import type { Resume } from './index'

type Head = Omit<Resume['document'], 'page_count'> & { size:number; created_at:string; expires_at:string }
const base = '/api/pdf/documents'

export function Recent({lang, open}: {lang:'vi'|'en'; open:(file:File, resume:Resume)=>void}) {
  const t = (vi:string, en:string) => lang === 'vi' ? vi : en
  const [heads,setHeads] = useState<Head[]>()
  const [message,setMessage] = useState('')
  const [busy,setBusy] = useState(false)
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])

  async function load(head?:Head) {
    if (active.current) return
    const controller = new AbortController()
    const {signal} = controller
    active.current = controller
    setBusy(true)
    setMessage('')
    try {
      if (!head) {
        const {data} = await apiClient.get<Head[]>(base, {signal})
        if (!Array.isArray(data)) throw Error()
        setHeads(data)
        return
      }
      const path = `${base}/${encodeURIComponent(head.id)}`
      const {data:catalog} = await apiClient.get<Resume['catalog']>(`${path}/tools`, {signal})
      if (catalog.version !== head.version) {
        setMessage(t('Phiên bản đã đổi. Hãy làm mới danh sách.', 'Version changed. Refresh the list.'))
        return
      }
      const {data} = await apiClient.get<ArrayBuffer>(`${path}/file`, {
        signal, params:{version:head.version}, responseType:'arraybuffer',
      })
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
      if (Array.from(digest, b => b.toString(16).padStart(2,'0')).join('') !== head.sha256) throw Error()
      signal.throwIfAborted()
      open(pdfFile(new Uint8Array(data), `PDF-${head.id.slice(0,8)}.pdf`), {
        document:{...head,page_count:catalog.page_count}, catalog,
      })
    } catch (err) {
      if (!signal.aborted) setMessage(err instanceof MissingToken || isAxiosError(err) && err.response?.status === 401
        ? t('Hãy nhập mã truy cập hợp lệ.', 'Enter a valid access token.')
        : t('Không thể mở bản lưu. Kiểm tra dịch vụ PDF và làm mới danh sách.', 'Cannot load server copies. Check the service and refresh.'))
    } finally {
      active.current = null
      setBusy(false)
    }
  }
  return <section className="space-y-3 p-3">
    <TokenField lang={lang} />
    <h2 className="font-semibold">{t('PDF đã đồng bộ','Synced PDFs')}</h2>
    <p className="text-sm text-muted-foreground">{t('Tên tệp gốc được giữ trên thiết bị. Chọn theo mã tài liệu và thời điểm lưu.', 'Filenames stay on your device. Choose by document ID and save time.')}</p>
    <button className={action} disabled={busy} onClick={()=>void load()}>{busy ? t('Đang tải…','Loading…') : heads ? t('Làm mới','Refresh') : t('Xem danh sách trên máy chủ','List server copies')}</button>
    {message && <p role="alert">{message}</p>}
    {heads?.length === 0 && <p>{t('Chưa có bản lưu.','No synced copies yet.')}</p>}
    <div className="max-h-[44vh] overflow-y-auto">{heads?.map(head => <button key={head.id} disabled={busy} onClick={()=>void load(head)} className="block w-full rounded-lg p-3 text-left hover:bg-muted">
      <strong>PDF-{head.id.slice(0,8)} · v{head.version}</strong> · {(head.size / 1048576).toFixed(2)} MiB
      <small className="block">{new Date(head.created_at).toLocaleString(lang)} · {t('Hết hạn','Expires')} {new Date(head.expires_at).toLocaleDateString(lang)}</small>
    </button>)}</div>
  </section>
}
