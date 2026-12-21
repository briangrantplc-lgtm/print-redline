import { useState } from 'react'
import type { Entry, Loc, LocKind, Run } from '../lib/types'

export const KIND_NAME: Record<LocKind, string> = { pole: 'Pole', terminal: 'Terminal', splice: 'Splice', other: 'Other' }
export const today = () => new Date().toLocaleDateString('en-CA') // YYYY-MM-DD in local time

export function rememberedCrew(fallback: string) {
  return localStorage.getItem('crew-name') || fallback
}

type Row = { key: string; run: Run | null; size: string; planned: number | null; to: string | null; toId: string | null; ft: string; rd: string; rdOut: string }

/** The box a worker fills in at a pole or terminal: what was placed there, by which crew, on what day. */
export default function PinDialog({ loc, name, runs, names, entries, readingAt, sizes, me, crewName, onSaveLoc, onDeleteLoc, onSaveEntries, onDeleteEntry, onClose }: {
  loc: Loc
  name: string
  runs: Run[]                         // runs on this page
  names: Map<string, string>          // location id -> display name
  entries: Entry[]                    // entries at this location
  readingAt: (locId: string, runId: string | null) => number | null  // latest sequential mark at another pin
  sizes: string[]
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
  const [date, setDate] = useState(today())
  const [crew, setCrew] = useState(() => rememberedCrew(crewName))
  const [coil, setCoil] = useState('')
  const [coilIn, setCoilIn] = useState('')
  const [coilOut, setCoilOut] = useState('')
  const [callText, setCallText] = useState(loc.callout?.text ?? '')
  const [notes, setNotes] = useState('')
  const [msg, setMsg] = useState<string | null>(null)

  // One line per cable run that leaves this pole, with the planned span read off the print.
  const [rows, setRows] = useState<Row[]>(() => {
    const out: Row[] = []
    for (const r of runs) {
      r.points.forEach((p, i) => {
        if (p.loc !== loc.id) return
        const nextIdx = i < r.points.length - 1 ? i + 1 : i - 1
        if (nextIdx < 0) return
        const seg = Math.min(i, nextIdx)
        const other = r.points[nextIdx].loc
        out.push({ key: `${r.id}:${i}`, run: r, size: r.cable_size, planned: r.spans[seg] ?? null, to: other ? names.get(other) ?? null : null, toId: other ?? null, ft: '', rd: '', rdOut: '' })
      })
    }
    if (!out.length) out.push({ key: 'free', run: null, size: loc.kind === 'terminal' ? 'Tail' : sizes[0] ?? '', planned: null, to: null, toId: null, ft: '', rd: '', rdOut: '' })
    return out
  })
  const setRow = (k: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...patch } : r)))

  const num = (s: string) => (s.trim() === '' ? null : Number(s))
  const bad = [...rows.flatMap((r) => [r.ft, r.rd, r.rdOut]), coil, coilIn, coilOut].some((v) => v.trim() !== '' && !Number.isFinite(Number(v)))

  // Span footage worked out from the sequential marks at both ends, when the other end has one.
  const other = (r: Row) => (r.toId ? readingAt(r.toId, r.run?.id ?? null) : null)
  const autoFt = (r: Row) => { const a = num(r.rd), b = other(r); return a !== null && b !== null ? Math.abs(a - b) : null }
  const autoCoil = () => { const a = num(coilIn), b = num(coilOut); return a !== null && b !== null ? Math.abs(b - a) : null }

  function save() {
    const typed = callText.trim() || null
    if (label !== (loc.label ?? '') || kind !== loc.kind || typed !== (loc.callout?.text ?? null))
      onSaveLoc({ ...loc, label: label.trim() || null, kind, callout: loc.callout || typed ? { ...(loc.callout ?? { dx: NaN, dy: NaN }), text: typed } : loc.callout })
    const filled = rows.filter((r) => num(r.ft) !== null || num(r.rd) !== null || num(r.rdOut) !== null)
    const c = num(coil) ?? autoCoil()
    if (!filled.length && c === null && num(coilIn) === null && num(coilOut) === null && !notes.trim()) { onClose(); return }
    if (bad) { setMsg('Footage must be a number.'); return }
    localStorage.setItem('crew-name', crew.trim())
    const base = {
      print_id: loc.print_id, location_id: loc.id, page: loc.page, work_date: date, crew_name: crew.trim() || null,
      author: me.id, author_name: me.name, created_at: new Date().toISOString(),
    }
    const list: Entry[] = (filled.length ? filled : [rows[0]]).map((r, i) => ({
      ...base, id: crypto.randomUUID(), run_id: r.run?.id ?? null, cable_size: r.size || null,
      footage: num(r.ft) ?? autoFt(r), coil: i === 0 ? c : null, notes: i === 0 ? notes.trim() || null : null,
      reading: num(r.rd), reading_out: num(r.rdOut),
      coil_in: i === 0 ? num(coilIn) : null, coil_out: i === 0 ? num(coilOut) : null,
    }))
    onSaveEntries(list)
    onClose()
  }

  const isTerm = kind === 'terminal'
  const isSplice = kind === 'splice'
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
          <label>Type
            <select value={kind} onChange={(e) => setKind(e.target.value as LocKind)}>
              {(Object.keys(KIND_NAME) as LocKind[]).map((k) => <option key={k} value={k}>{KIND_NAME[k]}</option>)}
            </select>
          </label>
          <label>{isTerm ? 'Terminal ID' : 'Pole #'}
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={isTerm ? 'e.g. F1' : 'e.g. P.14'} />
          </label>
          <label>Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
          <label>Crew<input value={crew} onChange={(e) => setCrew(e.target.value)} placeholder="Crew name" /></label>
        </div>

        <div className="entryrows">
          {rows.map((r) => (
            <div key={r.key} className="entryrow">
              <div className="what">
                {r.run ? <b>{r.size}</b> : (
                  <select value={r.size} onChange={(e) => setRow(r.key, { size: e.target.value })} aria-label="Cable size">
                    {[...new Set([r.size, ...sizes, 'Tail'])].filter(Boolean).map((s) => <option key={s}>{s}</option>)}
                  </select>
                )}
                <span className="muted">
                  {r.run ? `span${r.to ? ` to ${r.to}` : ''}` : isTerm ? 'tail footage' : 'footage placed'}
                  {r.planned != null && <> · planned <b>{r.planned}'</b></>}
                </span>
              </div>
              <label className="seq">{isSplice ? 'P.' : isTerm ? 'Tail seq #' : 'Seq #'}
                <input inputMode="decimal" value={r.rd} onChange={(e) => setRow(r.key, { rd: e.target.value })} placeholder="mark" aria-label="Sequential footage mark" />
              </label>
              {isSplice && (
                <label className="seq">T.
                  <input inputMode="decimal" value={r.rdOut} onChange={(e) => setRow(r.key, { rdOut: e.target.value })} placeholder="mark" aria-label="Second sequential mark" />
                </label>
              )}
              <input inputMode="decimal" value={r.ft} onChange={(e) => setRow(r.key, { ft: e.target.value })}
                placeholder={autoFt(r) != null ? String(autoFt(r)) : r.planned != null ? String(r.planned) : 'feet'} aria-label="Feet placed" />
              {r.planned != null && !r.ft && autoFt(r) == null && (
                <button type="button" className="small" onClick={() => setRow(r.key, { ft: String(r.planned) })}>= plan</button>
              )}
              {autoFt(r) != null && !r.ft && <span className="muted small">{autoFt(r)}' from {r.to} mark {other(r)}</span>}
            </div>
          ))}
          <div className="entryrow">
            <div className="what"><b>Coil / slack</b><span className="muted">IN and OUT marks</span></div>
            <label className="seq">IN<input inputMode="decimal" value={coilIn} onChange={(e) => setCoilIn(e.target.value)} placeholder="mark" aria-label="Coil IN mark" /></label>
            <label className="seq">OUT<input inputMode="decimal" value={coilOut} onChange={(e) => setCoilOut(e.target.value)} placeholder="mark" aria-label="Coil OUT mark" /></label>
            <input inputMode="decimal" value={coil} onChange={(e) => setCoil(e.target.value)} placeholder={autoCoil() != null ? String(autoCoil()) : 'feet'} aria-label="Coil feet" />
          </div>
        </div>
        <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes (optional)" />
        <details className="calltext">
          <summary>Redline callout text <span className="muted small">{callText.trim() ? 'typed by hand' : 'filled in from the marks'}</span></summary>
          <textarea rows={3} value={callText} onChange={(e) => setCallText(e.target.value)}
            placeholder={'Leave blank to fill in automatically, or type lines like\n144CT\nP.1850'} />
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
                <span>{e.cable_size ?? ''}</span>
                <span>{e.reading != null && <>#{e.reading}{e.reading_out != null ? `/${e.reading_out}` : ''} · </>}<b>{e.footage ?? 0}'</b>{e.coil ? ` + ${e.coil}' coil` : ''}{e.coil_in != null ? ` (IN ${e.coil_in} OUT ${e.coil_out ?? ''})` : ''}</span>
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
