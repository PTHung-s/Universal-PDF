'use client'

import { useEffect, useRef, useState } from 'react'
import type { PageSource } from '../viewer'
import { MergeFiles, PagePicker, Thumbnail } from './PagePicker'
import { Placement } from './Placement'
import { tools, type Tool, type Job, type Result, type Info } from './model'

export type LocalToolsProps = {
  pages: PageSource
  extras: File[]
  initialTool?: Tool
  onToolChange?: (tool: Tool) => void
  lang: 'vi' | 'en'
  snapshot: () => Promise<Uint8Array>
  apply: (bytes: Uint8Array, label: string) => void
  name: string
}

export function LocalTools(props: LocalToolsProps) {
  const { lang, initialTool = 'merge' } = props
  const t = (en: string, vi: string) => (lang === 'vi' ? vi : en)
  const [op, setOp] = useState<Tool>(initialTool)
  const [visited, setVisited] = useState<Tool[]>([initialTool])
  const [busy, setBusy] = useState(false)
  return <section className="ps-local w-full min-w-0 space-y-3 break-words" aria-busy={busy}>
      <label className="block font-medium">
        {t('Tool', 'Công cụ')}
        <select
          className="mt-1 block w-full rounded-md border px-2 text-sm"
          disabled={busy}
          value={op}
          onChange={(e) => {
            const next = e.target.value as Tool
            setVisited(previous => previous.includes(next) ? previous : [...previous, next])
            setOp(next)
            props.onToolChange?.(next)
          }}
        >
          {[
            {label:t('Pages','Trang'), keys:['merge','split','extract','order','duplicate','delete','removeBlank','blank','replace','rotate','resize','crop']},
            {label:t('Add content','Thêm nội dung'), keys:['text','image','watermark','numbers','header','footer','shape','link','autoLink']},
            {label:t('Print','In ấn'), keys:['nup','poster','booklet']},
            {label:t('Document & forms','Tài liệu và biểu mẫu'), keys:['fill','flatten','metadata','pageLabels','initialView','autoName']},
          ].map(group => <optgroup key={group.label} label={group.label}>
            {group.keys.map(key => <option key={key} value={key}>{tools[key as Tool][lang === "vi" ? 1 : 0]}</option>)}
          </optgroup>)}
        </select>
      </label>
    {visited.map(tool => <Panel {...props} key={tool} initialTool={tool} active={tool===op} busy={busy} setBusy={setBusy}/>)}
  </section>
}

type PanelProps = LocalToolsProps & {
  initialTool: Tool
  active: boolean
  busy: boolean
  setBusy: (value: boolean) => void
}

