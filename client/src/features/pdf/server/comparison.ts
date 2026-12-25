export type Comparison = {
  from: number; to: number; page: number; status: 'changed' | 'unchanged' | 'added' | 'removed'
  text_changed?: boolean; geometry_changed?: boolean; changed_pixels?: number; pixel_count?: number
  diff?: { data_base64: string }
}

export function comparisonReport(c: Comparison, name: string, lang: 'vi' | 'en') {
  const t = (en: string, vi: string) => lang === 'vi' ? vi : en
  const escape = (text: string) => text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  const title = t('Revision comparison','So sánh phiên bản')
  const change = (b?: boolean) => b === undefined ? '—' : b ? t('Changed','Đã thay đổi') : t('Unchanged','Không đổi')
  const status = {changed:change(true),unchanged:change(false),added:t('Page added','Đã thêm trang'),removed:t('Page removed','Đã xóa trang')}[c.status]
  const pixels = c.pixel_count && c.changed_pixels !== undefined ? `${c.changed_pixels} / ${c.pixel_count} (${(100*c.changed_pixels/c.pixel_count).toFixed(2)}%)` : '—'
  const png = c.diff?.data_base64
  const image = png && /^[A-Za-z0-9+/]+={0,2}$/.test(png) ? `<figure><img alt="${title}" src="data:image/png;base64,${png}"><figcaption>${t('Changed pixels appear in red on the newer page.', 'Các điểm ảnh thay đổi được tô đỏ trên trang mới.')}</figcaption></figure>` : ''
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>@page{size:A4;margin:14mm}body{font:14px/1.5 system-ui;color:#19223c;margin:auto;padding:1rem;max-width:840px;overflow-wrap:anywhere}header{border-bottom:2px solid #3851b5}h1{margin:0;font-size:23px}small{color:#3851b5;font-weight:bold}dl{display:grid;grid-template-columns:auto 1fr}dd{font-weight:bold}figure{text-align:center;margin:0}img{max-width:100%;max-height:165mm;border:1px solid #ccd3e0}figcaption,footer{color:#525e70;font-size:12px}</style>
<header><small>UNIVERSAL PDF · v${c.from} → v${c.to}</small><h1>${title}</h1><p>${escape(name)} · ${t('Page','Trang')} ${c.page} · ${status}</p></header>
<dl><dt>${t('Extracted text','Văn bản trích xuất')}</dt><dd>${change(c.text_changed)}</dd><dt>${t('Page geometry','Hình học trang')}</dt><dd>${change(c.geometry_changed)}</dd><dt>${t('Changed pixels','Điểm ảnh thay đổi')}</dt><dd>${pixels}</dd></dl>${image}
<footer>${t('Only this page number was compared. Insertions may shift content between pages.', 'Chỉ so sánh cùng số trang ở hai phiên bản. Việc chèn trang có thể làm nội dung lệch sang trang khác.')}</footer></html>`
}
