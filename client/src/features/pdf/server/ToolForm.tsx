import { RegionPicker } from './RegionPicker'
import { toPdfBox, type PreviewPage, type Rect } from './region'
import { useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, Download, Eye, Play, Search } from 'lucide-react'
import { pageList, resolve, title, toolTitle, type Params, type Schema, type Tool, type Translate } from './schema'

export const input = 'block mt-1 w-full min-w-0 rounded-lg border border-input bg-card px-2.5 py-2 text-[13px] font-normal outline-none focus:border-primary focus:ring-2 focus:ring-primary/15'
export const action = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 font-medium text-xs hover:bg-muted disabled:opacity-50'
export const primary = `${action} bg-primary text-primary-foreground hover:bg-primary/90`

const viLabels: Record<string, string> = {
  figure: 'Số thứ tự hình', level: 'Cấp mục', style: 'Kiểu',
  snap_grid: 'Bước lưới (pt)', unit: 'Đơn vị', status: 'Trạng thái',
  pages: 'Các trang', page: 'Trang', query: 'Từ khóa', text: 'Văn bản', color: 'Màu',
  width: 'Chiều rộng', height: 'Chiều cao', font_size: 'Cỡ chữ', angle: 'Góc',
  rotation: 'Góc xoay', degrees: 'Số độ', opacity: 'Độ mờ', password: 'Mật khẩu',
  title: 'Tiêu đề', author: 'Tác giả', subject: 'Chủ đề', keywords: 'Từ khóa',
  version: 'Phiên bản', element_id: 'Mã ảnh trên trang', bookmarks: 'Mục lục', ranges: 'Khoảng nhãn trang',
  options: 'Danh sách tùy chọn', default: 'Giá trị mặc định', figure_alt_text: 'Văn bản thay thế cho hình',
  display_document_title: 'Hiển thị tiêu đề tài liệu', dx: 'Dịch ngang', dy: 'Dịch dọc',
  format: 'Định dạng', language: 'Ngôn ngữ', limit: 'Giới hạn', value: 'Giá trị',
  start_page: 'Từ trang', end_page: 'Đến trang', count: 'Số lượng', position: 'Vị trí',
  kind: 'Loại', index: 'Chỉ mục', bbox: 'Tọa độ vùng', contents: 'Nội dung', points: 'Các điểm',
  thickness: 'Độ dày', scale: 'Tỉ lệ', case_sensitive: 'Phân biệt hoa thường', whole_word: 'Nguyên từ',
  documents: 'PDF cần ghép', other_base64: 'PDF đối chiếu', image_base64: 'Ảnh', regions: 'Các vùng',
  include_data: 'Kèm dữ liệu ảnh', prefix: 'Tiền tố', min_confidence: 'Độ tin cậy tối thiểu',
  profile: 'Chuẩn PDF/A', accept_data_loss: 'Tôi đồng ý rằng bản chuyển đổi có thể mất dữ liệu',
  occurrence: 'Lần xuất hiện (từ 1)', old_text: 'Văn bản cũ', new_text: 'Văn bản mới', name: 'Tên', fields: 'Các trường', rect: 'Vùng', start: 'Bắt đầu', end: 'Kết thúc',
}

function fieldLabel(key: string, field: Schema, t: Translate) {
  if (key === 'data_base64') return t('Form data', 'Dữ liệu biểu mẫu')
  const label = key === 'other_base64' ? 'Comparison PDF' : key === 'image_base64' ? 'Image' : field.title || title(key)
  return t(label, viLabels[key] || label)
}

function isNumber(type?: string) { return type === 'integer' || type === 'number' }
function listType(field: Schema) { return field.items?.type || field.prefixItems?.[0]?.type }
function isList(field: Schema) {
  return field.type === 'array' && (isNumber(listType(field)) || listType(field) === 'string')
}