function Panel({ pages, extras, lang, snapshot, apply, name, initialTool, active, busy, setBusy }: PanelProps) {
  const t = (en: string, vi: string) => (lang === 'vi' ? vi : en)
  const op = initialTool
  const [files, setFiles] = useState<File[]>(op === 'merge' ? extras : [])
  const [selection, setSelection] = useState('')
  const [mark, setMark] = useState({text:'', size:36, color:'#202334', opacity:22})
  const first = Number(selection.match(/^\s*([0-9]+)/)?.[1])
  const previewPage = first >= 1 && first <= pages.count ? first : Math.min(pages.count,Math.max(1,pages.current()))
  const [info, setInfo] = useState<Info>()
  const [order, setOrder] = useState<number[]>(() =>
    op === 'order' ? Array.from({length:pages.count},(_,i)=>i+1) : [])
  const [moving, setMoving] = useState<number>()
  const [range, setRange] = useState(() => order.join(','))
  const [byBookmarks, setByBookmarks] = useState(false)
  const [openPage, setOpenPage] = useState('')
  const [fieldIndex, setFieldIndex] = useState(0)
  const [message, setMessage] = useState('')
  const worker = useRef<Worker | null>(null)
  useEffect(
    () => () => {
      worker.current?.terminate()
      worker.current = null
    },
    [],
  )
  const label = tools[op][lang === 'vi' ? 1 : 0]
  const needsInfo = ['metadata', 'fill', 'removeBlank'].includes(op)
  useEffect(() => {
    if (needsInfo) void run('inspect')
  }, [needsInfo])
  const field = info?.fields[fieldIndex]
  const errors: Record<string, string> = {
    overlap: t(
      'Overlap must be smaller than the printable width and height.',
      'Phần chồng mép phải nhỏ hơn chiều rộng và chiều cao vùng in.',
    ),
    blank: t('Select only blank pages to remove.', 'Chỉ chọn trang trắng cần xóa.'),
    range: t(
      'Check page numbers and ranges. Use every page once for reorder.',
      'Kiểm tra số trang và phạm vi. Khi sắp xếp, dùng mỗi trang một lần.',
    ),
    bookmarks: t(
      'No internal bookmarks point past the first page. Try page ranges.',
      'Không có dấu trang nội bộ nào trỏ đến trang sau trang đầu. Hãy thử tách theo khoảng trang.',
    ),
    empty: t('Keep at least one page.', 'Giữ lại ít nhất một trang.'),
    signature: t('Signature fields detected. Editing blocked.', 'Có trường chữ ký. Đã chặn chỉnh sửa.'),
    form: t(
      'Check form support and permissions. Flatten standard forms before copying pages.',
      'Kiểm tra biểu mẫu và quyền. Làm phẳng biểu mẫu chuẩn trước khi sao chép trang.',
    ),
    match: t('Replacement and selection counts must match.', 'Số trang thay thế phải bằng số trang đã chọn.'),
    bounds: t(
      'Content exceeds the page. Reduce size or change position.',
      'Nội dung vượt trang. Giảm kích thước hoặc đổi vị trí.',
    ),
    glyph: t('Unsupported characters in Noto Sans.', 'Noto Sans không hỗ trợ ký tự này.'),
    annotations: t(
      'Page contains annotations or links that cannot be repositioned safely.',
      'Trang có chú thích hoặc liên kết không thể di chuyển an toàn.',
    ),
    limit: t('Too large. Process smaller groups.', 'Quá lớn. Hãy xử lý từng nhóm nhỏ.'),
    url: t('Enter an HTTP or HTTPS URL.', 'Nhập URL HTTP hoặc HTTPS.'),
    view: t('Choose a layout, panel or opening page.', 'Chọn bố cục, bảng điều khiển hoặc trang khi mở.'),
    noText: t('No usable text found. Try OCR first for scans.', 'Không tìm thấy văn bản phù hợp. Hãy dùng OCR cho bản quét.'),
    noLinks: t('No new web links found.', 'Không tìm thấy liên kết web mới.'),
    wasm: t('Could not load PDFium.', 'Không tải được PDFium.'),
    worker: t('Cannot start local worker.', 'Không thể khởi động trình xử lý cục bộ.'),
    font: t('Could not load Noto Sans.', 'Không tải được Noto Sans.'),
  }
  function cancel() {
    worker.current?.terminate()
    worker.current = null
    setBusy(false)
  }
  async function run(action: Job['op'], data = new FormData()) {
    if (worker.current) return
    setBusy(true)
    setMessage('')
    const fail = (code: string) => {
      cancel()
      setMessage(
        Object.hasOwn(errors, code)
          ? errors[code]
          : t(
              'Check inputs and use a valid, unlocked PDF.',
              'Kiểm tra dữ liệu và dùng PDF hợp lệ, đã mở khóa.',
            ),
      )
    }
    let w: Worker
    try {
      w = new Worker(new URL('./local.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      fail('worker')
      return
    }
    worker.current = w
    w.onerror = () => {
      if (worker.current === w) fail('worker')
    }
    w.onmessage = ({ data: result }: MessageEvent<Result>) => {
      if (worker.current !== w) return
      if ('error' in result) return fail(result.error)
      cancel()
      if ('info' in result) {
        setInfo(result.info)
        setFieldIndex(0)
        return
      }
      try {
        if (result.download) {
          const link = document.createElement('a')
          link.href = URL.createObjectURL(
            new Blob([new Uint8Array(result.bytes)], { type: `application/${result.download}` }),
          )
          link.download = result.filename ?? `${name.replace(/\.pdf$/i, '')}-${op}.${result.download}`
          link.click()
          setTimeout(() => URL.revokeObjectURL(link.href), 60000)
          setMessage(result.filename ? t(`Downloading ${result.filename}`, `Đang tải ${result.filename}`) : t('Download started.', 'Đã bắt đầu tải xuống.'))
        } else {
          apply(result.bytes, label)
          setInfo(undefined)
          setMessage(result.links ? t(`Added ${result.links} web links.`, `Đã thêm ${result.links} liên kết web.`) : t('Applied.', 'Đã áp dụng.'))
        }
      } catch {
        fail('output')
      }
    }
    try {
      const bytes = new Uint8Array(await snapshot())
      if (worker.current !== w) return
      const args: Record<string, string> = {},
        files: File[] = []
      data.forEach((value, k) => {
        if (typeof value === 'string') args[k] = value
        else if (value.size) files.push(value)
      })
      w.postMessage({ op: action, bytes, args, files } satisfies Job, [bytes.buffer])
    } catch {
      if (worker.current === w) fail('input')
    }
  }
  const input =
    'mt-1 block w-full min-w-0 rounded-md border border-current/20 bg-background px-2 py-1.5 text-sm text-foreground'
  const button = 'rounded-md border border-current/20 px-2 py-1.5 hover:bg-current/5 disabled:opacity-50'
  const pair = 'grid grid-cols-2 gap-2'
  function num(k: string, title: string, value: number, min = 0, max = 14400) {
    return (
      <label>
        {title}
        <input
          className={input}
          type="number"
          name={k}
          step="any"
          min={min}
          max={max}
          required
          defaultValue={value}
        />
      </label>
    )
  }
  function move(from: number, to: number) {
    if (busy || !Number.isInteger(from) || from < 0 || from >= order.length || to < 0 || to >= order.length)
      return
    setMoving(undefined)
    const next = order.slice()
    next.splice(to, 0, ...next.splice(from, 1))
    setOrder(next)
    setRange(next.join(','))
    setMessage(
      t(
        `Page ${next[to]} moved to position ${to + 1} of ${next.length}.`,
        `Đã chuyển trang ${next[to]} đến vị trí ${to + 1} trên ${next.length}.`,
      ),
    )
  }
  const drawing = ['text', 'watermark', 'header', 'footer', 'numbers', 'link', 'image', 'shape'].includes(op)
  const paper = ['resize', 'blank', 'nup', 'booklet', 'poster'].includes(op)
  const landscape = op === 'booklet' || op === 'nup'
  return (
    <div className="space-y-3" hidden={!active}>
      {needsInfo && !info && !busy && (
        <button type="button" className={button} onClick={() => run('inspect')}>
          {t('Read document', 'Đọc tài liệu')}
        </button>
      )}
      {(!needsInfo || info) && (
        <form
          onInput={event => {
            if (op !== 'watermark') return
            const data = new FormData(event.currentTarget)
            setMark({text:String(data.get('text')), size:Number(data.get('size')), color:String(data.get('color')), opacity:Number(data.get('opacity'))})
          }}
          onSubmit={(e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            if (op === 'merge') files.forEach(file => data.append('files',file))
            if (op === 'removeBlank') data.set('range', data.getAll('range').join(','))
            void run(op, data)
          }}
        >
          <fieldset disabled={busy} className="grid min-w-0 gap-3">
            {op === 'removeBlank' && info && (
              <fieldset>
                <legend>
                  {t(
                    'Select empty pages to delete. Pages with content streams or annotations are excluded, even if they look blank.',
                    'Chọn trang trắng cần xóa. Bỏ qua trang có luồng nội dung hoặc chú thích, kể cả khi trông giống trang trắng.',
                  )}
                </legend>
                {info.blankPages.length ? (
                  <div className="grid grid-cols-3 gap-2 overflow-auto max-h-48 py-2">
                    {info.blankPages.map((n) => (
                      <label key={n}>
                        <input type="checkbox" name="range" value={n} /> {t('Page', 'Trang')} {n}
                      </label>
                    ))}
                  </div>
                ) : (
                  <p>{t('No empty pages found.', 'Không tìm thấy trang trắng.')}</p>
                )}
              </fieldset>
            )}
            {op === 'pageLabels' && (
              <>
                <p>{t(
                  'Number selected pages in document order. Labels appear in compatible viewers and do not print on the page.',
                  'Đánh số các trang đã chọn theo thứ tự tài liệu. Nhãn hiển thị trong trình đọc hỗ trợ và không in lên trang.',
                )}</p>
                <label>
                  {t('Numbering style', 'Kiểu đánh số')}
                  <select name="style" className={input}>
                    <option value="D">1, 2, 3</option>
                    <option value="R">I, II, III</option>
                    <option value="r">i, ii, iii</option>
                    <option value="A">A, B, C</option>
                    <option value="a">a, b, c</option>
                  </select>
                </label>
                <label>
                  {t('Prefix', 'Tiền tố')}
                  <input className={input} name="prefix" maxLength={100} placeholder={t('Chapter 1-', 'Chương 1-')} />
                </label>
                <label>
                  {t('Start number', 'Số bắt đầu')}
                  <input className={input} name="start" type="number" min={1} max={10000} defaultValue={1} required />
                </label>
              </>
            )}
            {op === 'initialView' && (
              <>
                <p>{t('These settings take effect when reopened in a compatible viewer.', 'Cài đặt có hiệu lực khi mở lại bằng trình đọc hỗ trợ.')}</p>
                <label>
                  {t('Page layout', 'Bố cục trang')}
                  <select name="layout" className={input}>
                    <option value="">{t('Keep current', 'Giữ nguyên')}</option>
                    <option value="SinglePage">{t('Single page', 'Trang đơn')}</option>
                    <option value="OneColumn">{t('Continuous', 'Cuộn liên tục')}</option>
                    <option value="TwoColumnLeft">{t('Two columns, odd pages left', 'Hai cột, trang lẻ bên trái')}</option>
                    <option value="TwoColumnRight">{t('Two columns, odd pages right', 'Hai cột, trang lẻ bên phải')}</option>
                    <option value="TwoPageLeft">{t('Two pages, odd pages left', 'Hai trang, trang lẻ bên trái')}</option>
                    <option value="TwoPageRight">{t('Two pages, odd pages right', 'Hai trang, trang lẻ bên phải')}</option>
                  </select>
                </label>
                <label>
                  {t('Opening mode', 'Chế độ mở')}
                  <select name="mode" className={input}>
                    <option value="">{t('Keep current', 'Giữ nguyên')}</option>
                    <option value="UseNone">{t('No panel', 'Ẩn bảng bên')}</option>
                    <option value="UseOutlines">{t('Bookmarks', 'Dấu trang')}</option>
                    <option value="UseThumbs">{t('Page thumbnails', 'Hình thu nhỏ trang')}</option>
                    <option value="UseOC">{t('Layers', 'Lớp')}</option>
                    <option value="UseAttachments">{t('Attachments', 'Tệp đính kèm')}</option>
                    <option value="FullScreen">{t('Full screen', 'Toàn màn hình')}</option>
                  </select>
                </label>
                <label>
                  {t('Open at page', 'Mở tại trang')}
                  <input className={input} name="page" type="number" min={1} placeholder={t('Keep current', 'Giữ nguyên')}
                    value={openPage} onChange={(e) => setOpenPage(e.target.value)} />
                </label>
                {openPage && (
                  <label>
                    {t('Zoom (replaces the current opening action)', 'Thu phóng (thay thế tác vụ khi mở hiện tại)')}
                    <select name="zoom" className={input}>
                      <option value="Fit">{t('Fit page', 'Vừa trang')}</option>
                      <option value="FitH">{t('Fit width', 'Vừa chiều rộng')}</option>
                      <option value="XYZ">100%</option>
                    </select>
                  </label>
                )}
              </>
            )}
            {op === 'autoName' && (
              <p>{t(
                'Download a copy of the entire PDF named after the first usable line on the selected pages. Check the filename before sharing.',
                'Tải bản sao toàn bộ PDF với tên lấy từ dòng văn bản phù hợp đầu tiên trên các trang đã chọn. Kiểm tra tên tệp trước khi chia sẻ.',
              )}</p>
            )}
            {op === 'autoLink' && (
              <p>{t(
                'Make HTTP and HTTPS addresses in selectable text clickable. Existing links are preserved.',
                'Tạo liên kết cho địa chỉ HTTP và HTTPS trong văn bản có thể chọn. Giữ nguyên liên kết hiện có.',
              )}</p>
            )}
            {op === 'order' && (
              <>
                <div className="flex items-center justify-between">
                  {moving === undefined
                    ? t('Drag or tap a page to move it', 'Kéo hoặc chạm vào trang cần chuyển')
                    : t('Tap the new position', 'Chạm vào vị trí mới')}
                  <button
                    type="button"
                    className={button}
                    onClick={() => {
                      setMoving(undefined)
                      const next = order.slice().reverse()
                      setOrder(next)
                      setRange(next.join(','))
                    }}
                  >
                    {t('Reverse', 'Đảo')}
                  </button>
                </div>
                {order.length <= 500 && (
                  <div className="ps-grid">
                    {order.map((id, i) => (
                      <button
                        type="button"
                        key={id}
                        draggable={!busy}
                        aria-pressed={moving === i}
                        onClick={() => {
                          if (moving === undefined) setMoving(i)
                          else if (moving === i) setMoving(undefined)
                          else move(moving,i)
                        }}
                        aria-label={t(
                          `Page ${id}, position ${i + 1} of ${order.length}`,
                          `Trang ${id}, vị trí ${i + 1} trên ${order.length}`,
                        )}
                        aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
                        className={button}
                        onDragStart={(e) => e.dataTransfer.setData('application/x-pdf-index', String(i))}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault()
                          const s = e.dataTransfer.getData('application/x-pdf-index')
                          if (s) move(+s, i)
                        }}
                        onKeyDown={(e) => {
                          const d: Record<string, number> = {
                            ArrowLeft: -1,
                            ArrowRight: 1,
                            ArrowUp: -4,
                            ArrowDown: 4,
                          }
                          if (d[e.key]) {
                            e.preventDefault()
                            move(i, i + d[e.key])
                          }
                        }}
                      >
                        <Thumbnail source={pages} page={id}/>{id}
                      </button>
                    ))}
                  </div>
                )}
                <label>
                  {t('Final page order', 'Thứ tự trang cuối')}
                  <textarea
                    className={input}
                    required
                    name="range"
                    value={range}
                    onChange={(e) => {
                      setMoving(undefined)
                      setRange(e.target.value)
                    }}
                  />
                </label>
              </>
            )}
            {op === 'split' && (
              <label>
                {t('Split by', 'Tách theo')}
                <select
                  className={input}
                  name="mode"
                  value={byBookmarks ? 'bookmarks' : 'ranges'}
                  onChange={(e) => {
                    setByBookmarks(e.target.value === 'bookmarks')
                    setMessage('')
                  }}
                >
                  <option value="ranges">{t('Pages or ranges', 'Trang hoặc khoảng trang')}</option>
                  <option value="bookmarks">{t('Bookmarks', 'Dấu trang')}</option>
                </select>
                {byBookmarks && (
                  <span className="opacity-75">
                    {t(
                      'Each internal bookmark starts a new file, including nested bookmarks. Pages before the first bookmark form a separate file.',
                      'Mỗi trang có dấu trang nội bộ, kể cả dấu trang con, sẽ bắt đầu một tệp mới. Các trang trước dấu trang đầu tiên tạo thành một tệp riêng.',
                    )}
                  </span>
                )}
              </label>
            )}
            {!(op === 'split' && byBookmarks) &&
              !['metadata', 'initialView', 'flatten', 'fill', 'merge', 'blank', 'order', 'removeBlank'].includes(op) && (
                <>
                <label>
                  {t('Pages', 'Trang')}
                  <span className="float-right text-muted-foreground">{pages.count} {t('pages','trang')}</span>
                  <input
                    className={input}
                    name="range"
                    value={selection}
                    onChange={event=>setSelection(event.target.value)}
                    required={['delete', 'replace'].includes(op)}
                    placeholder={op === 'split' ? '1-3;4,6;7-5' : '1-3,8,6-4'}
                  />
                  <span className="opacity-75">
                    {op === 'split'
                      ? t(
                          'Separate files with ; or leave empty for one file per page.',
                          'Ngăn cách tệp bằng ; hoặc để trống để tách từng trang.',
                        )
                      : ['delete','replace'].includes(op)
                        ? t('Select at least one page.', 'Chọn ít nhất một trang.')
                        : t('Leave blank for all pages.', 'Để trống để chọn tất cả trang.')}
                  </span>
                </label>
                {op !== 'split' && <div className="ps-presets">
                  <button type="button" onClick={() => setSelection(String(pages.current()))}>{t('Current page','Trang này')}</button>
                  <button type="button" onClick={() => setSelection('odd')}>{t('Odd','Trang lẻ')}</button>
                  <button type="button" disabled={pages.count < 2} onClick={() => setSelection('even')}>{t('Even','Trang chẵn')}</button>
                </div>}
                {['split','rotate','delete','duplicate','extract','replace'].includes(op) &&
                  <PagePicker source={pages} value={selection} change={setSelection} split={op==='split'} t={t}/>}
                {['crop','text','image','shape','link','watermark'].includes(op) &&
                  <Placement source={pages} page={previewPage} op={op} t={t} mark={mark}/>}
                </>)}
            {op === 'merge' && <MergeFiles files={files} change={setFiles} t={t}/>}
            {['replace', 'image'].includes(op) && (
              <label>
                {op === 'image' ? 'PNG / JPEG' : 'PDF'}
                <input
                  className={input}
                  name="files"
                  type="file"
                  required
                  multiple={op !== 'image'}
                  accept={op === 'image' ? 'image/png,image/jpeg' : 'application/pdf,.pdf'}
                />
              </label>
            )}
            {['merge', 'replace'].includes(op) && (
              <label>
                {t('Pages from each file', 'Trang từ mỗi tệp')}
                <input className={input} name="source" placeholder="all" />
              </label>
            )}
            {['merge', 'blank'].includes(op) && (
              <label>
                {t('After page (0 = first)', 'Sau trang (0 = đầu)')}
                <input
                  type="number"
                  min="0"
                  className={input}
                  name="after"
                  placeholder={t('Append', 'Cuối tài liệu')}
                />
              </label>
            )}
            {op === 'rotate' && (
              <select className={input} name="angle" aria-label={label}>
                {[90, 180, 270].map((n) => (
                  <option key={n} value={n}>
                    {n}° ↻
                  </option>
                ))}
              </select>
            )}
            {op === 'nup' && (
              <select className={input} name="n" aria-label={label}>
                {[2, 4, 6, 9, 16].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            )}
            {paper && (
              <div className={pair}>
                {num('w', t('Width (pt)', 'Rộng (pt)'), landscape ? 842 : 595, 10)}
                {num('h', t('Height (pt)', 'Cao (pt)'), landscape ? 595 : 842, 10)}
              </div>
            )}
            {op === 'poster' && (
              <>
                {num('overlap', t('Overlap (pt)', 'Chồng mép (pt)'), 18)}
                <label>
                  <input type="checkbox" name="marks" defaultChecked />{' '}
                  {t('Crop marks (18 pt margins)', 'Dấu cắt (lề 18 pt)')}
                </label>
                <p>
                  {t(
                    'Print at actual size. Arrange sheets left to right, then top to bottom. Marks indicate the midpoint of each overlap. Maximum 500 sheets.',
                    'In theo kích thước thực. Xếp các tờ từ trái sang phải, từ trên xuống dưới. Dấu cắt nằm giữa phần chồng mép. Tối đa 500 tờ.',
                  )}
                </p>
              </>
            )}
            {op === 'metadata' &&
              info &&
              (['title', 'author', 'subject', 'keywords'] as const).map((k, i) => (
                <label key={k}>
                  {t(
                    ['Title', 'Author', 'Subject', 'Keywords'][i],
                    ['Tiêu đề', 'Tác giả', 'Chủ đề', 'Từ khóa'][i],
                  )}
                  <input className={input} name={k} defaultValue={info[k]} />
                </label>
              ))}
            {op === 'fill' &&
              (field ? (
                <>
                  <select
                    className={input}
                    aria-label={label}
                    name="field"
                    value={field.name}
                    onChange={(e) => setFieldIndex(e.target.selectedIndex)}
                  >
                    {info?.fields.map((f) => (
                      <option key={f.name}>{f.name}</option>
                    ))}
                  </select>
                  <label key={field.name}>
                    {t('Value', 'Giá trị')}
                    {field.options ? (
                      <select className={input} name="value" defaultValue={field.value}>
                        {field.options.map((o) => (
                          <option key={o}>{o}</option>
                        ))}
                      </select>
                    ) : (
                      <textarea className={input} name="value" defaultValue={field.value} />
                    )}
                  </label>
                </>
              ) : (
                t('No supported fields.', 'Không có trường được hỗ trợ.')
              ))}
            {drawing && (
              <>
                {op === 'link' && (
                  <label>
                    URL
                    <input type="url" name="url" className={input} placeholder="https://" required />
                  </label>
                )}
                {op === 'shape' && (
                  <select aria-label={label} name="shape" className={input}>
                    <option value="rect">{t('Rectangle', 'Chữ nhật')}</option>
                    <option value="ellipse">{t('Ellipse', 'Elip')}</option>
                    <option value="line">{t('Line', 'Đường thẳng')}</option>
                  </select>
                )}
                {!['image', 'shape'].includes(op) && (
                  <label>
                    {t('Text', 'Nội dung')} · {'{page} / {total}'}
                    <input
                      name="text"
                      className={input}
                      required
                      maxLength={1000}
                      defaultValue={op === 'numbers' ? '{page} / {total}' : ''}
                    />
                  </label>
                )}
                <div className={pair}>
                  {op === 'image' || op === 'shape'
                    ? num('w', t('Width', 'Rộng'), 120, 1)
                    : num('size', t('Font size', 'Cỡ chữ'), op === 'watermark' ? 36 : 12, 1, 500)}
                  {op === 'shape' && num('h', t('Height', 'Cao'), 60, 1)}
                  {num('opacity', t('Opacity %', 'Độ đậm %'), op === 'watermark' ? 22 : 100, 1, 100)}
                  {op !== 'image' && (
                    <label>
                      {t('Color', 'Màu')}
                      <input
                        type="color"
                        className="block h-9 w-full"
                        name="color"
                        defaultValue={op === 'link' ? '#323dd6' : '#202334'}
                      />
                    </label>
                  )}
                </div>
              </>
            )}
            {['delete', 'removeBlank', 'poster', 'crop', 'resize', 'replace', 'shape'].includes(op) && (
              <p>
                {t(
                  'Hidden or removed content may remain in the PDF. Do not use for redaction.',
                  'Dữ liệu ẩn hoặc đã xóa có thể còn trong PDF. Không dùng để che dữ liệu mật.',
                )}
              </p>
            )}
            {['nup', 'booklet', 'poster', 'split', 'extract', 'merge', 'replace'].includes(op) && (
              <p>
                {t(
                  'Copied pages may lose bookmarks, internal navigation and document-level data.',
                  'Trang sao chép có thể mất dấu trang, liên kết nội bộ và dữ liệu cấp tài liệu.',
                )}
              </p>
            )}
            {op === 'flatten' && (
              <p>{t('Fields will become non-editable.', 'Các trường sẽ không còn chỉnh sửa được.')}</p>
            )}
            <button
              disabled={(op === 'order' && moving !== undefined) || (op === 'fill' && !field) || (op === 'removeBlank' && !info?.blankPages.length)}
              className="rounded-md bg-primary px-3 py-2 font-medium text-primary-foreground disabled:opacity-50"
              type="submit"
            >
              {op === 'removeBlank' ? t('Delete selected pages', 'Xóa trang đã chọn') : label}
            </button>
          </fieldset>
        </form>
      )}
      {busy && <progress className="w-full" aria-label={label}/>}
      {busy && (
        <button type="button" className={button} onClick={cancel}>
          {t('Processing… Cancel', 'Đang xử lý… Hủy')}
        </button>
      )}
      <p role="status">{message}</p>
    </div>
  )
}
