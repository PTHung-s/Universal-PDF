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
