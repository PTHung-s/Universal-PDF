import { RegionPicker } from './RegionPicker'
import { previewBox, toPdfBox, type PreviewPage, type Rect } from './region'
import { useState } from 'react'
import { Eye, Send, Sparkles } from 'lucide-react'
import { action, input, primary } from './ToolForm'
import { pageList, title, toolTitle, type Command, type Translate } from './schema'

function Parameters({ value, t }: {value:unknown; t:Translate}) {
  if (Array.isArray(value)) return <ol className="list-decimal pl-4">{value.map((v,i) =>
    <li key={i}><Parameters value={v} t={t}/></li>)}</ol>
  if (value && typeof value === 'object') return <dl>{Object.entries(value).map(([key,item]) =>
    <div key={key} className="my-1"><dt className="font-medium">{title(key)}</dt>
      <dd className="whitespace-pre-wrap break-words"><Parameters value={item} t={t}/></dd>
    </div>)}</dl>
  if (typeof value === 'boolean') return value ? t('Yes','Có') : t('No','Không')
  return String(value ?? '—')
}

type Proposal = Command & { label: string }
export type Answer = { version: number; evidence: {page:number; element_id:string; bbox:Rect}[]; answer: string; citations: number[]; sources?: Record<number, 'native' | 'ocr' | 'hybrid'>; proposals: Proposal[] }
type Exchange = Answer & { question: string; version: number }