function Rows({ name, field, root, t, required }: {
  name: string; field: Schema; root: Schema; t: Translate; required: boolean
}) {
  const minimum = required ? field.minItems ?? 0 : 0
  const [rows, setRows] = useState(() => Array.from({length: required ? Math.max(minimum,1) : 0}, (_,i)=>i))
  const next = useRef(rows.length)
  const [raw,setRaw] = useState(false)
  const item = resolve(field.items ?? {},root)
  const columns = Object.entries(item.properties ?? {})
  const label = fieldLabel(name,field,t)
  return <fieldset className="min-w-0 space-y-2">
    <legend className="text-sm font-medium">{label}</legend>
    <fieldset disabled={raw} hidden={raw} className="min-w-0 space-y-2">
      <input type="hidden" name={name+'.rows'} value={rows.join(',')}/>
      {rows.map((id,i) => {
        const prefix = name+'.'+id+'.'
        return <div key={id} className="space-y-2 border-b pb-2">
          {columns.map(([key,schema])=>
            <Field key={key} name={key} prefix={prefix} schema={schema} root={root} required={!!item.required?.includes(key)} t={t}/>)}
          {name === 'points' && <div className="grid grid-cols-2 gap-2">
            {['X','Y'].map(axis=><label key={axis}>{axis}<input className={input} type="number" name={prefix+axis} step="any" required/></label>)}
          </div>}
          {name === 'fields' && <>
            <label>{t('Field name','Tên trường')}<input className={input} name={prefix+'key'} required/></label>
            <label>{t('Value','Giá trị')}<input className={input} name={prefix+'value'}/></label>
            <label><input type="checkbox" name={prefix+'boolean'}/> {t('Checkbox (true/false)','Ô đánh dấu (true/false)')}</label>
          </>}
          {rows.length > minimum && <button className={action} type="button" onClick={()=>setRows(rows.filter(n=>n!==id))}>{t('Remove','Bỏ')} {i+1}</button>}
        </div>
      })}
      {required && !rows.length && <label><input type="checkbox" required/> {t('Clear all entries','Xóa toàn bộ mục')}</label>}
      <button className={action+' text-primary'} type="button" disabled={rows.length >= (field.maxItems ?? 500)}
        onClick={()=>setRows([...rows,next.current++])}>+ {t('Add entry','Thêm mục')}</button>
    </fieldset>
    <button className={action+' text-muted-foreground'} type="button" onClick={()=>setRaw(!raw)}>
      {raw ? t('Use form','Dùng biểu mẫu') : t('Advanced input','Nhập nâng cao')}
    </button>
    <textarea hidden={!raw} disabled={!raw} className={input} name={name} aria-label={label} placeholder="JSON" required={required}/>
  </fieldset>
}

