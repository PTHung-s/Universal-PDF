'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { isAxiosError } from 'axios'
import { TokenField } from './TokenField'
import { apiClient, MissingToken } from '@/lib/api-client'
import { input, primary } from './ToolForm'

type Props = { lang: 'vi' | 'en'; open: (file: File) => void }

export function Prepare({ lang, open }: Props) {
  const t = (en: string, vi: string) => lang === 'vi' ? vi : en
  const [decrypt, setDecrypt] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const source = useRef<HTMLInputElement>(null)
  const password = useRef<HTMLInputElement>(null)
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const file = source.current?.files?.[0]
    if (!file || active.current) return
    setError('')
    if (!file.size || file.size > 32 * 1024 * 1024) {
      setError(t('Choose a nonempty PDF up to 32 MiB.', 'Chọn PDF không rỗng, tối đa 32 MiB.'))
      return
    }
    let body: Blob = new Blob([file], { type: 'application/pdf' })
    if (decrypt) {
      const secret = new TextEncoder().encode(password.current?.value)
      if (password.current) password.current.value = ''
      if (!secret.length || secret.length > 127 || secret.includes(0)) {
        setError(t('Enter an owner password up to 127 UTF-8 bytes.', 'Nhập mật khẩu chủ sở hữu tối đa 127 byte UTF-8.'))
        return
      }
      body = new Blob([new Uint8Array([secret.length]), secret, file], { type: 'application/octet-stream' })
      secret.fill(0)
    }
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    try {
      const operation = decrypt ? 'decrypt' : 'repair'
      const response = await apiClient.post<Blob>(`/api/pdf/documents/prepare/${operation}`, body, {
        signal: controller.signal, responseType: 'blob', headers: { 'Content-Type': body.type }, timeout: 65000,
      })
      if (await response.data.slice(0, 5).text() !== '%PDF-') throw new Error('invalid_pdf')
      if (!controller.signal.aborted) {
        const suffix = decrypt ? 'unlocked' : 'repaired'
        open(new File([response.data], `${file.name.replace(/\.pdf$/i, '')}-${suffix}.pdf`, { type: 'application/pdf' }))
      }
    } catch (err) {
      if (controller.signal.aborted) return
      const status = isAxiosError(err) ? err.response?.status : undefined
      setError(err instanceof MissingToken || status === 401 ? t('Enter a valid access token.', 'Hãy nhập mã truy cập hợp lệ.')
        : status === 422 ? (decrypt ? t('Check the encrypted PDF and owner password.', 'Kiểm tra PDF đã mã hóa và mật khẩu chủ sở hữu.')
          : t('Could not repair this PDF. Check that it is unsigned and unencrypted.', 'Không thể sửa PDF. Hãy kiểm tra tệp chưa ký và chưa mã hóa.'))
          : t('Preparation failed. Try again later.', 'Không thể xử lý. Vui lòng thử lại sau.'))
    } finally {
      active.current = null
      setBusy(false)
    }
  }

  return <details className="mx-auto w-full max-w-md text-left text-sm" onToggle={event => {
    if (!event.currentTarget.open) {
      active.current?.abort()
      if (password.current) password.current.value = ''
      setError('')
    }
  }}>
    <summary className="cursor-pointer text-center font-medium text-primary">{t('Repair or unlock a PDF', 'Sửa hoặc mở khóa PDF')}</summary>
    <form onSubmit={submit} autoComplete="off" className="mt-3 rounded-xl border bg-card p-4">
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        <TokenField lang={lang} />
        <p className="text-xs text-muted-foreground">{t('Send the file and any owner password to the server for one-time processing. No server copy is saved. Signed files are unsupported.', 'Gửi tệp và mật khẩu chủ sở hữu (nếu có) đến máy chủ xử lý một lần. Máy chủ không lưu bản sao. Không hỗ trợ tệp đã ký.')}</p>
        <label className="block">{t('Action', 'Thao tác')}
          <select className={input} value={decrypt ? 'decrypt' : 'repair'} onChange={e => { setDecrypt(e.target.value === 'decrypt'); setError('') }}>
            <option value="repair">{t('Repair PDF', 'Sửa PDF')}</option>
            <option value="decrypt">{t('Unlock with owner password', 'Mở khóa bằng mật khẩu chủ sở hữu')}</option>
          </select>
        </label>
        <label className="block">PDF · 32 MiB<input className={input} type="file" accept="application/pdf,.pdf" required ref={source} /></label>
        {decrypt && <label className="block">{t('Owner password', 'Mật khẩu chủ sở hữu')}
          <input className={input} type="password" autoComplete="off" ref={password} required />
        </label>}
        <button className={primary} type="submit">{busy ? t('Processing…', 'Đang xử lý…') : t('Send and open a copy', 'Gửi và mở bản sao')}</button>
      </fieldset>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
    </form>
  </details>
}
