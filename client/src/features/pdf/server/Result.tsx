import { Download } from 'lucide-react'
import { action } from './ToolForm'
import { saveFile, type Params, type Translate } from './schema'

const formats: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/rtf': 'rtf', 'application/epub+zip': 'epub', 'text/html': 'html',
  'application/xml': 'xml', 'application/vnd.adobe.xfdf': 'xfdf',
  'text/csv': 'csv', 'application/zip': 'zip',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
}

function attachments(data: unknown) {
  const files: { payload: string; mime: string }[] = []
  function visit(item: unknown) {
    if (!item || typeof item !== 'object') return
    const entry = item as Params
    const { data_base64 = entry.base64, mime_type = entry.mime } = entry
    const mime = String(mime_type).split(';')[0]
    if (typeof data_base64 === 'string' && Object.hasOwn(formats, mime)) files.push({ payload: data_base64, mime })
    else Object.values(item).forEach(visit)
  }
  visit(data)
  return files
}

export function Result({ data, t }: { data: unknown; t: Translate }) {
  const info = (data ?? {}) as Params
  const text = typeof info.text === 'string' ? info.text : typeof info.markdown === 'string' ? info.markdown : ''
  const files = attachments(data)
  const json = JSON.stringify(data, (key, value) => key === 'base64' || key.endsWith('_base64') ? '…' : value, 2)
  const limit = 12000
  return <div className="mt-4 space-y-2 border-t border-border pt-3">
    <strong role="status">{t('Result', 'Kết quả')}</strong>
    <div className="flex flex-wrap gap-1 text-primary">
      {files.map(({ payload, mime }, index) => <button key={index} className={action} onClick={() => {
        const bytes = Uint8Array.from(atob(payload), c => c.charCodeAt(0))
        saveFile(new Blob([bytes], { type: mime }), `result-${index + 1}.${formats[mime]}`)
      }}><Download size={14} />{formats[mime].toUpperCase()} {files.length > 1 && index + 1}</button>)}
      {text && <button className={action} onClick={() => saveFile(new Blob([text], { type: 'text/plain' }), info.markdown ? 'result.md' : 'result.txt')}><Download size={14} />{info.markdown ? 'MD' : 'TXT'}</button>}
      <button className={action} onClick={() => saveFile(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), 'result.json')}><Download size={14} />JSON</button>
    </div>
    {text && <p className="max-h-80 overflow-auto whitespace-pre-wrap">{text.slice(0, limit)}</p>}
    <details open={!text}><summary className="cursor-pointer text-xs font-medium">JSON</summary>
      <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-muted p-2 text-xs whitespace-pre-wrap">{json.slice(0, limit)}</pre>
    </details>
    {json.length > limit && <small>{t('Preview shortened. Download for the complete result.', 'Bản xem trước đã rút gọn. Tải về để xem đầy đủ.')}</small>}
  </div>
}
