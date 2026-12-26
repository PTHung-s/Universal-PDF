'use client'

import { useEffect, useRef, useState } from 'react'
import type { Paper, Source } from './create'
import { Scanner } from './Scanner'
import type { Filter, Options } from './export'

type Lang = 'vi'|'en'
export type ConvertToolsProps = {
  lang: Lang
  snapshot: () => Promise<Uint8Array>
  apply: (bytes:Uint8Array,label:string) => void
  name: string
}
export type CreateToolsProps = {lang:Lang; open:(file:File)=>void}

const panel = 'grid min-w-0 w-full gap-3 text-left text-sm disabled:opacity-70'
const field = 'mt-1 block w-full min-w-0 rounded-lg border border-current/20 bg-transparent px-2 py-2 text-sm focus:outline-primary [&>option]:bg-card'
const primary = 'cursor-pointer rounded-lg bg-primary px-3 py-2 font-medium text-primary-foreground hover:brightness-95 disabled:cursor-wait'
const hint = 'text-xs leading-5 opacity-75'
const messages:Record<string,[string,string]> = {
  corners:['Keep the four corners in clockwise order.','Giữ bốn góc theo chiều kim đồng hồ.'],
  photo:['Choose a JPEG, PNG or WebP photo.','Chọn ảnh JPEG, PNG hoặc WebP.'],
  pptx:['Choose an unencrypted PPTX with readable slide text.','Chọn tệp PPTX không mã hóa có văn bản trên trang chiếu.'],
  xlsx:['Choose an unencrypted XLSX with readable cell values.','Chọn tệp XLSX không mã hóa có dữ liệu trong ô.'],
  rtf:['Choose a valid RTF with readable text and a Windows 1250–1258 code page.','Chọn tệp RTF hợp lệ có văn bản và bảng mã Windows 1250–1258.'],
  color:['Check the selected colors and tolerance.','Kiểm tra màu đã chọn và dung sai.'],
  epub:['Choose an unencrypted EPUB with readable XHTML chapters.','Chọn tệp EPUB không mã hóa, có các chương XHTML chứa văn bản.'],
  docx:['Choose a valid, unencrypted DOCX with readable body text.','Chọn tệp DOCX hợp lệ, không mã hóa và có văn bản trong phần nội dung.'],
  input:['Choose images or enter readable text.','Chọn ảnh hoặc nhập văn bản.'],
  glyph:['Some characters are outside Noto Sans. Remove unsupported symbols or scripts.','Có ký tự ngoài bộ chữ Noto Sans. Hãy bỏ các ký tự không hỗ trợ.'],
  range:['Check page numbers and ranges.','Kiểm tra số trang và khoảng trang.'],
  empty:['No selectable text found. Scans need OCR.','Không có văn bản để trích xuất. Bản quét cần OCR.'],
  limit:['Too large. Reduce pages, image size or DPI.','Quá lớn. Hãy giảm số trang, kích thước ảnh hoặc DPI.'],
  encode:['Image encoding failed. Try PNG or a smaller size.','Không thể tạo ảnh. Hãy thử PNG hoặc giảm kích thước.'],
  wasm:['Could not load the local PDF engine.','Không thể tải bộ xử lý PDF cục bộ.'],
  font:['Could not load the local font.','Không thể tải phông chữ cục bộ.'],
  fallback:['Conversion failed. Check the input and try again.','Chuyển đổi thất bại. Kiểm tra dữ liệu và thử lại.'],
}
function useJob(lang:Lang) {
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [status,setStatus] = useState('')
  const live = useRef(true)
  useEffect(()=>{live.current = true; return ()=>{live.current = false}},[])
  const t = (en:string,vi:string) => lang === 'vi' ? vi : en
  async function run(action:()=>Promise<void>) {
    if (busy) return
    setBusy(true); setError(''); setStatus('')
    try { await action() }
    catch (err) {
      const code = err instanceof Error ? err.message : ''
      setError(Object.hasOwn(messages,code) ? code : 'fallback')
    } finally { setBusy(false); setStatus('') }
  }
  const feedback = error ? <p className="text-sm text-red-600 dark:text-red-400" role="alert">{t(...messages[error])}</p> :
    busy ? <p className={hint} role="status">{status || t('Working locally…','Đang xử lý trên thiết bị…')}</p> : null
  return {busy,t,run,feedback,setStatus,live}
}
function stem(filename:string) {
  return filename.replace(/\.[^.]+$/,'').replace(/[\\/:*?"<>|]/g,'_').slice(0,120) || 'document'
}
export function CreateTools({lang,open}:CreateToolsProps) {
  const {busy,t,run,feedback,live} = useJob(lang)
  const [source,setSource] = useState<Source|'scan'>('blank')
  const [pending,setPending] = useState(false)
  const [size,setSize] = useState<Paper>('A4')
  const [landscape,setLandscape] = useState(false)
  const [count,setCount] = useState('1')
  const [text,setText] = useState('')
  const [files,setFiles] = useState<File[]>([])
  const fileOnly = ['docx','pptx','xlsx','epub','rtf'].includes(source)
  const images = source === 'images'
  const blank = source === 'blank'
  function submit() {
    void run(async()=>{
      const {create} = await import('./create')
      const data = await create(source==='scan'?'images':source,size,landscape,Number(count),text,files)
      const title = files[0]?.name || t('Untitled','Chưa đặt tên')
      if (live.current) open(new File([new Uint8Array(data)],stem(title)+'.pdf',{type:'application/pdf'}))
    })
  }
  return <fieldset className={panel} disabled={busy}>
    <label>{t('Create PDF from','Tạo PDF từ')}
      <select className={field} value={source} onChange={e=>{
        if (source==='scan' && (pending || files.length) && !window.confirm(t('Discard scanned pages?', 'Bỏ các trang đã quét?'))) return
        setSource(e.target.value as Source|'scan'); setFiles([]); setPending(false)
      }}>
        <option value="blank">{t('Blank pages','Trang trắng')}</option>
        <option value="scan">{t('Scan document','Quét tài liệu')}</option>
        <option value="images">{t('Images','Hình ảnh')}</option>
        <option value="docx">Word (.docx)</option>
        <option value="pptx">PowerPoint (.pptx)</option>
        <option value="xlsx">Excel (.xlsx)</option>
        <option value="rtf">RTF (.rtf)</option>
        <option value="epub">EPUB</option>
        <option value="text">{t('Plain text','Văn bản thuần')}</option>
        <option value="md">Markdown</option><option value="html">HTML</option>
      </select>
    </label>
    {source === 'scan' ? <Scanner {...{files,setFiles,t,run,pending,setPending}}/> : blank ? <label>{t('Pages (1–500)','Số trang (1–500)')}<input className={field} type="number" min={1} max={500} value={count} onChange={e=>setCount(e.target.value)} /></label> : <>
      <label className="min-w-0">{fileOnly ? t('Local file (up to 20 MiB)','Tệp trên thiết bị (tối đa 20 MiB)') : images ? t('One page per image','Mỗi ảnh một trang') : t('Local file or paste below','Chọn tệp hoặc dán nội dung')}
        <input key={source} className={field+' file:mr-2 file:cursor-pointer file:font-medium'} type="file" multiple={images}
          accept={fileOnly ? '.'+source : images ? 'image/png,image/jpeg,image/webp' : source==='html'?'.html,.htm':source==='md'?'.md,.markdown':'.txt'}
          onChange={e=>{
            const selected = Array.from(e.target.files ?? [])
            if (images || fileOnly) setFiles(selected)
            else if (selected.length) void run(async()=>{
              if (selected[0].size > 2000000) throw Error('limit')
              setText(await selected[0].text());setFiles(selected)
            })
          }} />
      </label>
      {source === 'pptx' ? <p className={hint}>{t('Reflows text in slide order. Skips hidden slides, images, speaker notes and layout.','Dàn lại văn bản theo thứ tự trang chiếu. Bỏ qua trang chiếu ẩn, ảnh, ghi chú thuyết trình và bố cục.')}</p> :
      source === 'xlsx' ? <p className={hint}>{t('Stored cell values only, separated by |. Hidden sheets and rows are skipped. Hidden columns are included. No formatting or formula calculation.','Chỉ lấy giá trị ô đã lưu, ngăn cách bằng dấu |. Bỏ qua trang tính và hàng ẩn. Vẫn lấy cột ẩn. Không giữ định dạng hoặc tính công thức.')}</p> :
      source === 'rtf' ? <p className={hint}>{t('Reflows body text only. Styles, images and embedded objects are omitted. Links are not opened.','Chỉ dàn lại văn bản chính. Bỏ qua định dạng, ảnh và đối tượng nhúng. Không mở liên kết.')}</p> :
      source === 'epub' ? <p className={hint}>{t('Reflows main chapters in reading order. Images, styles, supplementary sections and links are omitted.','Dàn lại văn bản các chương chính theo thứ tự đọc. Bỏ qua ảnh, định dạng, phần bổ sung và liên kết.')}</p> :
      source === 'docx' ? <p className={hint}>{t('Paragraphs reflow. Table cells become plain text separated by |. Images, styles, headers, footers and original pagination are omitted. Links are not opened.','Văn bản được dàn lại. Các ô trong bảng chuyển thành chữ, ngăn cách bằng dấu |. Bỏ qua ảnh, định dạng, đầu trang, chân trang và cách ngắt trang gốc. Không mở liên kết.')}</p> : images ? <p className={hint}>PNG · JPEG · WebP</p> : <>
        <textarea className={field} aria-label={t('Content','Nội dung')} rows={6} value={text} onChange={e=>setText(e.target.value)} />
        {source !== 'text' && <p className={hint}>{t('Basic text, headings and lists only. Images and styles are ignored.','Chỉ lấy văn bản, tiêu đề và danh sách cơ bản. Bỏ qua ảnh và kiểu trình bày.')}</p>}
      </>}
    </>}
    <div className="grid grid-cols-2 gap-2">
      <label>{t('Paper','Khổ giấy')}<select className={field} value={size} onChange={e=>setSize(e.target.value as Paper)}><option>A4</option><option>A5</option><option>Letter</option></select></label>
      <label>{t('Orientation','Hướng giấy')}<select className={field} value={landscape?'h':'v'} onChange={e=>setLandscape(e.target.value==='h')}><option value="v">{t('Portrait','Dọc')}</option><option value="h">{t('Landscape','Ngang')}</option></select></label>
    </div>
    <button type="button" className={primary+' disabled:opacity-50'} disabled={source==='scan' && (pending || !files.length)} onClick={submit}>{t('Create PDF','Tạo PDF')}</button>
    {feedback}
  </fieldset>
}

export function ConvertTools({lang,snapshot,apply,name}:ConvertToolsProps) {
  const {busy,t,run,feedback,setStatus,live} = useJob(lang)
  const [format,setFormat] = useState<Options['format']>('png')
  const [filter,setFilter] = useState<Filter>('color')
  const [from,setFrom] = useState('#000000')
  const [to,setTo] = useState('#4f46e5')
  const [tolerance,setTolerance] = useState(0)
  const [dpi,setDpi] = useState(144)
  const [long,setLong] = useState(false)
  const [range,setRange] = useState('')
  const scan = format === 'scan'
  const image = ['png','jpeg','webp'].includes(format)
  const label = t('Rasterize PDF','Chuyển PDF thành ảnh')
  function submit() {
    void run(async()=>{
      const {convert} = await import('./export')
      const pageLabel = t('Page','Trang')
      const result = await convert(await snapshot(),{format,filter,replacement:{from,to,tolerance},dpi,range:scan?'':range,long:image && long,pageLabel},(n,total)=>{
        if (!live.current) throw Error('closed')
        setStatus(`${pageLabel} ${n} / ${total}`)
      })
      if (!live.current) return
      if (result.bytes) { apply(result.bytes,label); return }
      const anchor = document.createElement('a')
      const url = URL.createObjectURL(result.blob)
      anchor.href = url
      anchor.download = `${stem(name)}.${result.ext}`
      try { anchor.click() } finally { setTimeout(()=>URL.revokeObjectURL(url),60000) }
    })
  }
  return <fieldset className={panel+' max-w-[340px]'} disabled={busy}>
    <label>{t('Output format','Định dạng đầu ra')}
      <select className={field} value={format} onChange={e=>setFormat(e.target.value as Options['format'])}>
        <optgroup label={t('Images','Hình ảnh')}><option value="png">PNG</option><option value="jpeg">JPEG</option><option value="webp">WebP</option></optgroup>
        <optgroup label={t("Text & tables","Văn bản và bảng")}><option value="txt">TXT</option><option value="md">Markdown</option><option value="json">JSON</option>
        <option value="csv">CSV · {t('Text columns','Cột văn bản')}</option>
        <option value="xlsx">XLSX · {t('Text columns','Cột văn bản')}</option>
        </optgroup><optgroup label={t("Documents","Tài liệu")}><option value="html">HTML · {t('Page images','Ảnh từng trang')}</option>
        <option value="scan">{t('Image-only PDF','PDF dạng ảnh')}</option></optgroup>
      </select>
    </label>
    {!scan && <label>{t('Pages','Trang')}<input className={field} value={range} placeholder={t('All pages or 1-3, 5','Tất cả hoặc 1-3, 5')} onChange={e=>setRange(e.target.value)} /></label>}
    {(image || scan || format === 'html') && <div className="grid grid-cols-[1fr_2fr] gap-2">
      <label>DPI<select className={field} value={dpi} onChange={e=>setDpi(Number(e.target.value))}>{[72,96,144,200,300].map(d=><option key={d}>{d}</option>)}</select></label>
      <label>{t('Scan filter','Bộ lọc ảnh quét')}<select className={field} value={filter} onChange={e=>setFilter(e.target.value as Filter)}>
        <option value="color">{t('Original','Gốc')}</option><option value="gray">{t('Grayscale','Thang xám')}</option>
        <option value="invert">{t('Invert colors','Đảo màu')}</option>
        <option value="replace">{t('Replace color','Thay màu')}</option>
        <option value="mono">{t('Black & white','Đen trắng')}</option><option value="contrast">{t('High contrast','Tương phản cao')}</option>
      </select></label>
    </div>}
    {(image || scan || format === 'html') && filter === 'replace' && <div className="grid grid-cols-2 gap-2">
      <label>{t('Original color','Màu gốc')}<input type="color" className={field+' h-10'} value={from} onChange={e=>setFrom(e.target.value)} /></label>
      <label>{t('New color','Màu mới')}<input type="color" className={field+' h-10'} value={to} onChange={e=>setTo(e.target.value)} /></label>
      <label className="col-span-2">{t('RGB tolerance','Dung sai RGB')} · {tolerance}
        <input type="range" className="block w-full" min={0} max={255} value={tolerance} onChange={e=>setTolerance(Number(e.target.value))} />
        <span className={hint}>{t('0 matches exactly. Increase to include nearby shades in each channel.','0 chỉ thay màu trùng khớp. Tăng dung sai để chọn các sắc độ gần nhau trên từng kênh màu.')}</span>
      </label>
    </div>}
    {image && <label className="flex items-center gap-2"><input type="checkbox" checked={long} onChange={e=>setLong(e.target.checked)} />{t('Join into one tall image','Ghép thành một ảnh dài')}</label>}
    <p className={hint}>{format === 'html' ? t('One offline HTML file with embedded PNG pages. Text cannot be selected and links and forms are inactive.','Một tệp HTML ngoại tuyến chứa ảnh PNG từng trang. Không chọn được chữ. Liên kết và biểu mẫu không hoạt động.') : scan ? t('Replaces every page with a JPEG. Text, links and forms are flattened. Form values may be lost.','Thay mọi trang bằng ảnh JPEG. Mất lớp chữ và liên kết. Có thể mất dữ liệu biểu mẫu.') : image ? long ? t('Up to 16,384 px per side and 24 MP.','Tối đa 16.384 px mỗi chiều và 24 MP.') : t('Multiple pages download as ZIP.','Nhiều trang sẽ được nén thành ZIP.') : (format==='csv' || format==='xlsx') ? t('First column is the page number. Columns are estimated from tabs, pipes and repeated spaces.','Cột đầu là số trang. Tách cột theo tab, dấu | và nhiều khoảng trắng.') : t('Extracts existing text only. No OCR.','Chỉ trích xuất lớp chữ có sẵn. Không chạy OCR.')}</p>
    <button type="button" className={primary} onClick={submit}>{scan ? label : t('Download','Tải xuống')}</button>
    {feedback}
  </fieldset>
}