function Field({ name, schema, root, required, t, prefix = '' }: {
  prefix?: string; name: string; schema: Schema; root: Schema; required: boolean; t: Translate
}) {
  const field = resolve(schema, root)
  const label = fieldLabel(name, field, t)
  const value = field.default
  if (!prefix && (field.type === 'array' && (name === 'points' || (field.items && resolve(field.items,root).properties)) ||
    field.type === 'object' && name === 'fields')) {
    return <Rows name={name} field={field} root={root} required={required} t={t}/>
  }
  const common = { name: prefix + name, required, className: input, defaultValue: String(value ?? '') }
  const numeric = isNumber(field.type)
  if (name === 'color' && typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value)) {
    return <label className="block">{label}<input {...common} type="color" className="block h-10 w-full"/></label>
  }
  if (name === 'accept_data_loss') return <label className="flex items-start gap-2 rounded-md border p-3 text-sm">
    <input className="mt-1" type="checkbox" name={name} required value="true" />
    {t('I accept that PDF/A conversion may remove metadata, hidden annotations, scripts and presentation settings. Keep the original.', 'Tôi đồng ý chuyển sang PDF/A dù có thể mất siêu dữ liệu, ghi chú ẩn, tập lệnh và thiết lập trình chiếu. Hãy giữ bản gốc.')}
  </label>
  const choices = field.type === 'boolean' ? [true, false] : field.enum
  const structured = field.type === 'object' || field.type === 'array'
  const hint = field.description || (name === 'bbox' ? 'x₁, y₁, x₂, y₂ (pt)' : '')
  if (name === 'documents' || name.endsWith('_base64')) return <label className="block text-xs font-medium">
    {label} *<input type="file" name={name} required={required} multiple={name === 'documents'}
      accept={name === 'data_base64' ? '.csv,.xfdf' : name === 'image_base64' ? 'image/png,image/jpeg' : 'application/pdf'} className={input} />
    <span className="mt-1 block font-normal text-muted-foreground">{name === 'data_base64' ? t('CSV or XFDF sent to server · 1 MiB', 'CSV hoặc XFDF gửi lên máy chủ · 1 MiB') : t('Also sent to the server · 3 MB total', 'Cũng gửi lên máy chủ · Tổng tối đa 3 MB')}</span>
  </label>
  return <label className="block text-xs font-medium">
    {label}{required && <span className="text-primary"> *</span>}
    {choices ? <select {...common}>
      <option value="">{t('Choose…', 'Chọn…')}</option>
      {choices.map(option => <option key={String(option)} value={String(option)}>
        {typeof option === 'boolean' ? option ? t('Yes', 'Có') : t('No', 'Không') : option}
      </option>)}
    </select> : isList(field) ? <input {...common} placeholder={name === 'pages' ? '1, 3-5' : t('Separate with commas', 'Cách nhau bằng dấu phẩy')} />
      : structured || name === 'text' ? <textarea {...common} rows={3} maxLength={field.maxLength}
        defaultValue={structured && value != null ? JSON.stringify(value) : common.defaultValue}
        placeholder={structured ? 'JSON' : undefined} />
        : <input {...common} type={numeric ? 'number' : /password/i.test(name) ? 'password' : 'text'}
          autoComplete="off" min={field.minimum} max={field.maximum} step={field.type === 'integer' ? 1 : 'any'}
          minLength={field.minLength} maxLength={field.maxLength} />}
    {hint && <span className="mt-1 block font-normal text-muted-foreground">{hint}</span>}
    {structured && !isList(field) && <span className="mt-1 block font-mono font-normal text-muted-foreground">
      JSON · {Object.keys(resolve(field.items ?? field, root).properties ?? {}).join(', ') || field.type}
    </span>}
  </label>
}

