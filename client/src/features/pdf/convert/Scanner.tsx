import { useRef, useState } from 'react'
import { Camera, ImagePlus, Plus, Trash2, Undo2, X } from 'lucide-react'
import { frame, rectify, type Point, type Tone } from './scan'

type Props = {
  files: File[]; setFiles: (files:File[])=>void
  t: (en:string,vi:string)=>string
  run: (action:()=>Promise<void>)=>Promise<void>
  pending: boolean; setPending: (pending:boolean)=>void
}
const control = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-3 py-2 hover:bg-muted'

export function Scanner({files,setFiles,t,run,pending,setPending}:Props) {
  const camera=useRef<HTMLInputElement>(null), album=useRef<HTMLInputElement>(null)
  const source=useRef<HTMLCanvasElement>(null)
  const [points,setPoints]=useState<Point[]>([])
  const [{w,h},setBounds]=useState({w:1,h:1})
  const [tone,setTone]=useState<Tone>('color')
  const labels=[t('Top left','Trên trái'),t('Top right','Trên phải'),t('Bottom right','Dưới phải'),t('Bottom left','Dưới trái')]
  function take(input:HTMLInputElement) {
    const file=input.files?.[0]
    input.value=''
    if(!file) return
    void run(async()=>{
      if(file.size>24*1024*1024) throw Error('limit')
      if(!['image/png','image/jpeg','image/webp'].includes(file.type)) throw Error('photo')
      const bitmap=await createImageBitmap(file,{imageOrientation:'from-image'}).catch(()=>{throw Error('photo')})
      try {
        if(bitmap.width*bitmap.height>32000000 || Math.min(bitmap.width,bitmap.height)<16) throw Error('limit')
        const canvas=source.current
        if(!canvas) return
        const ratio=Math.min(1,2400/Math.max(bitmap.width,bitmap.height))
        canvas.width=Math.round(bitmap.width*ratio); canvas.height=Math.round(bitmap.height*ratio)
        if(Math.min(canvas.width,canvas.height)<2) throw Error('limit')
        const ctx=canvas.getContext('2d',{alpha:false})
        if(!ctx) throw Error('limit')
        ctx.fillStyle='#fff'; ctx.fillRect(0,0,canvas.width,canvas.height)
        ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
        setBounds({w:canvas.width-1,h:canvas.height-1})
        setPoints(frame(canvas.width,canvas.height)); setPending(true)
      } finally {bitmap.close()}
    })
  }
  function clear() {
    if(source.current) source.current.width=0
    setPoints([]); setPending(false)
  }
  function add() {
    void run(async()=>{
      const canvas=source.current!, ctx=canvas.getContext('2d')!
      const {width:w,height:h}=canvas
      const {pixels,width,height}=rectify(ctx.getImageData(0,0,w,h).data,w,h,points,tone)
      const output=document.createElement('canvas')
      output.width=width; output.height=height
      try {
        const dest=output.getContext('2d')
        if(!dest) throw Error('limit')
        dest.putImageData(new ImageData(pixels,width,height),0,0)
        const blob=await new Promise<Blob>((resolve,reject)=>output.toBlob(b=>b?resolve(b):reject(Error('encode')),'image/jpeg',.95))
        if(files.length>=30 || files.reduce((sum,f)=>sum+f.size,blob.size)>64*1024*1024) throw Error('limit')
        setFiles([...files,new File([blob],`Scan-${files.length+1}.jpg`,{type:'image/jpeg'})])
        clear()
      } finally {output.width=0}
    })
  }
  function move(index:number,x:number,y:number) {
    setPoints(old=>old.map((p,i)=>i===index?{x:Math.min(w,Math.max(0,x)),y:Math.min(h,Math.max(0,y))}:p))
  }
  return <>
    <input hidden ref={camera} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={e=>take(e.currentTarget)}/>
    <input hidden ref={album} type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>take(e.currentTarget)}/>
    {!pending && files.length<30 && <div className="grid grid-cols-2 gap-2">
      <button type="button" className={control} onClick={()=>camera.current?.click()}><Camera size={17}/>{t('Camera','Chụp ảnh')}</button>
      <button type="button" className={control} onClick={()=>album.current?.click()}><ImagePlus size={17}/>{t('Photo','Chọn ảnh')}</button>
    </div>}
    <div hidden={!pending} className="p-4">
      <div className="relative mx-auto max-w-full" style={{width:`${45*(w+1)/(h+1)}dvh`}}>
        <canvas ref={source} className="block h-auto w-full"/>
        {pending && <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
          <polygon points={points.map(p=>`${p.x},${p.y}`).join(' ')} fill="var(--primary)" fillOpacity=".1" stroke="var(--primary)" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
        </svg>}
        {points.map(({x,y},i)=><button type="button" key={i} aria-label={labels[i]} title={labels[i]}
          className="absolute grid size-9 -translate-x-1/2 -translate-y-1/2 touch-none place-items-center rounded-full"
          style={{left:`${100*x/w}%`,top:`${100*y/h}%`}}
          onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={e=>{
            if(!e.currentTarget.hasPointerCapture(e.pointerId)) return
            const r=source.current!.getBoundingClientRect()
            move(i,(e.clientX-r.left)*w/r.width,(e.clientY-r.top)*h/r.height)
          }} onKeyDown={e=>{
            if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) return
            e.preventDefault(); const step=e.shiftKey?10:1
            move(i,x+(e.key==='ArrowRight'?step:e.key==='ArrowLeft'?-step:0),y+(e.key==='ArrowDown'?step:e.key==='ArrowUp'?-step:0))
          }}><span className="size-5 rounded-full border-2 border-white bg-primary shadow"/></button>)}
      </div>
    </div>
    {pending && <>
      <p className="text-xs text-muted-foreground">{t('Drag corners or use arrow keys.','Kéo bốn góc hoặc dùng phím mũi tên.')}</p>
      <div className="flex flex-wrap gap-2">
        <select aria-label={t('Filter','Bộ lọc')} className="min-w-0 flex-1 rounded-lg border px-2" value={tone} onChange={e=>setTone(e.target.value as Tone)}>
          <option value="color">{t('Color','Màu')}</option><option value="gray">{t('Grayscale','Thang xám')}</option><option value="paper">{t('Contrast','Tăng tương phản')}</option>
        </select>
        <button className={control} onClick={()=>setPoints(frame(w+1,h+1))} type="button" title={t('Reset','Đặt lại')}><Undo2 size={15}/></button>
        <button className={control} onClick={clear} type="button" title={t('Discard photo','Bỏ ảnh')}><X size={15}/></button>
        <button className={control} onClick={add} type="button"><Plus size={15}/>{t('Add page','Thêm trang')}</button>
      </div>
    </>}
    {files.length>0 && <div className="flex items-center justify-between"><span role="status">{files.length}/30 {t('pages','trang')}</span>
      <button className={control} type="button" onClick={()=>setFiles(files.slice(0,-1))}><Trash2 size={15}/>{t('Remove last','Xóa trang cuối')}</button></div>}
  </>
}
