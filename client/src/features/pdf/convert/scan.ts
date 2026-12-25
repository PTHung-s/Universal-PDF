// Clockwise source pixel centres, starting at the top left.
export type Point = {x:number; y:number}
export type Tone = 'color' | 'gray' | 'paper'
export function frame(width:number,height:number):Point[] {
  return [{x:0,y:0},{x:width-1,y:0},{x:width-1,y:height-1},{x:0,y:height-1}]
}

export function rectify(data:Uint8ClampedArray, w:number, h:number, corners:Point[], tone:Tone) {
  if (!Number.isInteger(w) || !Number.isInteger(h) || Math.min(w,h)<2 || Math.max(w,h)>2400 || data.length!==4*w*h) throw Error('limit')
  if (corners.length!==4 || corners.some(({x,y})=>!(x>=0 && x<w && y>=0 && y<h))) throw Error('corners')
  for(let i=0;i<4;i++) {
    const p=corners[i], q=corners[(i+1)%4], r=corners[(i+2)%4]
    if ((q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x)<.002*w*h) throw Error('corners')
  }
  const [a,b,c,d]=corners
  const length=(p:Point,q:Point)=>Math.hypot(p.x-q.x,p.y-q.y)
  const width=Math.min(2400,1+Math.round(Math.max(length(a,b),length(c,d))))
  const height=Math.min(2400,1+Math.round(Math.max(length(a,d),length(b,c))))
  if (Math.min(width,height)<2) throw Error('corners')
  // Inverse projective map from the unit rectangle into the photographed sheet.
  const dx=b.x-c.x, ex=d.x-c.x, dy=b.y-c.y, ey=d.y-c.y
  const sx=a.x-b.x+c.x-d.x, sy=a.y-b.y+c.y-d.y, det=dx*ey-ex*dy
  const g=(sx*ey-ex*sy)/det, k=(dx*sy-sx*dy)/det
  const ux=b.x*(1+g)-a.x, uy=b.y*(1+g)-a.y, vx=d.x*(1+k)-a.x, vy=d.y*(1+k)-a.y
  const pixels=new Uint8ClampedArray(width*height*4)
  for (let j=0,n=0;j<height;j++) {
    const v=j/(height-1)
    for(let i=0;i<width;i++,n+=4) {
      const u=i/(width-1), z=1+g*u+k*v
      const x=Math.max(0,Math.min(w-1,(a.x+ux*u+vx*v)/z))
      const y=Math.max(0,Math.min(h-1,(a.y+uy*u+vy*v)/z))
      const left=Math.min(w-2,Math.floor(x)), top=Math.min(h-2,Math.floor(y))
      const tx=x-left, ty=y-top, base=4*(top*w+left)
      for(let ch=0;ch<3;ch++) {
        const m=base+ch, l=m+4*w
        pixels[n+ch]=(1-ty)*((1-tx)*data[m]+tx*data[m+4])+ty*((1-tx)*data[l]+tx*data[l+4])
      }
      if (tone!=='color') {
        const gray=.299*pixels[n]+.587*pixels[n+1]+.114*pixels[n+2]
        pixels[n]=pixels[n+1]=pixels[n+2]=tone==='gray'?gray:(gray-120)*1.6+135
      }
      pixels[n+3]=255
    }
  }
  return {pixels,width,height}
}
