import { useState } from 'react'
import type { Entry, Loc, LocKind } from '../lib/types'
import { KIND_NAME, rememberedCrew, today } from './PinDialog'

/**
 * The box a worker fills in at a terminal: the terminal number and the starting tic mark of its tail.
 * The end tic mark is entered at the splice the tail runs back to.
 */
export default function TerminalDialog({ loc, name, entries, splices, names, start, end, me, crewName, onSaveLoc, onDeleteLoc, onSaveEntries, onDeleteEntry, onClose }: {
  loc: Loc
  name: string
  entries: Entry[]          // entries at this terminal
  splices: Loc[]            // splice pins on this print
  names: Map<string, string>
  start: number | null      // latest start tic mark
  end: number | null        // latest end tic mark (entered at the splice)
  me: { id: string; name: string }
  crewName: string
  onSaveLoc: (l: Loc) => void
  onDeleteLoc: () => void
  onSaveEntries: (e: Entry[]) => void
  onDeleteEntry: (e: Entry) => void
  onClose: () => void
}) {
  const [label, setLabel] = useState(loc.label ?? '')
  const [kind, setKind] = useState<LocKind>(loc.kind)
  const [tic, setTic] = useState('')
  const [endsAt, setEndsAt] = useState(() => {
    if (loc.callout?.ends_at) return loc.callout.ends_at
    // Default to the closest splice on the same sheet.
    const same = splices.filter((s) => s.page === loc.page).sort((a, b) => Math.hypot(a.x - loc.x, a.y - loc.y) - Math.hypot(b.x - loc.x, b.y - loc.y))
    return same[0]?.id ?? ''
  })
  const [date, setDate] = useState(today())
  const [crew, setCrew] = useState(() => rememberedCrew(crewName))
  const [notes, setNotes] = useState('')
  const [msg, setMsg] = useState<string | null>(null)

  const n = tic.trim() === '' ? null : Number(tic)
  const bad = n !== null && !Number.isFinite(n)
  const s = n ?? start
  const tail = s != null && end != null ? Math.abs(s - end) : null

  function save() {
    if (bad) { setMsg('The tic mark must be a number.'); return }
    const link = endsAt || null
    if (label.trim() !== (loc.label ?? '') || kind !== loc.kind || link !== (loc.callout?.ends_at ?? null))
      onSaveLoc({ ...loc, label: label.trim() || null, kind, callout: { dx: NaN, dy: NaN, ...(loc.callout ?? {}), ends_at: link } })
    if (n !== null || notes.trim()) {
      localStorage.setItem('crew-name', crew.trim())
      onSaveEntries([{
        id: crypto.randomUUID(), print_id: loc.print_id, location_id: loc.id, run_id: null, page: loc.page,
        work_date: date, crew_name: crew.trim() || null, cable_size: 'Tail',
        // The tail's length is counted once, on whichever end is entered second.
        footage: n !== null && end != null ? Math.abs(n - end) : null, coil: null, notes: notes.trim() || null,
        reading: n, reading_out: null, coil_in: null, coil_out: null,
        author: me.id, author_name: me.name, created_at: new Date().toISOString(),
      }])
    }
    onClose()
  }

  const history = [...entries].sort((a, b) => (b.work_date + (b.created_at ?? '')).localeCompare(a.work_date + (a.created_at ?? '')))

  return (
    <div className="modal" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="sheetcard" onSubmit={(e) => { e.preventDefault(); save() }}>
        <div className="mhead">
          <b>{name}</b>
          <span className="muted">page {loc.page}</span>
          <span className="grow" />
          <button type="button" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="grid2">
          <label>Terminal #
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. C1" autoFocus={!loc.label} />
          </label>
          <label>Starting tic mark
            <input inputMode="decimal" value={tic} onChange={(e) => setTic(e.target.value)} placeholder={start != null ? String(start) : 'mark'} autoFocus={!!loc.label} />
          </label>
        </div>

        <label>Tail ends at splice
          <select value={endsAt} onChange={(e) => setEndsAt(e.target.value)}>
            <option value="">Not set</option>
            {splices.map((sp) => <option key={sp.id} value={sp.id}>{names.get(sp.id) ?? 'Splice'} (page {sp.page})</option>)}
          </select>
        </label>
        {!splices.length && <p className="muted small">Drop a splice pin where the tail ends, then pick it here.</p>}
        <p className="small">
          End tic mark: {end != null ? <b>{end}</b> : <span className="muted">entered at the splice</span>}
          {tail != null && <> · tail <b>{tail.toLocaleString()}'</b></>}
        </p>

        <details>
          <summary className="small">Date, crew, type, notes</summary>
          <div className="grid2">
            <label>Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
            <label>Crew<input value={crew} onChange={(e) => setCrew(e.target.value)} placeholder="Crew name" /></label>
            <label>Type
              <select value={kind} onChange={(e) => setKind(e.target.value as LocKind)}>
                {(Object.keys(KIND_NAME) as LocKind[]).map((k) => <option key={k} value={k}>{KIND_NAME[k]}</option>)}
              </select>
            </label>
          </div>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes (optional)" />
        </details>

        {msg && <p className="msg">{msg}</p>}
        <div className="row">
          <button className="primary grow" disabled={bad}>Save</button>
          <button type="button" className="danger" onClick={() => { if (confirm(`Remove ${name} and keep its entries in the report?`)) { onDeleteLoc(); onClose() } }}>Remove pin</button>
        </div>

        {history.length > 0 && (
          <div className="history">
            <b>Entered here</b>
            {history.map((e) => (
              <div key={e.id} className="hrow">
                <span>{e.work_date}</span>
                <span>{e.crew_name ?? '—'}</span>
                <span>{e.reading != null ? `start ${e.reading}` : e.reading_out != null ? `end ${e.reading_out}` : ''}</span>
                <span>{e.footage ? <b>{e.footage}'</b> : ''}</span>
                <span className="muted">{e.author_name}{e.notes ? ` · ${e.notes}` : ''}</span>
                {e.author === me.id && <button type="button" className="small" onClick={() => onDeleteEntry(e)} aria-label="Delete entry">🗑</button>}
              </div>
            ))}
          </div>
        )}
      </form>
    </div>
  )
}
