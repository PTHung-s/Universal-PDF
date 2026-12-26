export type Params = Record<string, unknown>
export type Translate = (en: string, vi: string) => string
export type Command = { operation: string; params: Params }
export type Tool = {
  name: string
  description: string
  input_schema: Schema
  mutating: boolean
}
export type Schema = {
  $defs?: Record<string, Schema>
  $ref?: string
  type?: string
  title?: string
  description?: string
  anyOf?: Schema[]
  enum?: (string | number)[]
  default?: unknown
  properties?: Record<string, Schema>
  required?: string[]
  items?: Schema
  prefixItems?: Schema[]
  minItems?: number
  maxItems?: number
  minimum?: number
  maximum?: number
  minLength?: number
  maxLength?: number
}

export function resolve(schema: Schema, root: Schema): Schema {
  const variant = schema.anyOf?.find(option => option.type !== 'null') ?? schema
  const ref = variant.$ref?.split('/').pop()
  return { ...(ref && root.$defs?.[ref]), ...variant, ...schema }
}

export function title(key: string) {
  const value = key.replace(/^pdf[._]/, '').replace(/[._-]+/g, ' ')
  return value.charAt(0).toUpperCase() + value.slice(1)
}

// Page numbers stay one-based throughout, including citations and tool arguments.
export function pageList(input: string, lastPage: number, message: string) {
  if (!input.trim()) return []
  const pages = new Set<number>()
  for (const part of input.split(',')) {
    const match = /^\s*(\d+)(?:\s*[-–]\s*(\d+))?\s*$/.exec(part)
    if (!match) throw new Error(message)
    const first = Number(match[1])
    const end = Number(match[2] ?? match[1])
    if (first < 1 || end > lastPage || end < first) throw new Error(message)
    for (let page = first; page <= end; page++) pages.add(page)
  }
  return Array.from(pages)
}

export function saveFile(blob: Blob, name: string) {
  const anchor = document.createElement('a')
  anchor.download = name
  anchor.href = URL.createObjectURL(blob)
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(anchor.href), 30_000)
}