export function Chat({ t, version, pageCount, goTo, ask, review, renderPage }: {
  t: Translate; version: number; pageCount: number; goTo: (page: number) => void
  renderPage: (page: number, receive: (result: PreviewPage) => void) => Promise<boolean | undefined>
  ask: (question: string, pages: number[], selection: boolean, region: Rect | undefined, receive: (answer: Answer) => void) => Promise<boolean | undefined>
  review: (commands: Command[], label: string, dismissed?: () => void) => void
}) {
  const [messages, setMessages] = useState<Exchange[]>([])
  const [citation, setCitation] = useState<{answer: Answer; page:number; image:PreviewPage}>()
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState('1')
  const [selected, setSelected] = useState(false)
  const [regional, setRegional] = useState(false)
  const [image, setImage] = useState<PreviewPage>()
  const [rect, setRect] = useState<Rect>([.1,.1,.9,.9])
  const [error, setError] = useState('')
  function dismiss(at: number, items: Proposal[]) {
    setMessages(rows => rows.map((row, index) => index !== at ? row : {
      ...row, proposals: row.proposals.filter(p => !items.includes(p)),
    }))
  }
  return <div className="space-y-4">
    <form className="space-y-3" onSubmit={async event => {
      event.preventDefault()
      const question = query.trim()
      if (!question) return
      const invalid = t(`Choose up to 12 pages from 1 to ${pageCount}.`, `Chọn tối đa 12 trang từ 1 đến ${pageCount}.`)
      setError('')
      let pages: number[]
      try { pages = pageList(scope, pageCount, invalid) } catch { return setError(invalid) }
      if (!pages.length || pages.length > 12) return setError(invalid)
      if (regional && (!image || pages.length !== 1 || rect[0]>=rect[2] || rect[1]>=rect[3])) return setError(t('Select a region first.', 'Hãy khoanh vùng trước.'))
      const region = regional && image ? toPdfBox(image, rect) : undefined
      if (await ask(question, pages, selected && !regional, region, answer => {
        if (answer.version !== version) return setError(t('Version changed. Ask again.', 'Phiên bản đã đổi. Hãy hỏi lại.'))
        setCitation(undefined)
        setMessages(rows => [{ ...answer, question }, ...rows])
      })) setQuery('')
    }}>
      <label className="block font-medium">{t('Pages for AI', 'Trang gửi cho AI')} <span className="text-xs font-normal text-muted-foreground">· {t('up to 12', 'tối đa 12')}</span>
        <input className={input} value={scope} required placeholder="1, 3-5" maxLength={100} onChange={e => { setScope(e.target.value); setImage(undefined) }} />
      </label>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={regional} onChange={e => setRegional(e.target.checked)} />{t('Ask about one region', 'Hỏi về một vùng trên trang')}</label>
      {regional && (image ? <RegionPicker page={image} rect={rect} change={setRect} t={t} /> : <button type="button" className={action} onClick={() => {
        const page = Number(scope.trim())
        if (!/^\d+$/.test(scope.trim()) || page < 1 || page > pageCount) return setError(t('Enter one page number.', 'Nhập một số trang duy nhất.'))
        setError('')
        void renderPage(page, setImage)
      }}>{t('Load page to select region', 'Tải trang để khoanh vùng')}</button>)}
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" disabled={regional} checked={selected && !regional} onChange={e => setSelected(e.target.checked)} />{t('Include selected text', 'Kèm văn bản đã chọn')}</label>
      <textarea onKeyDown={event=>{
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
          event.preventDefault()
          event.currentTarget.form?.requestSubmit()
        }
      }} aria-keyshortcuts="Control+Enter Meta+Enter" aria-label={t('Question', 'Câu hỏi')} rows={3} className={input} maxLength={2000} required value={query} onChange={e => setQuery(e.target.value)} placeholder={t('Summarize, explain or suggest edits…', 'Tóm tắt, giải thích hoặc đề xuất chỉnh sửa…')} />
      <p className="text-xs text-muted-foreground">{t('Your question and chosen content go to the configured AI provider. Review answers and edits before using them.', 'Câu hỏi và nội dung bạn chọn sẽ được gửi đến nhà cung cấp AI. Hãy kiểm tra câu trả lời và các chỉnh sửa.')}</p>
      {error && <p className="text-destructive" role="alert">{error}</p>}
      <button disabled={!query.trim()} type="submit" className={`${primary} w-full`}><Send size={14} />{t('Ask about PDF', 'Hỏi về PDF')}</button>
    </form>
    <div aria-live="polite" className="divide-y divide-border">
      {messages.map((row, index) => <article key={messages.length - index} className="space-y-3 py-4">
        <div className="rounded-lg bg-muted px-3 py-2"><small>v{row.version}</small> · {row.question}</div>
        <p className="whitespace-pre-wrap"><Sparkles size={15} className="mr-2 inline text-primary" />{row.answer}</p>
        {row.version === version ? <>
          <div className="flex flex-wrap gap-1">{row.citations.map(page => <button className={`${action} bg-accent text-primary`} key={page} onClick={() => {
            goTo(page)
            setCitation(undefined)
            if (citation?.answer === row && citation.page === page) return
            if (row.evidence?.some(item => item.page === page)) {
              void renderPage(page, image => setCitation({answer:row, page, image}))
            }
          }}>{t('Page', 'Trang')} {page}{row.sources?.[page] === 'hybrid' ? t(' · Text + OCR', ' · Chữ + OCR') : row.sources?.[page] === 'ocr' && ' · OCR'}</button>)}</div>
          {citation?.answer === row && <figure className="relative overflow-hidden rounded border">
            <img className="block w-full" alt={`${t('Cited page','Trang trích dẫn')} ${citation.page}`} src={`data:image/png;base64,${citation.image.data_base64}`} />
            {row.evidence.filter(item => item.page === citation.page).map(item => {
              const box = previewBox(citation.image, item.bbox)
              if (!box) return null
              const [x,y,u,v] = box
              return <span key={item.element_id} aria-hidden="true" className="pointer-events-none absolute bg-yellow-300/40 outline outline-1 outline-amber-600" style={{left:`${100*x}%`,top:`${100*y}%`,width:`${100*(u-x)}%`,height:`${100*(v-y)}%`}} />
            })}
          </figure>}
          {row.proposals.map((proposal, i) => {
            const reject = () => dismiss(index, [proposal])
            return <div key={i} className="rounded-lg border border-border p-3">
              <p className="font-medium">{proposal.label}</p>
              <details className="my-2 text-xs text-muted-foreground">
                <summary className="cursor-pointer">{toolTitle(proposal.operation,t)}</summary>
                <Parameters value={proposal.params} t={t}/>
              </details>
              <button className={`${action} text-primary`} onClick={() => review([proposal], proposal.label, reject)}><Eye size={14} />{t('Preview', 'Xem trước')}</button>
              <button className={action} onClick={reject}>{t('Reject', 'Từ chối')}</button>
            </div>
          })}
          {row.proposals.length > 1 && <div className="flex gap-1">
            <button className={primary} onClick={() => review(row.proposals, t('AI edits', 'Chỉnh sửa AI'), () => dismiss(index, row.proposals))}>{t('Preview all', 'Xem tất cả')} ({row.proposals.length})</button>
            <button className={action} onClick={() => dismiss(index, row.proposals)}>{t('Reject all', 'Từ chối tất cả')}</button>
          </div>}
        </> : <small className="text-muted-foreground">{t('Earlier version. Ask again for updated references and edits.', 'Phiên bản cũ. Hỏi lại để cập nhật trích dẫn và chỉnh sửa.')}</small>}
      </article>)}
    </div>
    {messages.length > 0 && <button className={action} onClick={() => {setMessages([]); setCitation(undefined)}}>{t('Clear conversation', 'Xóa hội thoại')}</button>}
  </div>
}
