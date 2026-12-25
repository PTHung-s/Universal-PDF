export const tools = {
  merge: ['Merge / insert PDF', 'Ghép / chèn PDF'],
  split: ['Split to ZIP', 'Tách thành ZIP'],
  extract: ['Extract PDF', 'Trích trang PDF'],
  order: ['Reorder', 'Sắp xếp'],
  duplicate: ['Duplicate', 'Nhân bản'],
  delete: ['Delete', 'Xóa trang'],
  removeBlank: ['Review blank pages', 'Kiểm tra trang trắng'],
  blank: ['Insert blank', 'Chèn trang trắng'],
  replace: ['Replace', 'Thay trang'],
  rotate: ['Rotate', 'Xoay'],
  resize: ['Resize to fit', 'Đổi kích thước'],
  crop: ['Crop', 'Cắt lề'],
  nup: ['N-up', 'Nhiều trang mỗi tờ'],
  poster: ['Poster tiles', 'In áp phích nhiều tờ'],
  booklet: ['Booklet', 'In tập sách'],
  header: ['Header', 'Đầu trang'],
  footer: ['Footer', 'Chân trang'],
  numbers: ['Page numbers', 'Số trang'],
  watermark: ['Watermark', 'Hình mờ'],
  text: ['Text', 'Văn bản'],
  image: ['Image', 'Hình ảnh'],
  link: ['Web link', 'Liên kết web'],
  shape: ['Shape', 'Hình vẽ'],
  metadata: ['Document info', 'Thông tin tài liệu'],
  fill: ['Fill field', 'Điền biểu mẫu'],
  flatten: ['Flatten forms', 'Làm phẳng biểu mẫu'],
} as const
export type Tool = keyof typeof tools
export type Job = {
  op: Tool | 'inspect'
  bytes: Uint8Array
  args: Record<string, string>
  files: File[]
}
export type Info = {
  count: number
  blankPages: number[]
  fields: { name: string; value: string; options?: string[] }[]
  title: string
  author: string
  subject: string
  keywords: string
}
export type Result = { info: Info } | { bytes: Uint8Array; download?: 'zip' | 'pdf' } | { error: string }
