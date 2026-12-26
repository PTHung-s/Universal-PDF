import { useRef, type PointerEvent } from 'react'
import type { PreviewPage, Rect } from './region'
import type { Translate } from './schema'

export function RegionPicker({ page, rect, change, t, hint }: {
  page: PreviewPage; rect: Rect; change: (rect: Rect) => void; t: Translate; hint?: string
}) {
  const drag = useRef<[number, number] | null>(null)
  function point(e: PointerEvent<HTMLDivElement>): [number, number] {
    const r = e.currentTarget.getBoundingClientRect()
    const clamp = (x: number) => Math.max(0, Math.min(1, x))
    return [clamp((e.clientX-r.left)/r.width), clamp((e.clientY-r.top)/r.height)]
  }
  const labels = [t('Left','Trái'), t('Top','Trên'), t('Right','Phải'), t('Bottom','Dưới')]
  return <div className="space-y-2 text-xs">
    <p>{hint ?? t('Drag around entire text blocks. Only enclosed blocks are sent. Edits are limited to highlights.', 'Kéo để khoanh trọn các khối chữ. AI chỉ nhận các khối nằm trong vùng và chỉ có thể đề xuất tô sáng.')}</p>
    <div className="relative touch-none select-none overflow-hidden cursor-crosshair" style={{aspectRatio:`${page.width}/${page.height}`}}
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = point(e)
      }} onLostPointerCapture={e => { if (e.isPrimary) drag.current = null }}
      onPointerMove={e => {
        if (!e.isPrimary || !drag.current) return
        const [x,y] = drag.current, [u,v] = point(e)
        change([Math.min(x,u),Math.min(y,v),Math.max(x,u),Math.max(y,v)])
      }}>
      <img alt={t('Page preview','Xem trước trang')} draggable={false} className="block w-full" src={`data:image/png;base64,${page.data_base64}`} />
      <div className="pointer-events-none absolute border-2 border-primary bg-primary/10" style={{left:`${100*rect[0]}%`,top:`${100*rect[1]}%`,width:`${100*(rect[2]-rect[0])}%`,height:`${100*(rect[3]-rect[1])}%`,boxShadow:'0 0 0 100vmax #0f172a55'}} />
    </div>
    <div className="grid grid-cols-2 gap-2">{labels.map((label,i) => <label key={label}>{label} {Math.round(rect[i]*100)}%
      <input className="block w-full" type="range" min={0} max={100} value={Math.round(rect[i]*100)} onChange={e => {
        const next: Rect = [...rect]
        next[i] = Number(e.target.value)/100
        if (next[0]<next[2] && next[1]<next[3]) change(next)
      }} />
    </label>)}</div>
  </div>
}
