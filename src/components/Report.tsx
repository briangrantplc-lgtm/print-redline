import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { buildWorkbook, locNames, type ReportData } from '../lib/report'
import { computeFootage, type Who } from '../lib/footage'
import { TERM_TYPE_NAME, type Change, type Entry, type Job, type Loc, type Print, type Run } from '../lib/types'

const ft = (n: number) => `${Math.round(n).toLocaleString()}'`

/**
 * Footage for a whole job, worked out live from the latest tic marks: cable per run and size,
 * terminal tails, and coils. Updates as the crew enters marks; nothing is a running total.
 */
export default function Report({ job, onClose }: { job: Job; onClose: () => void }) {
  const [data, setData] = useState<ReportData | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [crew, setCrew] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const ids = useRef<string[]>([])

  const load = useCallback(async () => {
    const { data: prints, error } = await supabase.from('prints').select('*').eq('job_id', job.id)
    if (error) return setErr(error.message)
    ids.current = (prints ?? []).map((p) => p.id)
    if (!ids.current.length) return setData({ prints: [], entries: [], runs: [], locs: [] })
    const [e, r, l, c] = await Promise.all([
      supabase.from('entries').select('*').in('print_id', ids.current).eq('deleted', false),
      supabase.from('runs').select('*').in('print_id', ids.current).eq('deleted', false),
      supabase.from('locations').select('*').in('print_id', ids.current),
      supabase.from('changes').select('*').in('print_id', ids.current).eq('deleted', false),
    ])
    const bad = e.error ?? r.error ?? l.error
    if (bad) return setErr(bad.message)
    setData({ prints: prints as Print[], entries: e.data as Entry[], runs: r.data as Run[], locs: l.data as Loc[], changes: (c.data ?? []) as Change[] })
  }, [job.id])

  // Live: reload whenever anyone on the crew changes a mark, a run or a pin on this job.
  useEffect(() => {
    let t: number | undefined
    const soon = () => { clearTimeout(t); t = window.setTimeout(load, 400) }
    load()
    const ch = supabase.channel(`report:${job.id}`)
    for (const table of ['entries', 'runs', 'locations']) ch.on('postgres_changes', { event: '*', schema: 'public', table }, soon)
    ch.subscribe()
    const onVisible = () => document.visibilityState === 'visible' && soon()
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearTimeout(t); supabase.removeChannel(ch); document.removeEventListener('visibilitychange', onVisible) }
  }, [job.id, load])

  const keep = useCallback((w: Who) => (!from || w.date >= from) && (!to || w.date <= to) && (!crew || w.crew === crew), [from, to, crew])
  const f = useMemo(() => (data ? computeFootage(data.runs, data.locs, data.entries, keep) : null), [data, keep])
  const all = useMemo(() => (data ? computeFootage(data.runs, data.locs, data.entries) : null), [data])
  const crews = useMemo(() => [...new Set((all?.byCrewDate ?? []).map((c) => c.crew))].sort(), [all])
  const names = useMemo(() => locNames((data?.locs ?? []).filter((l) => !l.deleted)), [data])
  const nm = (l: Loc | null) => (l ? names.get(l.id) ?? l.label ?? '' : '—')

  async function download() {
    if (!data) return
    setBusy(true)
    try {
      const blob = await buildWorkbook(data, keep)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      const range = from || to ? `_${from || 'start'}_to_${to || 'now'}` : ''
      a.download = `${job.name.replace(/[^\w-]+/g, '_')}_footage${crew ? `_${crew.replace(/[^\w-]+/g, '_')}` : ''}${range}.xlsx`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  async function clearAll() {
    if (!data?.entries.length) return
    const n = data.entries.length
    if (!confirm(`Delete all ${n} footage entries (every tic mark, coil and typed foot) on all prints in "${job.name}"?\n\nPins, cable runs and redline markups stay. This can't be undone from the app.`)) return
    setBusy(true); setMsg(null)
    const { error } = await supabase.from('entries').update({ deleted: true, updated_at: new Date().toISOString() })
      .in('print_id', ids.current).eq('deleted', false)
    setBusy(false)
    if (error) return setErr(error.message)
    setMsg(`Deleted ${n} entries. Footage starts from zero.`)
    load()
  }

  const total = f ? f.totals.cable + f.totals.tails : 0

  return (
    <div className="modal" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheetcard wide">
        <div className="mhead"><b>Footage report · {job.name}</b><span className="grow" />
          <button onClick={onClose} aria-label="Close">✕</button></div>
        {err && <p className="msg">{err}</p>}
        {msg && <p className="small">{msg}</p>}
        {!data && !err && <p className="muted">Loading…</p>}
        {f && data && (
          <>
            <div className="grid3">
              <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
              <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
              <label>Crew
                <select value={crew} onChange={(e) => setCrew(e.target.value)}>
                  <option value="">All crews</option>
                  {crews.map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
            </div>
            <div className="stats">
              <div><small>Cable</small><b>{ft(f.totals.cable)}</b></div>
              <div><small>Tails</small><b>{ft(f.totals.tails)}</b></div>
              <div><small>Total</small><b>{ft(total)}</b></div>
              <div><small>Coil (in cable)</small><b>{ft(f.totals.coil)}</b></div>
            </div>
            <p className="muted small">Worked out live from the latest tic marks: cable = end mark − start mark of each span, tails = end tic at the splice − starting tic at the terminal.</p>
            <button className="primary" onClick={download} disabled={busy || (!data.entries.length && !data.runs.length)}>
              {busy ? 'Working…' : 'Download spreadsheet (Excel)'}
            </button>

            <b>By cable size</b>
            <table className="tbl">
              <thead><tr><th>Size</th><th>Planned</th><th>Placed</th><th>Left</th></tr></thead>
              <tbody>
                {f.sizes.map((r) => <tr key={r.size}><td>{r.size}</td><td>{r.planned ? ft(r.planned) : '—'}</td><td>{ft(r.placed)}</td><td>{r.planned ? ft(Math.max(0, r.planned - r.placed)) : '—'}</td></tr>)}
                {!f.sizes.length && <tr><td colSpan={4} className="muted">No cable runs or tails yet.</td></tr>}
              </tbody>
            </table>

            <b>Cable runs</b>
            <table className="tbl">
              <thead><tr><th>Run</th><th>Size</th><th>Start mark</th><th>End mark</th><th>Placed</th><th>Planned</th></tr></thead>
              <tbody>
                {f.runs.map((r) => <tr key={r.run.id}><td>{r.run.label || `Page ${r.run.page}`}</td><td>{r.run.cable_size}</td><td>{r.start ?? '—'}</td><td>{r.end ?? '—'}</td><td><b>{ft(r.placed)}</b></td><td>{r.planned ? ft(r.planned) : '—'}</td></tr>)}
                {!f.runs.length && <tr><td colSpan={6} className="muted">Draw cable runs pole to pole on the print to get cable footage.</td></tr>}
              </tbody>
            </table>

            <b>Terminal tails</b>
            {f.tails.length > 0 && <p className="muted small">{(['primary', 'secondary'] as const).map((ty) => `${f.tails.filter((t) => t.type === ty).length} ${TERM_TYPE_NAME[ty].toLowerCase()}`).join(' · ')}
              {f.tails.some((t) => !t.type) && ` · ${f.tails.filter((t) => !t.type).length} not set`}</p>}
            <table className="tbl">
              <thead><tr><th>Terminal</th><th>Type</th><th>Splice</th><th>Start</th><th>End</th><th>Tail</th></tr></thead>
              <tbody>
                {f.tails.map((t) => <tr key={t.term.id}><td>{nm(t.term)}</td><td>{t.type ? TERM_TYPE_NAME[t.type] : <span className="muted">not set</span>}</td><td>{nm(t.splice)}</td><td>{t.start ?? '—'}</td><td>{t.end ?? '—'}</td><td><b>{t.ft != null ? ft(t.ft) : '—'}</b></td></tr>)}
                {!f.tails.length && <tr><td colSpan={6} className="muted">No terminal pins yet.</td></tr>}
              </tbody>
            </table>

            <b>By crew and date</b>
            <table className="tbl">
              <thead><tr><th>Date</th><th>Crew</th><th>Cable</th><th>Tails</th><th>Total</th></tr></thead>
              <tbody>
                {f.byCrewDate.map((c) => <tr key={c.date + c.crew}><td>{c.date}</td><td>{c.crew}</td><td>{ft(c.cable)}</td><td>{ft(c.tails)}</td><td><b>{ft(c.cable + c.tails)}</b></td></tr>)}
                {!f.byCrewDate.length && <tr><td colSpan={5} className="muted">Nothing finished yet. A span counts once both its ends have tic marks.</td></tr>}
              </tbody>
            </table>

            <details>
              <summary>Every span ({f.runs.reduce((n, r) => n + r.spans.length, 0)})</summary>
              <table className="tbl">
                <thead><tr><th>Size</th><th>From</th><th>Mark</th><th>To</th><th>Mark</th><th>Feet</th><th>Planned</th></tr></thead>
                <tbody>
                  {f.runs.flatMap((r) => r.spans.map((s, i) => (
                    <tr key={`${r.run.id}:${i}`}><td>{r.run.cable_size}</td><td>{nm(s.a)}</td><td>{s.markA ?? '—'}</td><td>{nm(s.b)}</td><td>{s.markB ?? '—'}</td>
                      <td><b>{s.ft != null ? ft(s.ft) : '—'}</b>{s.how === 'typed' ? ' (typed)' : ''}</td><td>{s.planned != null ? ft(s.planned) : '—'}</td></tr>
                  )))}
                </tbody>
              </table>
            </details>

            <div className="row">
              <span className="muted small grow">{data.entries.length} entries on this job</span>
              <button className="danger" onClick={clearAll} disabled={busy || !data.entries.length}>Delete all footage</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
