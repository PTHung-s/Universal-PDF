import { useRef, useState } from 'react'
import type { PageSource } from '../viewer'
import type { Translate } from '../server/schema'
import { Thumbnail } from './PagePicker'

type Props = { source: PageSource; page: number; op: string; t: Translate; mark: {text:string; size:number; opacity:number; color:string} }
const corners = ['nw','ne','sw','se']

export function Placement({ source, page, op, t, mark }: Props) {
  const { width, height } = source.size(page)
  const [margins, setMargins] = useState({left: 12, top: 12, right: 12, bottom: 12})
  const [point, setPoint] = useState({x:36, y:36})
  const [position, setPosition] = useState('center')
  const [angle, setAngle] = useState(0)
  const surface = useRef<HTMLDivElement>(null)
  const drag = useRef('')
  const percent = (v: number, total: number) => 100 * v / total + '%'
  const crop = op === 'crop'
  const watermark = op === 'watermark'
  const labels = {left:t('Left','Trái'), right:t('Right','Phải'), top:t('Top','Trên'), bottom:t('Bottom','Dưới')}
  function place(event: React.PointerEvent) {
    const box = surface.current!.getBoundingClientRect()
    const x = Math.round(width * (event.clientX - box.left) / box.width)
    const y = Math.round(height * (event.clientY - box.top) / box.height)
    const clamp = (n: number, max: number) => Math.max(0, Math.min(n, Math.floor(max)))
    if (!crop) return setPoint({x:clamp(x,width), y:clamp(height-y,height)})
    const corner = drag.current
    const { left, top, right, bottom } = margins
    setMargins({
      left: corner.includes('w') ? clamp(x,width-right-1) : left,
      right: corner.includes('e') ? clamp(width-x,width-left-1) : right,
      top: corner.includes('n') ? clamp(y,height-bottom-1) : top,
      bottom: corner.includes('s') ? clamp(height-y,height-top-1) : bottom,
    })
  }
  const inset = [percent(margins.top,height),percent(margins.right,width),percent(margins.bottom,height),percent(margins.left,width)].join(' ')
  return <div className="space-y-2">
    <p>{t('Preview page','Xem trước trang')} {page} · {crop ? t('Drag corners','Kéo các góc') : watermark ? t('Approximate position','Vị trí dự kiến') : t('Tap to position','Chạm để đặt vị trí')}</p>
    <div className="ps-placement" ref={surface} style={{aspectRatio:width/height, width:Math.min(280,254*width/height)}}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0 || watermark) return
        drag.current = (event.target as HTMLElement).dataset.corner ?? ''
        if (crop && !drag.current) return
        event.currentTarget.setPointerCapture(event.pointerId)
        place(event)
      }}
      onPointerMove={event => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) place(event)
      }}>
      <Thumbnail key={page} source={source} page={page} large/>
      {crop ? <div className="ps-crop" style={{inset}}>
        {corners.map(corner => <span key={corner} data-corner={corner}/>)}
      </div> : watermark ? <span className="ps-mark" style={{
        fontSize: mark.size * Math.min(280 / width,254 / height),
        color: mark.color, opacity: mark.opacity / 100,
        top: position === 'top' ? '25%' : position === 'bottom' ? '75%' : '50%',
        transform: 'translate(-50%,-50%) rotate(' + -angle + 'deg)',
      }}>{mark.text.replaceAll('{page}',String(page)).replaceAll('{total}',String(source.count)) || 'PDF'}</span> : <span className="ps-point" style={{left:percent(point.x,width), bottom:percent(point.y,height)}}/>}
    </div>
    {watermark ? <>
      <label>{t('Position','Vị trí')}
        <select className="block w-full border px-2" name="position" value={position} onChange={e=>setPosition(e.target.value)}>
          <option value="top">{t('Top','Trên')}</option>
          <option value="center">{t('Center','Giữa')}</option>
          <option value="bottom">{t('Bottom','Dưới')}</option>
        </select>
      </label>
      <label>{t('Angle','Góc xoay')} · {angle}°
        <input className="block w-full" type="range" name="angle" min="-90" max="90" step="5" value={angle} onChange={e=>setAngle(+e.target.value)}/>
      </label>
    </> : <details>
      <summary>{t('Fine tune (pt)','Tinh chỉnh (pt)')}</summary>
      <div className="grid grid-cols-2 gap-2">
        {crop ? (Object.keys(labels) as (keyof typeof labels)[]).map(key =>
          <label key={key}>{labels[key]}<input className="block w-full border px-2" type="number" min="0" step="any" name={key} value={margins[key]}
            onChange={e=>setMargins({...margins,[key]:Number(e.target.value)})}/></label>)
          : (['x','y'] as const).map(key => <label key={key}>{key.toUpperCase()}
            <input className="block w-full border px-2" type="number" min="0" step="any" name={key} value={point[key]}
              onChange={e=>setPoint({...point,[key]:Number(e.target.value)})}/></label>)}
      </div>
    </details>}
  </div>
}