const viNames: Record<string, string> = {
  export_form_data: 'Xuất dữ liệu biểu mẫu', import_form_data: 'Nhập dữ liệu biểu mẫu', set_tab_order: 'Đặt thứ tự phím Tab',
  measure: 'Đo khoảng cách, chu vi hoặc diện tích', mark_measurement: 'Ghi số đo lên trang',
  review_summary: 'Tổng hợp nhận xét', reply_annotation: 'Trả lời nhận xét',
  set_review_status: 'Đặt trạng thái duyệt', lock_annotation: 'Khóa chú thích',
  list_attachments: 'Kiểm tra tệp đính kèm', audit_hidden_content: 'Kiểm tra nội dung ẩn',
  audit_accessibility: 'Kiểm tra khả năng tiếp cận', audit_space_usage: 'Phân tích dung lượng',
  undo: 'Hoàn tác bản đã lưu', redo: 'Làm lại bản đã lưu', restore_version: 'Khôi phục phiên bản', to_rtf: 'Xuất RTF',
  export: 'Xuất sang định dạng khác', to_docx: 'Xuất Word', to_pptx: 'Xuất PowerPoint', to_html: 'Xuất HTML', to_epub: 'Xuất EPUB',
  repair_accessibility: 'Sửa thông tin hỗ trợ tiếp cận', set_bookmarks: 'Thay mục lục', set_page_labels: 'Đặt nhãn trang',
  list_elements: 'Liệt kê ảnh có thể sửa', move_element: 'Di chuyển ảnh', resize_element: 'Đổi kích thước ảnh', remove_content: 'Gỡ ảnh khỏi trang',
  add_form_field: 'Thêm trường biểu mẫu', reset_form: 'Đặt lại biểu mẫu', delete_form_field: 'Xóa trường biểu mẫu',
  create: 'Tạo tài liệu', add_page: 'Thêm trang', delete_pages: 'Xóa trang', duplicate_pages: 'Nhân bản trang',
  reorder_pages: 'Sắp xếp trang', extract_pages: 'Trích xuất trang', split: 'Tách trang', rotate_pages: 'Xoay trang',
  crop_pages: 'Cắt trang', resize_pages: 'Đổi kích thước trang', merge: 'Ghép PDF', highlight: 'Tô sáng',
  add_annotation: 'Thêm chú thích', update_annotation: 'Sửa chú thích', delete_annotation: 'Xóa chú thích',
  fill_form: 'Điền biểu mẫu', flatten_form: 'Cố định biểu mẫu', redact: 'Xóa nội dung nhạy cảm', sanitize: 'Làm sạch PDF',
  remove_metadata: 'Xóa siêu dữ liệu', encrypt: 'Mã hóa PDF', decrypt: 'Giải mã PDF', compress: 'Nén PDF',
  optimize: 'Tối ưu PDF', linearize: 'Tối ưu để xem trên web', repair: 'Sửa PDF', get_info: 'Thông tin tài liệu',
  get_page_count: 'Đếm số trang', get_outline: 'Đọc mục lục', get_metadata: 'Đọc siêu dữ liệu', read: 'Đọc tài liệu',
  read_page: 'Đọc trang', read_range: 'Đọc nhiều trang', read_region: 'Đọc vùng', search: 'Tìm kiếm',
  get_layout: 'Đọc bố cục', get_text_blocks: 'Đọc khối văn bản', get_fonts: 'Liệt kê phông chữ',
  get_annotations: 'Liệt kê chú thích', get_forms: 'Liệt kê biểu mẫu', extract_tables: 'Trích xuất bảng',
  extract_images: 'Trích xuất ảnh', extract_formulas: 'Trích xuất công thức', extract_links: 'Trích xuất liên kết',
  render_page: 'Xuất ảnh trang', render_region: 'Xuất ảnh vùng', to_markdown: 'Chuyển sang Markdown',
  to_json: 'Chuyển sang JSON', validate: 'Kiểm tra PDF', compare_versions: 'So sánh phiên bản',
  visual_diff: 'So sánh hình ảnh', inspect_changes: 'Kiểm tra thay đổi', check_overflow: 'Kiểm tra tràn nội dung',
  check_missing_fonts: 'Kiểm tra phông chữ thiếu', check_rendering: 'Kiểm tra hiển thị',
  verify_redaction: 'Kiểm tra nội dung còn sót', verify_text: 'Xác minh văn bản', insert_text: 'Chèn văn bản',
  insert_image: 'Chèn ảnh', insert_link: 'Chèn liên kết', add_watermark: 'Thêm hình mờ', add_page_numbers: 'Đánh số trang',
  replace_text: 'Thay thế văn bản', transform_content: 'Biến đổi nội dung', extract_complex: 'Trích xuất bố cục phức tạp',
  ocr: 'Nhận dạng văn bản (OCR)', make_searchable: 'Tạo lớp văn bản OCR', sync: 'Đồng bộ', upload: 'Tải lên',
  validate_pdfa: 'Kiểm tra PDF/A', convert_pdfa: 'Chuyển đổi sang PDF/A',
  verify_signatures: 'Kiểm tra tính toàn vẹn chữ ký số',
  extract_docling: 'Đọc bố cục bằng Docling', extract_odl: 'Trích xuất bằng OpenDataLoader',
  ocr_pages: 'Xem kết quả OCR nhiều trang', make_searchable_pages: 'Tạo lớp văn bản OCR nhiều trang',
}

export function toolTitle(key: string, t: Translate) {
  const name = key.replace(/^pdf\./, '')
  const english: Record<string,string> = {
    ocr: 'Recognize text (OCR)', ocr_pages: 'Recognize multiple pages (OCR)',
    make_searchable: 'Make page searchable', make_searchable_pages: 'Make pages searchable',
    verify_signatures: 'Verify digital signatures', validate_pdfa: 'Check PDF/A', convert_pdfa: 'Convert to PDF/A',
    to_docx: 'Export to Word', to_pptx: 'Export to PowerPoint',
  }
  return t(english[name] || title(key), viNames[name] || title(key))
}
