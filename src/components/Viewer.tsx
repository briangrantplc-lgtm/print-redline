import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import * as pdfjs from 'pdfjs-dist'
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist'
import { supabase } from '../lib/supabase'
import { useRedlines } from '../lib/sync'
import type { Job, Print, Pt, Redline, Tool } from '../lib/types'
import Shape from './Shape'

const TOOLS: { id: Tool; label: string; icon: string }[] = [
  { id: 'pan', label: 'Move / select', icon: '✋' },
  { id: 'pen', label: 'Pen', icon: '✏️' },
  { id: 'line', label: 'Line', icon: '╱' },
  { id: 'arrow', label: 'Arrow', icon: '↗' },
  { id: 'cloud', label: 'Cloud', icon: '☁' },
  { id: 'strike', label: 'Strike out', icon: '⨯' },
  { id: 'text', label: 'Text', icon: 'T' },
]
const COLORS = ['#e00000', '#00a000', '#0050e0']
const BASE_PIXELS = 6_000_000
const MAX_ZOOM = 12

type Draft = Omit<Redline, 'id' | 'print_id'> | null

export default function Viewer({ print, job, me, onBack }: {
  print: Print; job: Job; me: { id: string; name: string }; onBack: () => void
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [pageNo, setPageNo] = useState(1)
  const [page, setPage] = useState<PDFPageProxy | null>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [zoom, setZoom] = useState(1)
  const [tool, setTool] = useState<Tool>(() => (window.matchMedia('(pointer: coarse)').matches ? 'pan' : 'pen'))
  const [color, setColor] = useState(COLORS[0])
  const [draft, setDraft] = useState<Draft>(null)
  const [textAt, setTextAt] = useState<Pt | null>(null)
  const [textVal, setTextVal] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [mine, setMine] = useState<Redline[]>([])

  const stage = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const baseCv = useRef<HTMLCanvasElement>(null)
  const detailCv = useRef<HTMLCanvasElement>(null)
  const detailTask = useRef<RenderTask | null>(null)
  const pendingScroll = useRef<{ x: number; y: number } | null>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ dist: number; zoom: number; px: number; py: number } | null>(null)
  const panLast = useRef<{ x: number; y: number } | null>(null)

  const { redlines, add, remove, pending } = useRedlines(print.id, me)

  // Load the PDF (cached for offline use).
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const cache = 'caches' in window ? await caches.open('prints') : null
        const key = `/print-cache/${print.id}`
        let buf: ArrayBuffer | null = null
        const hit = await cache?.match(key)
        if (hit) buf = await hit.arrayBuffer()
        else {
          const { data, error } = await supabase.storage.from('prints').download(print.storage_path)
          if (error) throw error
          buf = await data.arrayBuffer()
          await cache?.put(key, new Response(buf.slice(0), { headers: { 'content-type': 'application/pdf' } }))
        }
        const d = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise
        if (alive) setDoc(d)
      } catch (e) { if (alive) setErr((e as Error).message) }
    })()
    return () => { alive = false }
  }, [print.id, print.storage_path])

  // Load the page, fit to width, draw the base image.
  useEffect(() => {
    if (!doc) return
    let alive = true
    doc.getPage(pageNo).then((p) => {
      if (!alive) return
      const vp = p.getViewport({ scale: 1 })
      setPage(p); setSize({ w: vp.width, h: vp.height }); setSelected(null)
      const el = stage.current!
      setZoom(Math.min(el.clientWidth / vp.width, el.clientHeight / vp.height) * 0.98)
      pendingScroll.current = { x: 0, y: 0 }
    })
    return () => { alive = false }
  }, [doc, pageNo])

  // Draw the base image once the sheet (and its canvas) is on screen.
  useEffect(() => {
    const cv = baseCv.current
    if (!page || !size || !cv) return
    const s = Math.sqrt(BASE_PIXELS / (size.w * size.h))
    const v = page.getViewport({ scale: s })
    cv.width = Math.floor(v.width); cv.height = Math.floor(v.height)
    const task = page.render({ canvas: cv, canvasContext: cv.getContext('2d')!, viewport: v } as any)
    task.promise.catch(() => {})
    return () => task.cancel()
  }, [page, size])

  useLayoutEffect(() => {
    if (pendingScroll.current && stage.current) {
      stage.current.scrollLeft = pendingScroll.current.x
      stage.current.scrollTop = pendingScroll.current.y
      pendingScroll.current = null
    }
  })

  // Sharp detail for the visible area when zoomed in.
  const renderDetail = useCallback(() => {
    const el = stage.current, cv = detailCv.current
    if (!el || !cv || !page || !size) return
    detailTask.current?.cancel()
    const dpr = Math.min(window.devicePixelRatio || 1, 3)
    const baseScale = Math.sqrt(BASE_PIXELS / (size.w * size.h))
    if (zoom * dpr <= baseScale * 1.1) { cv.style.display = 'none'; return }
    const left = el.scrollLeft, top = el.scrollTop
    const w = Math.min(el.clientWidth, size.w * zoom), h = Math.min(el.clientHeight, size.h * zoom)
    cv.width = Math.ceil(w * dpr); cv.height = Math.ceil(h * dpr)
    const vp = page.getViewport({ scale: zoom * dpr })
    const task = page.render({
      canvas: cv, canvasContext: cv.getContext('2d')!, viewport: vp,
      transform: [1, 0, 0, 1, -left * dpr, -top * dpr],
    } as any)
    detailTask.current = task
    task.promise.then(() => {
      Object.assign(cv.style, { display: 'block', left: `${left}px`, top: `${top}px`, width: `${w}px`, height: `${h}px` })
    }).catch(() => {})
  }, [page, size, zoom])

  useEffect(() => {
    if (detailCv.current) detailCv.current.style.display = 'none'
    const t = setTimeout(renderDetail, 150)
    return () => clearTimeout(t)
  }, [renderDetail])

  const onScroll = useRef<number | undefined>(undefined)
  function handleScroll() {
    clearTimeout(onScroll.current)
    onScroll.current = window.setTimeout(renderDetail, 150)
  }

  const zoomAt = useCallback((next: number, cx: number, cy: number) => {
    const el = stage.current
    if (!el || !size) return
    const fit = Math.min(el.clientWidth / size.w, el.clientHeight / size.h) * 0.5
    next = Math.max(fit, Math.min(MAX_ZOOM, next))
    const px = (el.scrollLeft + cx) / zoom, py = (el.scrollTop + cy) / zoom
    pendingScroll.current = { x: px * next - cx, y: py * next - cy }
    setZoom(next)
  }, [size, zoom])

  // Ctrl/trackpad-pinch wheel zoom.
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const h = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoomAt(zoom * Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top)
    }
    el.addEventListener('wheel', h, { passive: false })
    return () => el.removeEventListener('wheel', h)
  }, [zoom, zoomAt])

  function toPdf(e: { clientX: number; clientY: number }): Pt {
    const r = inner.current!.getBoundingClientRect()
    return [(e.clientX - r.left) / zoom, (e.clientY - r.top) / zoom]
  }

  function onDown(e: React.PointerEvent) {
    if (textAt) return
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 2) {
      setDraft(null); panLast.current = null
      const [a, b] = [...pointers.current.values()]
      const r = stage.current!.getBoundingClientRect()
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom, px: (a.x + b.x) / 2 - r.left, py: (a.y + b.y) / 2 - r.top }
      return
    }
    if (pointers.current.size > 2) return
    const panning = tool === 'pan' || e.button === 1 || (e.pointerType === 'mouse' && e.button === 2)
    if (panning) { panLast.current = { x: e.clientX, y: e.clientY }; if (tool === 'pan') setSelected(null); return }
    const p = toPdf(e)
    const base = { page: pageNo, color }
    if (tool === 'pen') setDraft({ ...base, kind: 'pen', data: { points: [p] } })
    else if (tool === 'text') { /* placed on pointer up */ }
    else setDraft({ ...base, kind: tool, data: { a: p, b: p } } as Draft)
  }

  function onMove(e: React.PointerEvent) {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pinch.current && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()]
      const d = Math.hypot(a.x - b.x, a.y - b.y)
      zoomAt(pinch.current.zoom * (d / pinch.current.dist), pinch.current.px, pinch.current.py)
      return
    }
    if (panLast.current) {
      stage.current!.scrollLeft -= e.clientX - panLast.current.x
      stage.current!.scrollTop -= e.clientY - panLast.current.y
      panLast.current = { x: e.clientX, y: e.clientY }
      return
    }
    if (!draft) return
    const p = toPdf(e)
    if (draft.kind === 'pen') {
      const pts = (draft.data as { points: Pt[] }).points
      const last = pts[pts.length - 1]
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) * zoom > 2) setDraft({ ...draft, data: { points: [...pts, p] } })
    } else setDraft({ ...draft, data: { ...(draft.data as any), b: p } })
  }

  function onUp(e: React.PointerEvent) {
    if (!pointers.current.has(e.pointerId)) return
    const wasPinch = pinch.current
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) pinch.current = null
    if (wasPinch) return
    panLast.current = null
    if (tool === 'text' && e.type === 'pointerup') { setTextAt(toPdf(e)); setTextVal(''); return }
    if (!draft) return
    const d = draft.data as any
    const tiny = draft.kind === 'pen' ? d.points.length < 2 : Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1]) * zoom < 6
    if (!tiny) { const row = add(draft); setMine((m) => [...m, row]) }
    setDraft(null)
  }

  function placeText() {
    if (textAt && textVal.trim()) {
      const row = add({ page: pageNo, color, kind: 'text', data: { at: textAt, text: textVal.trim(), size: 14 } })
      setMine((m) => [...m, row])
    }
    setTextAt(null)
  }

  function undo() {
    const last = mine[mine.length - 1]
    if (!last) return
    remove(last); setMine((m) => m.slice(0, -1))
  }
  function deleteSelected() {
    const r = redlines.find((x) => x.id === selected)
    if (r) { remove(r); setMine((m) => m.filter((x) => x.id !== r.id)) }
    setSelected(null)
  }

  const onPage = redlines.filter((r) => r.page === pageNo)
  const pages = doc?.numPages ?? print.page_count ?? 1
  const fit = () => size && stage.current && (setZoom(Math.min(stage.current.clientWidth / size.w, stage.current.clientHeight / size.h) * 0.98), (pendingScroll.current = { x: 0, y: 0 }))
  const center = () => { const el = stage.current!; return [el.clientWidth / 2, el.clientHeight / 2] as const }

  return (
    <div className="viewer">
      <div className="vbar">
        <button onClick={onBack} aria-label="Back">‹ Jobs</button>
        <div className="vtitle"><b>{job.name}</b> <span className="muted">{print.file_name}</span></div>
        <div className="pager">
          <button disabled={pageNo <= 1} onClick={() => setPageNo(pageNo - 1)} aria-label="Previous page">◀</button>
          <span>{pageNo} / {pages}</span>
          <button disabled={pageNo >= pages} onClick={() => setPageNo(pageNo + 1)} aria-label="Next page">▶</button>
        </div>
        <div className="pager">
          <button onClick={() => zoomAt(zoom / 1.4, ...center())} aria-label="Zoom out">−</button>
          <button onClick={fit}>Fit</button>
          <button onClick={() => zoomAt(zoom * 1.4, ...center())} aria-label="Zoom in">+</button>
        </div>
        <span className={pending ? 'sync off' : 'sync'} title={pending ? `${pending} change(s) waiting to upload` : 'All changes saved'}>
          {pending ? `● ${pending} unsaved` : '● Saved'}
        </span>
      </div>

      <div className="stage" ref={stage} onScroll={handleScroll}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        onContextMenu={(e) => e.preventDefault()} style={{ cursor: tool === 'pan' ? 'grab' : 'crosshair' }}>
        {err && <p className="msg">Couldn't open print: {err}</p>}
        {!doc && !err && <p className="muted pad">Loading print…</p>}
        {size && (
          <div className="sheet" ref={inner} style={{ width: size.w * zoom, height: size.h * zoom }}>
            <canvas ref={baseCv} className="base" />
            <canvas ref={detailCv} className="detail" />
            <svg viewBox={`0 0 ${size.w} ${size.h}`} className="overlay">
              {onPage.map((r) => (
                <Shape key={r.id} r={r} selected={r.id === selected}
                  onSelect={tool === 'pan' ? () => setSelected(r.id) : undefined} />
              ))}
              {draft && <Shape r={{ ...draft, id: 'draft', print_id: print.id }} />}
            </svg>
            {textAt && (
              <form className="textbox" style={{ left: textAt[0] * zoom, top: textAt[1] * zoom - 20 }}
                onSubmit={(e) => { e.preventDefault(); placeText() }} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
                <input autoFocus value={textVal} onChange={(e) => setTextVal(e.target.value)} placeholder="Type note"
                  onKeyDown={(e) => e.key === 'Escape' && setTextAt(null)} style={{ color }} />
                <button className="primary">Add</button>
                <button type="button" onClick={() => setTextAt(null)}>✕</button>
              </form>
            )}
          </div>
        )}
      </div>

      <div className="tools">
        {TOOLS.map((t) => (
          <button key={t.id} className={tool === t.id ? 'tool on' : 'tool'} onClick={() => { setTool(t.id); setSelected(null) }} title={t.label} aria-label={t.label}>
            <span>{t.icon}</span><small>{t.label.split(' ')[0]}</small>
          </button>
        ))}
        <span className="sep" />
        {COLORS.map((c) => (
          <button key={c} className={color === c ? 'swatch on' : 'swatch'} style={{ background: c }} onClick={() => setColor(c)} aria-label={`Color ${c}`} />
        ))}
        <span className="sep" />
        <button className="tool" onClick={undo} disabled={!mine.length} title="Undo my last markup"><span>↶</span><small>Undo</small></button>
        {selected && <button className="tool danger" onClick={deleteSelected}><span>🗑</span><small>Delete</small></button>}
      </div>
    </div>
  )
}
