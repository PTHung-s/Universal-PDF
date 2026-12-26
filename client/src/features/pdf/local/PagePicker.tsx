import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, FilePlus2, X } from 'lucide-react'
import type { PageSource } from '../viewer'
import type { Translate } from '../server/schema'
import { pageList } from '../server/schema'

export function Thumbnail({ source, page, large = false }: { source: PageSource; page: number; large?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState('')
  useEffect(() => {
    let live = true
    let current = ''
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || !live) return
      observer.disconnect()
      void source.render(page, large ? 640 : 168).then(blob => {
        if (!live) return
        current = URL.createObjectURL(blob)
        setUrl(current)
      }).catch(() => setUrl(''))
    })
    observer.observe(ref.current!)
    return () => {
      live = false
      observer.disconnect()
      if (current) URL.revokeObjectURL(current)
    }
  }, [source, page, large])
  return <span ref={ref} className="ps-thumbnail">{url && <img draggable={false} src={url} alt="" />}</span>
}

type PickerProps = {
  source: PageSource
  split: boolean
  value: string
  change: (range: string) => void
  t: Translate
}

export function PagePicker({ source, value, change, split, t }: PickerProps) {
  const [start, setStart] = useState(1)
  const end = Math.min(start + 11, source.count)
  let selected: number[] = []
  try {
    const count = Math.min(source.count, 20000)
    if (value === 'odd' || value === 'even') {
      const parity = value === 'odd' ? 1 : 0
      selected = Array.from({length:count}, (_, i)=>i+1).filter(page=>page%2 === parity)
    } else {
      // Keep manual ranges usable even when too large to expand in the picker.
      if (value.length > 2000) throw Error()
      selected = pageList(value, count, '')
    }
  } catch {
    // Preserve advanced expressions, including descending ranges, until explicitly cleared.
    return <button type="button" onClick={() => change('')}>{t('Reset page selection', 'Đặt lại lựa chọn trang')}</button>
  }
  const chosen = new Set(selected)
  function toggle(page: number) {
    const next = chosen.has(page) ? selected.filter(n => n !== page) : [...selected, page]
    change(next.join(','))
  }
  return <details className="ps-picker" open={source.count <= 12}>
    <summary>{t('Select pages', 'Chọn trang')} · {selected.length || (split ? t('One file per page','Mỗi trang một tệp') : t('By range','Theo phạm vi'))}</summary>
    <div className="ps-grid">
      {Array.from({length: end - start + 1}, (_, i) => start + i).map(page =>
        <button key={page} type="button" aria-pressed={chosen.has(page)} onClick={() => toggle(page)}>
          <Thumbnail source={source} page={page}/>{chosen.has(page) && '✓ '}{page}
        </button>)}
    </div>
    {source.count > 12 && <div className="flex items-center justify-between">
      <button type="button" disabled={start === 1} onClick={() => setStart(start - 12)}>{t('Previous','Trước')}</button>
      {start}–{end} / {source.count}
      <button type="button" disabled={end === source.count} onClick={() => setStart(start + 12)}>{t('Next','Sau')}</button>
    </div>}
    {split && !!selected.length && <p>{t('One PDF with these pages','Một PDF gồm các trang')} · {value}</p>}
  </details>
}

export function MergeFiles({ files, change, t }: { files: File[]; change: (files: File[]) => void; t: Translate }) {
  const [over, setOver] = useState(false)
  function move(from: number, to: number) {
    if (!Number.isInteger(from) || !files[from] || !files[to]) return
    const copy = files.slice()
    copy.splice(to, 0, ...copy.splice(from, 1))
    change(copy)
  }
  return <div className="space-y-2">
    <label className="ps-add" data-drag={over} onDragOver={event => {
      event.preventDefault()
      setOver(true)
    }} onDragLeave={() => setOver(false)} onDrop={event => {
      event.preventDefault()
      setOver(false)
      change([...files, ...Array.from(event.dataTransfer.files)])
    }}>
      <FilePlus2 size={18}/>{t('Add or drop PDFs', 'Thêm hoặc thả tệp PDF')}
      <input type="file" className="sr-only" multiple accept="application/pdf,.pdf" required={!files.length}
        onChange={event => {
          change([...files, ...Array.from(event.target.files ?? [])])
          event.target.value = ''
        }}/>
    </label>
    {files.map((file, index) => <div key={index} className="ps-file-row" draggable
      onDragStart={event => event.dataTransfer.setData('application/x-merge-index', String(index))}
      onDragOver={event => event.preventDefault()} onDrop={event => {
        event.preventDefault()
        const from = event.dataTransfer.getData('application/x-merge-index')
        if (from) move(Number(from), index)
      }}>
      <span title={file.name}>{index + 1}. {file.name}</span>
      <button type="button" title={t('Move up','Di chuyển lên')} disabled={!index} onClick={() => move(index,index-1)}><ArrowUp/></button>
      <button type="button" title={t('Move down','Di chuyển xuống')} disabled={index===files.length-1} onClick={() => move(index,index+1)}><ArrowDown/></button>
      <button type="button" title={t('Remove','Bỏ tệp')} onClick={() => change(files.filter((_,i) => i !== index))}><X/></button>
    </div>)}
  </div>
}
