export type Comparison = {
  from: number; to: number; page: number; status: 'changed' | 'unchanged' | 'added' | 'removed'
  text_changed?: boolean; geometry_changed?: boolean; changed_pixels?: number; pixel_count?: number
  diff?: { data_base64: string }
}

type Translate = (en: string, vi: string) => string
export const maxComparisonPages = 12
const maxPreviewBytes = 16 * 1024 * 1024

export function comparisonPages(input: string): number[] {
  const pages = new Set<number>()
  for (const part of input.split(',')) {
    const match = /^([1-9]\d{0,3})(?:\s*-\s*([1-9]\d{0,3}))?$/.exec(part.trim())
    if (!match) return []
    const start = Number(match[1]), end = Number(match[2] ?? start)
    if (start > end || end > 1500) return []
    for (let page = start; page <= end; page++) {
      pages.add(page)
      if (pages.size > maxComparisonPages) return []
    }
  }
  return [...pages]
}

export async function comparePages(pages: number[], signal: AbortSignal, t: Translate,
  request: (page: number, index: number) => Promise<Comparison>) {
  if (!pages.length || pages.length > maxComparisonPages) throw new RangeError(t('Invalid page selection.', 'Trang đã chọn không hợp lệ.'))
  const results: Comparison[] = []
  let bytes = 0
  for (const page of pages) {
    signal.throwIfAborted()
    const result = await request(page, results.length)
    signal.throwIfAborted()
    if (result.page !== page) throw new Error(t('Unexpected page in comparison.', 'Kết quả so sánh sai trang.'))
    bytes += result.diff?.data_base64.length ?? 0
    if (bytes > maxPreviewBytes) throw new Error(t('Previews exceed 16 MiB. Select fewer pages.', 'Ảnh xem trước vượt 16 MiB. Hãy chọn ít trang hơn.'))
    results.push(result)
  }
  return results
}

export function comparisonStatus(status: Comparison['status'], t: Translate) {
  return {changed:t('Changed','Đã thay đổi'), unchanged:t('Unchanged','Không đổi'), added:t('Page added','Đã thêm trang'), removed:t('Page removed','Đã xóa trang')}[status]
}

export function comparisonReport(input: Comparison | Comparison[], name: string, lang: 'vi' | 'en') {
  const pages = Array.isArray(input) ? input : [input]
  const first = pages[0]
  const t: Translate = (en, vi) => lang === 'vi' ? vi : en
  const escape = (text: string) => text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  const title = t('Revision comparison','So sánh phiên bản')
  const change = (b?: boolean) => b === undefined ? '—' : comparisonStatus(b ? 'changed' : 'unchanged', t)
  const changed = pages.filter(c => c.status !== 'unchanged').length
  const summary = pages.length > 1 ? `<p>${t('Pages with differences', 'Số trang khác nhau')} · ${changed} / ${pages.length}</p>` : ''
  const sections = pages.map(c => {
    const pixels = c.pixel_count && c.changed_pixels !== undefined ? `${c.changed_pixels} / ${c.pixel_count} (${(100*c.changed_pixels/c.pixel_count).toFixed(2)}%)` : '—'
    const png = c.diff?.data_base64
    const image = png && /^[A-Za-z0-9+/]+={0,2}$/.test(png) ? `<figure><img alt="${title}" src="data:image/png;base64,${png}"><figcaption>${t('Changed pixels appear in red on the newer page.', 'Các điểm ảnh thay đổi được tô đỏ trên trang mới.')}</figcaption></figure>` : ''
    return `<section><h2>${t('Page','Trang')} ${c.page} · ${comparisonStatus(c.status, t)}</h2>
<dl><dt>${t('Extracted text','Văn bản trích xuất')}</dt><dd>${change(c.text_changed)}</dd><dt>${t('Page geometry','Hình học trang')}</dt><dd>${change(c.geometry_changed)}</dd><dt>${t('Changed pixels','Điểm ảnh thay đổi')}</dt><dd>${pixels}</dd></dl>${image}</section>`
  }).join('')
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>@page{size:A4;margin:14mm}body{font:14px/1.5 system-ui;color:#19223c;margin:auto;padding:1rem;max-width:840px;overflow-wrap:anywhere}header{border-bottom:2px solid #3851b5}h1{margin:0;font-size:23px}h2{font-size:17px}small{color:#3851b5;font-weight:bold}dl{display:grid;grid-template-columns:auto 1fr}dd{font-weight:bold}figure{text-align:center;margin:0}img{max-width:100%;max-height:155mm;border:1px solid #ccd3e0}figcaption,footer{color:#525e70;font-size:12px}@media print{body{padding:0}section+section{break-before:page}figure{break-inside:avoid}}</style>
<header><small>UNIVERSAL PDF · v${first.from} → v${first.to}</small><h1>${title}</h1><p>${escape(name)}</p>${summary}</header>
${sections}
<footer>${t('Pages are matched by number. Insertions may shift content between pages.', 'So sánh theo số trang. Việc chèn trang có thể làm nội dung lệch sang trang khác.')}</footer></html>`
}