function encode(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

export async function readParams(data: FormData, root: Schema, pageCount: number, t: Translate) {
  const params: Params = {}
  for (const [name, schema] of Object.entries(root.properties ?? {})) {
    if (name === 'documents' || name.endsWith('_base64')) {
      const files = data.getAll(name).filter((f): f is File => typeof f !== 'string' && !!f.size)
      if (files.reduce((size, f) => size + f.size, 0) > 3_000_000 || files.length > (schema.maxItems ?? 1)) {
        throw new Error(t('Use fewer files or reduce them to 3 MB total.', 'Giảm số tệp hoặc dung lượng xuống tối đa 3 MB.'))
      }
      if (name === 'data_base64' && (!files.length || files[0].size > 1048576)) {
        throw new Error(t('Select a nonempty file up to 1 MiB.', 'Chọn tệp có dữ liệu, tối đa 1 MiB.'))
      }
      const encoded = await Promise.all(files.map(encode))
      params[name] = name === 'documents' ? encoded : encoded[0]
      continue
    }
    if (data.has(name+'.rows')) {
      const field = resolve(schema,root)
      const item = resolve(field.items ?? {}, root)
      const ids = String(data.get(name+'.rows')).split(',').filter(Boolean)
      if (!ids.length && !root.required?.includes(name)) continue
      const rows: unknown[] = []
      const entries = new Map<string, string | boolean>()
      for (const id of ids) {
        const prefix = name+'.'+id+'.'
        const get = (key:string) => String(data.get(prefix+key) ?? '')
        if (name === 'points') {
          rows.push([Number(get('X')),Number(get('Y'))])
        } else if (name === 'fields') {
          const key = get('key'), value = get('value')
          if (entries.has(key)) throw Error(t('Duplicate field name','Trùng tên trường'))
          if (get('boolean') && !['true','false'].includes(value)) throw Error(t('Enter true or false','Nhập true hoặc false'))
          entries.set(key,get('boolean') ? value === 'true' : value)
        } else {
          const record = new FormData()
          for (const key of Object.keys(item.properties ?? {})) record.set(key,get(key))
          rows.push(await readParams(record, {...item,$defs:root.$defs}, pageCount,t))
        }
      }
      params[name] = name === 'fields' ? Object.fromEntries(entries) : rows
      continue
    }
    const raw = String(data.get(name) ?? '')
    if (!raw) continue
    if (name === 'bbox' && isList(resolve(schema,root))) {
      const box = raw.split(',').map(part => part.trim() ? Number(part) : NaN)
      if (box.length !== 4 || !box.every(Number.isFinite) || box[0]>=box[2] || box[1]>=box[3]) {
        throw Error(t('Select a region with width and height.', 'Chọn vùng có chiều rộng và chiều cao.'))
      }
      params[name] = box
      continue
    }
    const field = resolve(schema, root)
    const invalid = t('Check the value for ', 'Kiểm tra giá trị của ') + fieldLabel(name, field, t)
    if (name === 'default' && data.get('kind') === 'checkbox') {
      if (raw !== 'true' && raw !== 'false') throw new Error(`${invalid} (true/false)`)
      params[name] = raw === 'true'
    } else if (isNumber(field.type)) params[name] = Number(raw)
    else if (field.type === 'boolean') params[name] = raw === 'true'
    else if (isList(field)) {
      const values = raw.split(',').map(part => part.trim())
      if (name === 'pages' && isNumber(listType(field))) params[name] = pageList(raw, pageCount, invalid)
      else if (isNumber(listType(field))) {
        if (values.some(value => !value || !Number.isFinite(Number(value)))) throw new Error(invalid)
        params[name] = values.map(Number)
      } else params[name] = values
    } else if (field.type === 'object' || field.type === 'array') {
      try { params[name] = JSON.parse(raw) } catch { throw new Error(`${invalid} (JSON)`) }
    } else params[name] = raw
  }
  return params
}

function RegionField({ renderPage, t, pageCount }: {
  renderPage: RenderPage; t: Translate; pageCount: number
}) {
  const [image, setImage] = useState<PreviewPage>()
  const [rect, setRect] = useState<Rect>([.1,.1,.9,.9])
  const [page, setPage] = useState('1')
  return <>
    <label className="block">{t('Page','Trang')}
      <input name="page" type="number" required min={1} max={pageCount} value={page} className={input}
        onChange={e=>{setPage(e.target.value); setImage(undefined)}}/>
    </label>
    <button className={action} type="button" disabled={!Number.isInteger(+page) || +page < 1 || +page > pageCount}
      onClick={()=>image ? setImage(undefined) : void renderPage(+page, setImage)}>
      {image ? t('Use full page','Dùng cả trang') : t('Select a region','Khoanh vùng')}
    </button>
    {image && <>
      <RegionPicker page={image} t={t} rect={rect} change={setRect} hint={t('Drag to select an area.','Kéo để chọn vùng.')}/>
      <input type="hidden" name="bbox" value={toPdfBox(image,rect).join(',')}/>
    </>}
    {!image && <details>
      <summary>{t('Exact region (pt)','Tọa độ chính xác (pt)')}</summary>
      <input className={input} name="bbox" aria-label={t('Region','Vùng')} placeholder="x₁, y₁, x₂, y₂"/>
    </details>}
  </>
}

type RenderPage = (page: number, receive: (image: PreviewPage) => void) => Promise<boolean | undefined>

export function ToolForm({ renderPage, tools, pageCount, t, submit, reset }: {
  renderPage: RenderPage; tools: Tool[]; pageCount: number; t: Translate; submit: (tool: Tool, params: Params) => void; reset: () => void
}) {
  const [query, setQuery] = useState('')
  const [tool, setTool] = useState<Tool>()
  const [error, setError] = useState('')
  const fold = (value:string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replaceAll('đ','d')
  const matches = tools.filter(item => fold(`${toolTitle(item.name, t)} ${item.name} ${item.description}`).includes(fold(query.trim())))
  if (!tool) return <div>
    <label className="relative block">
      <Search size={15} className="absolute top-2.5 left-2.5 text-muted-foreground" />
      <input className={`${input} pl-8`} type="search" placeholder={t('Search tools', 'Tìm công cụ')}
        aria-label={t('Search tools', 'Tìm công cụ')} value={query} onChange={e => setQuery(e.target.value)} />
    </label>
    <div className="mt-3 divide-y divide-border">
      {!matches.length && <p>{t('No matching tools.', 'Không tìm thấy công cụ.')}</p>}
      {matches.map(item => <button key={item.name} className="flex w-full items-center gap-2 py-3 text-left hover:text-primary" onClick={() => {reset(); setTool(item)}}>
        <span className="min-w-0 flex-1"><span className="font-medium">{toolTitle(item.name, t)}</span>
          <span className="mt-1 block text-xs text-muted-foreground">{item.description === toolTitle(item.name, t) ? item.mutating ? t('Preview before applying', 'Xem trước khi áp dụng') : t('Read only', 'Chỉ đọc') : item.description}</span></span>
        <ChevronRight size={15} />
      </button>)}
    </div>
  </div>
  const root = tool.input_schema
  const regional = ['pdf.ocr','pdf.make_searchable','pdf.extract_complex'].includes(tool.name)
  const fields = Object.entries(root.properties ?? {}).filter(([key]) => !regional || !['page','bbox'].includes(key))
  const extra = fields.filter(([key]) => !root.required?.includes(key) && ['min_confidence','case_sensitive','whole_word','limit','scale','include_data','opacity','font_size','angle','color'].includes(key))
  const renderField = ([key, schema]: [string, Schema]) =>
    <Field key={key} name={key} schema={schema} root={root} required={!!root.required?.includes(key)} t={t} />
  return <form className="space-y-3" onSubmit={async event => {
    event.preventDefault()
    setError('')
    try { submit(tool, await readParams(new FormData(event.currentTarget), root, pageCount, t)) }
    catch (e) { if (e instanceof Error) setError(e.message) }
  }}>
    <button type="button" className={`${action} -ml-2 text-primary`} onClick={() => { setTool(undefined); setError(''); reset() }}>
      <ArrowLeft size={14} />{t('All tools', 'Tất cả công cụ')}
    </button>
    <h3 className="text-sm font-semibold">{toolTitle(tool.name, t)}</h3>
    {tool.description !== toolTitle(tool.name, t) && <p className="text-xs text-muted-foreground">{tool.description}</p>}
    {root.properties?.page && root.properties?.start_page && <p className="text-xs text-muted-foreground">{t('Choose a single page or a page range.', 'Chọn một trang hoặc một khoảng trang.')}</p>}
    {root.properties?.snap_grid && <p className="text-xs text-muted-foreground">{t('Use PDF points from the lower left. For 1:50 enter 50.', 'Nhập tọa độ PDF từ góc dưới trái. Tỉ lệ 1:50 nhập 50.')}</p>}
    {root.properties?.password && <p className="text-xs text-muted-foreground">{t('The password is sent to the server for this operation.', 'Mật khẩu được gửi lên máy chủ cho thao tác này.')}</p>}
    {regional && <RegionField renderPage={renderPage} t={t} pageCount={pageCount}/>}
    {(tool.name.includes('ocr') || tool.name.includes('searchable')) &&
      <p>{t('Review accents and numbers in OCR results.', 'Kiểm tra lại dấu tiếng Việt và chữ số sau khi nhận dạng.')}</p>}
    {fields.filter(field => !extra.includes(field)).map(renderField)}
    {!!extra.length && <details className="space-y-2">
      <summary>{t('More options','Tùy chọn khác')}</summary>
      {extra.map(renderField)}
    </details>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <button type="submit" className={`${primary} w-full`}>{tool.name === 'pdf.encrypt' ? <><Download size={15} />{t('Download encrypted PDF', 'Tải PDF đã mã hóa')}</> : tool.mutating ? <><Eye size={15} />{t('Preview edits', 'Xem trước chỉnh sửa')}</> : <><Play size={15} />{t('Run tool', 'Chạy công cụ')}</>}</button>
  </form>
}
