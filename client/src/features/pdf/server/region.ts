export type PreviewPage = { width: number; height: number; data_base64: string; pixels_to_pdf: number[] }
export type Rect = [number, number, number, number]

// Opposite corners suffice for PDF page rotations in multiples of 90 degrees.
export function toPdfBox(page: PreviewPage, rect: Rect): Rect {
  const [a, b, c, d, e, f] = page.pixels_to_pdf
  const point = (x: number, y: number) => [a*x*page.width + c*y*page.height + e, b*x*page.width + d*y*page.height + f]
  const [x, y] = point(rect[0], rect[1])
  const [u, v] = point(rect[2], rect[3])
  return [Math.min(x, u), Math.min(y, v), Math.max(x, u), Math.max(y, v)]
}

// Map a PDF block back onto the responsive image without changing the document.
export function previewBox(page: PreviewPage, box: Rect): Rect | undefined {
  const [a,b,c,d,e,f] = page.pixels_to_pdf
  const det = a*d - b*c
  if (!det || page.width <= 0 || page.height <= 0) return
  const point = (x:number, y:number) => [
    (d*(x-e) - c*(y-f)) / det / page.width,
    (a*(y-f) - b*(x-e)) / det / page.height,
  ]
  const [x,y] = point(box[0], box[1]), [u,v] = point(box[2], box[3])
  const left = Math.max(0, Math.min(x,u)), top = Math.max(0, Math.min(y,v))
  const right = Math.min(1, Math.max(x,u)), bottom = Math.min(1, Math.max(y,v))
  if (right > left && bottom > top) return [left, top, right, bottom]
}
