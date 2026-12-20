import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { buildWorkbook, locNames, summarize, type ReportData } from '../lib/report'
import type { Change, Entry, Job, Loc, Print, Run } from '../lib/types'

/** Footage totals for a whole job, by crew and date and by cable size, with an Excel download. */
export default function Report({ job, onClose }: { job: Job; onClose: () => void }) {
  const [data, setData] = useState<ReportData | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [crew, setCrew] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    ;(async () => {
      const { data: prints, error } = await supabase.from('prints').select('*').eq('job_id', job.id)
      if (error) return setErr(error.message)
      const ids = (prints ?? []).map((p) => p.id)
      if (!ids.length) return setData({ prints: [], entries: [], runs: [], locs: [] })
      const [e, r, l, c] = await Promise.all([
        supabase.from('entries').select('*').in('print_id', ids).eq('deleted', false),
        supabase.from('runs').select('*').in('print_id', ids).eq('deleted', false),
        supabase.from('locations').select('*').in('print_id', ids),
        supabase.from('changes').select('*').in('print_id', ids).eq('deleted', false),
      ])
      const bad = e.error ?? r.error ?? l.error
      if (bad) return setErr(bad.message)
      setData({ prints: prints as Print[], entries: e.data as Entry[], runs: r.data as Run[], locs: l.data as Loc[], changes: (c.data ?? []) as Change[] })
    })()
  }, [job.id])

  const crews = useMemo(() => [...new Set((data?.entries ?? []).map((e) => e.crew_name || '(no crew)'))].sort(), [data])
  const filtered = useMemo<ReportData | null>(() => data && {
    ...data,
    entries: data.entries.filter((e) => (!from || e.work_date >= from) && (!to || e.work_date <= to) && (!crew || (e.crew_name || '(no crew)') === crew)),
  }, [data, from, to, crew])
  const s = filtered ? summarize(filtered) : null
  const names = useMemo(() => locNames((data?.locs ?? []).filter((l) => !l.deleted)), [data])

  async function download() {
    if (!filtered) return
    setBusy(true)
    try {
      const blob = await buildWorkbook(filtered)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      const range = from || to ? `_${from || 'start'}_to_${to || 'now'}` : ''
      a.download = `${job.name.replace(/[^\w-]+/g, '_')}_footage${crew ? `_${crew.replace(/[^\w-]+/g, '_')}` : ''}${range}.xlsx`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="modal" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheetcard wide">
        <div className="mhead"><b>Footage report · {job.name}</b><span className="grow" />
          <button onClick={onClose} aria-label="Close">✕</button></div>
        {err && <p className="msg">{err}</p>}
        {!data && !err && <p className="muted">Loading…</p>}
        {s && filtered && (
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
              <div><small>Footage placed</small><b>{s.totals.footage.toLocaleString()}'</b></div>
              <div><small>Coil</small><b>{s.totals.coil.toLocaleString()}'</b></div>
              <div><small>Total</small><b>{(s.totals.footage + s.totals.coil).toLocaleString()}'</b></div>
              <div><small>Entries</small><b>{filtered.entries.length}</b></div>
            </div>
            <button className="primary" onClick={download} disabled={busy || !filtered.entries.length && !filtered.runs.length}>
              {busy ? 'Building…' : 'Download spreadsheet (Excel)'}
            </button>

            <b>By crew and date</b>
            <table className="tbl">
              <thead><tr><th>Date</th><th>Crew</th><th>Placed</th><th>Coil</th><th>Total</th></tr></thead>
              <tbody>
                {s.crewDate.map((c) => <tr key={c.date + c.crew}><td>{c.date}</td><td>{c.crew}</td><td>{c.footage.toLocaleString()}'</td><td>{c.coil.toLocaleString()}'</td><td><b>{(c.footage + c.coil).toLocaleString()}'</b></td></tr>)}
                {!s.crewDate.length && <tr><td colSpan={5} className="muted">No entries yet. Tap a pole or terminal pin on the print to enter footage.</td></tr>}
              </tbody>
            </table>

            <b>By cable size</b>
            <table className="tbl">
              <thead><tr><th>Size</th><th>Planned</th><th>Placed</th><th>Coil</th><th>Left</th></tr></thead>
              <tbody>
                {s.sizes.map((r) => <tr key={r.size}><td>{r.size}</td><td>{r.planned ? `${r.planned.toLocaleString()}'` : '—'}</td><td>{r.footage.toLocaleString()}'</td><td>{r.coil.toLocaleString()}'</td><td>{r.planned ? `${Math.max(0, r.planned - r.footage).toLocaleString()}'` : '—'}</td></tr>)}
              </tbody>
            </table>

            <details>
              <summary>All entries ({filtered.entries.length})</summary>
              <table className="tbl">
                <thead><tr><th>Date</th><th>Crew</th><th>Worker</th><th>Where</th><th>Size</th><th>Feet</th><th>Coil</th></tr></thead>
                <tbody>
                  {[...filtered.entries].sort((a, b) => b.work_date.localeCompare(a.work_date)).map((e) => (
                    <tr key={e.id}><td>{e.work_date}</td><td>{e.crew_name}</td><td>{e.author_name}</td>
                      <td>{e.location_id ? names.get(e.location_id) ?? '' : ''}</td><td>{e.cable_size}</td><td>{e.footage ?? ''}</td><td>{e.coil ?? ''}</td></tr>
                  ))}
                </tbody>
              </table>
            </details>
          </>
        )}
      </div>
    </div>
  )
}
