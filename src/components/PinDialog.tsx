import { useEffect, useState } from 'react'
import { useLiveField } from '../lib/live'
import type { Entry, Loc, LocKind, Run } from '../lib/types'

export const KIND_NAME: Record<LocKind, string> = { pole: 'Pole', terminal: 'Terminal', splice: 'Splice', other: 'Other' }
export const today = () => new Date().toLocaleDateString('en-CA') // YYYY-MM-DD in local time

/** The crew name last typed while working as this crew. Kept per crew, so footage never defaults to another crew's name. */
export function rememberedCrew(crewName: string) {
  return localStorage.getItem(`crew-name:${crewName}`) || crewName
}
export function rememberCrew(crewName: string, typed: string) {
  localStorage.setItem(`crew-name:${crewName}`, typed.trim())
}

/** A terminal on the print, with its tail's start and end tic marks so far. */
const CABLE_SIZES = ['12F', '24F', '48F', '96F', '144F', '288F', '432F']

export type TermInfo = { loc: Loc; name: string; start: number | null; end: number | null }
/** A cable added at a pole or splice, named so its tic marks at other pins add up as one cable. */
export type CableInfo = { key: string; size: string; label: string }
const isUuid = (k: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(k)
const sizeTag = (s: string) => s.replace(/F$/i, '')

type Row = { key: string; run: Run | null; size: string; planned: number | null; to: string | null; toId: string | null; ft: string; rd: string; rdOut: string
  ck?: string | null; prevP?: number | null; prevT?: number | null; auto?: boolean }  // ck: which cable (its name); auto: name picked for it

/** The box a worker fills in at a pole or terminal: what was placed there, by which crew, on what day. */
export default function PinDialog({ loc, name, runs, names, entries, readingAt, terminals = [], cables = [], sizes, me, crewName, onSaveLoc, onDeleteLoc, onSaveEntries, onDeleteEntry, onClose }: {
  loc: Loc
  name: string
  runs: Run[]                         // runs on this page
  names: Map<string, string>          // location id -> display name
  entries: Entry[]                    // entries at this location
  readingAt: (locId: string, runId: string | null) => number | null  // latest sequential mark at another pin
  terminals?: TermInfo[]              // every terminal on the print (for a splice: whose tails end here)
  cables?: CableInfo[]                // named cables already on the print
  sizes: string[]
  me: { id: string; name: string }
  crewName: string
  onSaveLoc: (l: Loc) => void
  onDeleteLoc: () => void
  onSaveEntries: (e: Entry[]) => void
  onDeleteEntry: (e: Entry) => void
  onClose: () => void
}) {
  const [label, setLabel] = useLiveField(loc.label ?? '')
  const [kind, setKind] = useLiveField<LocKind>(loc.kind)
  const [date, setDate] = useState(today())
  const [crew, setCrew] = useState(() => rememberedCrew(crewName))
  const [coil, setCoil] = useState('')
  const [coilIn, setCoilIn] = useState('')
  const [coilOut, setCoilOut] = useState('')
  const [callText, setCallText] = useLiveField(loc.callout?.text ?? '')
  const [notes, setNotes] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  // Splice: the terminals whose tails end here, and the end tic mark typed for each.
  // Listed: terminals already ending here, plus every terminal not yet tied to a splice.
  const [gone, setGone] = useState<string[]>([])
  const [dropped, setDropped] = useState<string[]>([])
  const listed = terminals
    .filter((t) => (t.loc.callout?.ends_at === loc.id || !t.loc.callout?.ends_at) && !dropped.includes(t.loc.id))
    .sort((a, b) => (a.loc.callout?.ends_at === loc.id ? 0 : 1) - (b.loc.callout?.ends_at === loc.id ? 0 : 1)
      || (a.loc.page === loc.page ? 0 : 1) - (b.loc.page === loc.page ? 0 : 1)
      || a.name.localeCompare(b.name, undefined, { numeric: true }))
  const [ends, setEnds] = useState<Record<string, string>>({})

  /** Next free name for a new cable of this size on the print: 144 A, 144 B, ... */
  const newName = (size: string, rs: Row[]) => {
    const taken = new Set([...cables.map((c) => c.key), ...rs.map((r) => r.ck ?? '')])
    for (let i = 0; ; i++) {
      const n = `${sizeTag(size)} ${i < 26 ? String.fromCharCode(65 + i) : i + 1}`
      if (!taken.has(n)) return n
    }
  }
  /** The cable a new row most likely is: the latest cable on the print not already listed here, else a new one. */
  const nextCable = (rs: Row[], size: string) => {
    const c = cables.find((x) => !rs.some((r) => r.ck === x.key))
    return c ? { ck: c.key, size: c.size, auto: false } : { ck: newName(size, rs), size, auto: true }
  }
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
    if (loc.kind !== 'terminal') {
      // Cables already entered at this pole or splice, one row each, even when several share a size.
      const latestBy = new Map<string, Entry>()
      for (const e of [...entries].filter((e) => !e.deleted && (e.reading != null || e.reading_out != null))
        .sort((a, b) => (a.work_date + (a.created_at ?? '')).localeCompare(b.work_date + (b.created_at ?? ''))))
        latestBy.set(e.cable_key ?? (e.run_id ? `run:${e.run_id}` : `size:${e.cable_size}`), e)
      for (const [k, e] of latestBy) {
        const runRow = e.run_id && !e.cable_key ? out.find((r) => r.run?.id === e.run_id) : undefined
        if (runRow) { runRow.prevP = e.reading ?? null; runRow.prevT = e.reading_out ?? null; continue }
        out.push({ key: `saved:${k}`, run: null, size: e.cable_size ?? '', planned: null, to: null, toId: null, ft: '', rd: '', rdOut: '',
          ck: e.cable_key ?? null, prevP: e.reading ?? null, prevT: e.reading_out ?? null })
      }
    }
    if (!out.length && loc.kind !== 'terminal') out.push({ key: 'addfree', run: null, planned: null, to: null, toId: null, ft: '', rd: '', rdOut: '', ...nextCable(out, sizes[0] ?? '144F') })
    if (!out.length) out.push({ key: 'free', run: null, size: 'Tail', planned: null, to: null, toId: null, ft: '', rd: '', rdOut: '' })
    return out
  })
  // Someone else just used the name picked here for a new cable: move on to the next free one, or the two would add up as one cable.
  useEffect(() => {
    const clash = (r: Row) => r.auto && cables.some((c) => c.key === r.ck)
    if (rows.some(clash)) setRows((rs) => rs.reduce<Row[]>((out, r, i) => [...out, clash(r) ? { ...r, ck: newName(r.size, [...out, ...rs.slice(i + 1)]) } : r], []))
  })
  const setRow = (k: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...patch } : r)))
  const cableName = (k: string | null | undefined) => (!k || isUuid(k) ? null : cables.find((c) => c.key === k)?.label ?? k)

  const num = (s: string) => (s.trim() === '' ? null : Number(s))
  const bad = [...rows.flatMap((r) => [r.ft, r.rd, r.rdOut]), coil, coilIn, coilOut, ...Object.values(ends)].some((v) => v.trim() !== '' && !Number.isFinite(Number(v)))

  // Span footage worked out from the sequential marks at both ends, when the other end has one.
  const other = (r: Row) => (r.toId ? readingAt(r.toId, r.run?.id ?? null) : null)
  const autoFt = (r: Row) => { const a = num(r.rd), b = other(r); return a !== null && b !== null ? Math.abs(a - b) : null }
  const autoCoil = () => { const a = num(coilIn), b = num(coilOut); return a !== null && b !== null ? Math.abs(b - a) : null }

  function save() {
    const typed = callText.trim() || null
    if (label !== (loc.label ?? '') || kind !== loc.kind || typed !== (loc.callout?.text ?? null))
      onSaveLoc({ ...loc, label: label.trim() || null, kind, callout: loc.callout || typed ? { ...(loc.callout ?? { dx: NaN, dy: NaN }), text: typed } : loc.callout })
    if (bad) { setMsg('Footage and tic marks must be numbers.'); return }
    const tailEntries = saveTails()
    const filled = rows.filter((r) => num(r.ft) !== null || num(r.rd) !== null || num(r.rdOut) !== null
      // At a splice, a cable added or changed is worth saving even before its marks are known.
      || (kind === 'splice' && ((r.key.startsWith('add') && r.key !== 'addfree') || (r.run != null && r.size !== r.run.cable_size))))
    // Cables taken off this splice: remove their entries.
    for (const k of gone) for (const e of entries.filter((e) => (e.cable_key ?? (e.run_id ? `run:${e.run_id}` : `size:${e.cable_size}`)) === k)) onDeleteEntry(e)
    const c = num(coil) ?? autoCoil()
    if (!filled.length && c === null && num(coilIn) === null && num(coilOut) === null && !notes.trim()) {
      if (tailEntries.length) { rememberCrew(crewName, crew); onSaveEntries(tailEntries) }
      onClose(); return
    }
    rememberCrew(crewName, crew)
    const base = {
      print_id: loc.print_id, location_id: loc.id, page: loc.page, work_date: date, crew_name: crew.trim() || null,
      author: me.id, author_name: me.name, created_at: new Date().toISOString(),
    }
    const list: Entry[] = (filled.length ? filled : [rows[0]]).map((r, i) => ({
      ...base, id: crypto.randomUUID(), run_id: r.run?.id ?? null, cable_size: r.size || null, cable_key: r.ck ?? null,
      footage: num(r.ft) ?? autoFt(r), coil: i === 0 ? c : null, notes: i === 0 ? notes.trim() || null : null,
      reading: num(r.rd), reading_out: num(r.rdOut),
      coil_in: i === 0 ? num(coilIn) : null, coil_out: i === 0 ? num(coilOut) : null,
    }))
    onSaveEntries([...list, ...tailEntries])
    onClose()
  }

  /** Tie each terminal with an end tic mark to this splice (untie any taken off), and build its end-mark entry. */
  function saveTails(): Entry[] {
    if (kind !== 'splice') return []
    const link = (t: TermInfo, on: boolean) =>
      onSaveLoc({ ...t.loc, callout: { dx: NaN, dy: NaN, ...(t.loc.callout ?? {}), ends_at: on ? loc.id : null } })
    for (const id of dropped) { const t = terminals.find((x) => x.loc.id === id); if (t?.loc.callout?.ends_at === loc.id) link(t, false) }
    const out: Entry[] = []
    for (const t of listed) {
      const end = num(ends[t.loc.id] ?? '')
      if (end === null) continue
      if (t.loc.callout?.ends_at !== loc.id) link(t, true)
      out.push({
        id: crypto.randomUUID(), print_id: t.loc.print_id, location_id: t.loc.id, run_id: null, page: t.loc.page,
        work_date: date, crew_name: crew.trim() || null, cable_size: 'Tail',
        // The tail's length is counted once, on whichever end is entered second.
        footage: t.start != null ? Math.abs(end - t.start) : null, coil: null, notes: null,
        reading: null, reading_out: end, coil_in: null, coil_out: null,
        author: me.id, author_name: me.name, created_at: new Date().toISOString(),
      })
    }
    return out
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
          <label>{isTerm ? 'Terminal ID' : isSplice ? 'Splice at' : 'Pole #'}
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={isTerm ? 'e.g. F1' : 'e.g. P.14'} />
          </label>
          <label>Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
          <label>Crew<input value={crew} onChange={(e) => setCrew(e.target.value)} placeholder="Crew name" /></label>
        </div>

        {isSplice && (
          <div className="entryrows">
            <b>Terminals at this splice <span className="muted small">type each end tic mark</span></b>
            {!listed.length && <p className="muted small">No terminal pins waiting for an end mark. Drop terminal pins with their starting tic marks first.</p>}
            {listed.map((t) => {
              const here = t.loc.callout?.ends_at === loc.id
              const typed = num(ends[t.loc.id] ?? ''), end = typed ?? (here ? t.end : null)
              const len = end != null && t.start != null && Number.isFinite(end) ? Math.abs(end - t.start) : null
              return (
                <div key={t.loc.id} className="entryrow">
                  <div className="what">
                    <b>{t.name}{t.loc.page !== loc.page && <span className="muted small"> · page {t.loc.page}</span>}</b>
                    <span className="muted">start {t.start ?? '—'}{len != null && <> · tail <b>{len.toLocaleString()}'</b></>}</span>
                  </div>
                  <label className="seq">End
                    <input inputMode="decimal" value={ends[t.loc.id] ?? ''} placeholder={here && t.end != null ? String(t.end) : 'mark'} aria-label={`${t.name} end tic mark`}
                      onChange={(e) => setEnds({ ...ends, [t.loc.id]: e.target.value })} />
                  </label>
                  {here && <button type="button" className="small" aria-label={`${t.name} doesn't end here`} title="Doesn't end here"
                    onClick={() => setDropped([...dropped, t.loc.id])}>✕</button>}
                </div>
              )
            })}
          </div>
        )}

        <div className="entryrows">
          {rows.map((r) => (
            <div key={r.key} className="entryrow">
              <div className="what">
                {r.run && !isSplice ? <b>{r.size}</b> : (
                  <select value={r.size} onChange={(e) => setRow(r.key, r.auto ? { size: e.target.value, ck: newName(e.target.value, rows.filter((x) => x.key !== r.key)) } : { size: e.target.value })} aria-label="Cable size">
                    {[...new Set([r.size, ...sizes, ...CABLE_SIZES, 'Tail'])].filter(Boolean).map((s) => <option key={s}>{s}</option>)}
                  </select>
                )}
                {r.key.startsWith('add') && (
                  <select value={r.ck ?? ''} aria-label="Which cable" title="Pick the same cable name at every pole it passes"
                    onChange={(e) => setRow(r.key, e.target.value === '__new' ? { ck: newName(r.size, rows.filter((x) => x.key !== r.key)), auto: true } : { ck: e.target.value, auto: false, size: cables.find((c) => c.key === e.target.value)?.size ?? r.size })}>
                    <option value={r.ck ?? ''}>{cableName(r.ck) ?? r.ck}{r.auto ? ' (new)' : ''}</option>
                    {cables.filter((c) => c.key !== r.ck && !rows.some((x) => x.ck === c.key)).sort((a, b) => (a.size === r.size ? 0 : 1) - (b.size === r.size ? 0 : 1) || a.label.localeCompare(b.label, undefined, { numeric: true }))
                      .map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                    {!r.auto && <option value="__new">New cable</option>}
                  </select>
                )}
                {r.key.startsWith('saved:') && cableName(r.ck) && <b className="small">{cableName(r.ck)}</b>}
                <span className="muted">
                  {isSplice && r.run && r.size !== r.run.cable_size && <>changed from {r.run.cable_size} · </>}
                  {!r.run && r.key.startsWith('add') && r.key !== 'addfree' && 'added cable · '}
                  {r.run ? `span${r.to ? ` to ${r.to}` : ''}` : isTerm ? 'tail footage' : r.ck ? 'same name at every pin it passes' : 'footage placed'}
                  {r.planned != null && <> · planned <b>{r.planned}'</b></>}
                </span>
              </div>
              <label className="seq">{isSplice ? 'P.' : isTerm ? 'Tail seq #' : 'Seq #'}
                <input inputMode="decimal" value={r.rd} onChange={(e) => setRow(r.key, { rd: e.target.value })} placeholder={r.prevP != null ? String(r.prevP) : 'mark'} aria-label="Sequential footage mark" />
              </label>
              {isSplice && (
                <label className="seq">T.
                  <input inputMode="decimal" value={r.rdOut} onChange={(e) => setRow(r.key, { rdOut: e.target.value })} placeholder={r.prevT != null ? String(r.prevT) : 'mark'} aria-label="Second sequential mark" />
                </label>
              )}
              {/* A named cable's footage comes from its tic marks at each pin, so there are no feet to type. */}
              {!r.ck && <input inputMode="decimal" value={r.ft} onChange={(e) => setRow(r.key, { ft: e.target.value })}
                placeholder={autoFt(r) != null ? String(autoFt(r)) : r.planned != null ? String(r.planned) : 'feet'} aria-label="Feet placed" />}
              {r.planned != null && !r.ft && autoFt(r) == null && (
                <button type="button" className="small" onClick={() => setRow(r.key, { ft: String(r.planned) })}>= plan</button>
              )}
              {autoFt(r) != null && !r.ft && <span className="muted small">{autoFt(r)}' from {r.to} mark {other(r)}</span>}
              {((r.key.startsWith('add') && r.key !== 'addfree') || r.key.startsWith('saved:')) && <button type="button" className="small" aria-label="Remove this cable"
                onClick={() => {
                  if (r.key.startsWith('saved:') && !confirm(`Take this ${r.size} cable off the ${isSplice ? 'splice' : 'pole'}? Its tic marks here are deleted when you save.`)) return
                  if (r.key.startsWith('saved:')) setGone((g) => [...g, r.key.slice(6)])
                  setRows((rs) => rs.filter((x) => x.key !== r.key))
                }}>✕</button>}
            </div>
          ))}
          {!isTerm && (
            <button type="button" className="small" onClick={() => setRows((rs) => [...rs,
              { key: `add${Date.now()}`, run: null, planned: null, to: null, toId: null, ft: '', rd: '', rdOut: '', ...nextCable(rs, sizes[0] ?? '144F') }])}>+ Add cable at this {isSplice ? 'splice' : 'pole'}</button>
          )}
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
