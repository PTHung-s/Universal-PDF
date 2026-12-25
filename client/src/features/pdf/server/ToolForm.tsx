import { useState } from 'react'
import { ArrowLeft, ChevronRight, Download, Eye, Play, Search } from 'lucide-react'
import { pageList, resolve, title, toolTitle, type Params, type Schema, type Tool, type Translate } from './schema'

export const input = 'block mt-1 w-full min-w-0 rounded-lg border border-input bg-card px-2.5 py-2 text-[13px] font-normal outline-none focus:border-primary focus:ring-2 focus:ring-primary/15'
export const action = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 font-medium text-xs hover:bg-muted disabled:opacity-50'
export const primary = `${action} bg-primary text-primary-foreground hover:bg-primary/90`

const viLabels: Record<string, string> = {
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

function Field({ name, schema, root, required, t }: {
  name: string; schema: Schema; root: Schema; required: boolean; t: Translate
}) {
  const field = resolve(schema, root)
  const label = fieldLabel(name, field, t)
  const value = field.default
  const common = { name, required, className: input, defaultValue: String(value ?? '') }
  const numeric = isNumber(field.type)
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
    const raw = String(data.get(name) ?? '')
    if (!raw) continue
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

export function ToolForm({ tools, pageCount, t, submit, reset }: {
  tools: Tool[]; pageCount: number; t: Translate; submit: (tool: Tool, params: Params) => void; reset: () => void
}) {
  const [query, setQuery] = useState('')
  const [tool, setTool] = useState<Tool>()
  const [error, setError] = useState('')
  const matches = tools.filter(item => `${toolTitle(item.name, t)} ${item.name} ${item.description}`.toLowerCase().includes(query.trim().toLowerCase()))
  if (!tool) return <div>
    <label className="relative block">
      <Search size={15} className="absolute top-2.5 left-2.5 text-muted-foreground" />
      <input className={`${input} pl-8`} type="search" placeholder={t('Search tools', 'Tìm công cụ')}
        aria-label={t('Search tools', 'Tìm công cụ')} value={query} onChange={e => setQuery(e.target.value)} />
    </label>
    <div className="mt-3 divide-y divide-border">
      {!matches.length && <p>{t('No matching tools.', 'Không tìm thấy công cụ.')}</p>}
      {matches.map(item => <button key={item.name} className="flex w-full items-center gap-2 py-3 text-left hover:text-primary" onClick={() => setTool(item)}>
        <span className="min-w-0 flex-1"><span className="font-medium">{toolTitle(item.name, t)}</span>
          <span className="mt-1 block text-xs text-muted-foreground">{item.description === toolTitle(item.name, t) ? item.mutating ? t('Preview before applying', 'Xem trước khi áp dụng') : t('Read only', 'Chỉ đọc') : item.description}</span></span>
        <ChevronRight size={15} />
      </button>)}
    </div>
  </div>
  const root = tool.input_schema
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
    {root.properties?.snap_grid && <p className="text-xs text-muted-foreground">{t('Use PDF points from the lower left, e.g. [[20,30],[80,30]]. For 1:50 enter 50.', 'Nhập tọa độ PDF từ góc dưới trái, ví dụ [[20,30],[80,30]]. Tỉ lệ 1:50 nhập 50.')}</p>}
    {root.properties?.password && <p className="text-xs text-muted-foreground">{t('The password is sent to the server for this operation.', 'Mật khẩu được gửi lên máy chủ cho thao tác này.')}</p>}
    {Object.entries(root.properties ?? {}).map(([key, schema]) => <Field key={key} name={key} schema={schema} root={root} required={!!root.required?.includes(key)} t={t} />)}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <button type="submit" className={`${primary} w-full`}>{tool.name === 'pdf.encrypt' ? <><Download size={15} />{t('Download encrypted PDF', 'Tải PDF đã mã hóa')}</> : tool.mutating ? <><Eye size={15} />{t('Preview edits', 'Xem trước chỉnh sửa')}</> : <><Play size={15} />{t('Run tool', 'Chạy công cụ')}</>}</button>
  </form>
}
