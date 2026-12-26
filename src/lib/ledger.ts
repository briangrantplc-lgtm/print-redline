import type { Entry, Loc, Run, TermType } from './types'
import { computeFootage, type SpanCalc, type TailCalc, type Who } from './footage'
import { cablePass } from './edits'
import { addDays, billingDay, weekStart } from './dates'

/**
 * What to bill on which day. A billing week locks when it ends: nothing entered, changed or deleted afterwards can
 * alter it, so downloading an old week again always gives the same units.
 *  - Work bills on the day it was first finished. Changes made before that week ends are simply part of it.
 *  - Later changes bill only the difference, in the week they are made.
 *  - Work typed in after its own week locked bills in full, in the week it is typed in.
 * It works by replaying the history the database keeps (0008_billing_lock.sql) week by week: the finished work as it
 * stood at the end of each week, compared with the week before.
 */

/** One version of a row, as the database recorded it at that moment. */
export type Version = { id: number; at: string; row_id: string } & (
  { kind: 'entries'; data: Entry } | { kind: 'locations'; data: Loc } | { kind: 'runs'; data: Run })

export type Finished = { ft: number; type: TermType | null }
export type Work = {
  term: Loc | null; run: Run | null        // one of the two
  from: Loc | null; to: Loc | null         // cable: the span's two pins (none when a whole run is compared)
  who: Who; first: Who                     // the day and crew it bills on, and the ones that first finished it
  was: Finished | null; now: Finished | null   // null = not finished
  change: boolean                          // false: new work, in its own week
}

type Item = { key: string; group: string; tail: TailCalc | null; span: SpanCalc | null; is: Finished; who: Who; used: Entry[]; places: string[] }

export function replayWork(history: Version[]): Work[] {
  const rows = new Map<string, { v: Version; day: string }[]>()
  for (const v of [...history].sort((a, b) => a.id - b.id)) rows.set(v.row_id, [...(rows.get(v.row_id) ?? []), { v, day: billingDay(v.at) }])
  // A mark dated ahead counts from its own date.
  const counts = (v: Version, day: string) => (v.kind === 'entries' && v.data.work_date > day ? v.data.work_date : day)

  const weeks = [...new Set([...rows.values()].flat().map(({ v, day }) => weekStart(counts(v, day))))].sort()
  const seen = new Map<string, Item>()     // every item ever finished, as first finished
  let before = new Map<string, Item>()
  const out: Work[] = []

  for (const week of weeks) {
    const end = addDays(week, 6)
    const entries: Entry[] = [], locs: Loc[] = [], runs: Run[] = []
    for (const list of rows.values()) {
      const last = list.filter((x) => x.day <= end).pop()?.v
      if (!last) continue
      if (last.kind === 'locations') locs.push(last.data)
      else if (last.kind === 'runs') runs.push(last.data)
      else if (last.data.work_date <= end) entries.push(last.data)
    }
    const f = computeFootage(runs, locs, entries)
    const now = new Map<string, Item>()
    const put = (i: Item) => now.set(i.key, i)
    for (const t of f.tails) if (t.who && t.ft != null)
      put({ key: `t:${t.term.id}`, group: `t:${t.term.id}`, tail: t, span: null, is: { ft: t.ft, type: t.type }, who: t.who, used: t.used, places: [t.term.id] })
    for (const r of f.runs) r.spans.forEach((s, i) => {
      if (!s.who || s.ft == null) return
      // Spans of a named cable follow the order of its marks, so they go by their two pins (and which pass), not by position.
      const pin = (l: Loc | null, e?: Entry) => `${l?.id}${cablePass(e?.cable_key) > 1 ? `#${cablePass(e?.cable_key)}` : ''}`
      const key = `r:${r.run.id}:${r.run.points.length ? i : `${pin(s.a, s.used[0])}>${pin(s.b, s.used[1])}`}`
      put({ key, group: `r:${r.run.id}`, tail: null, span: s, is: { ft: s.ft, type: null }, who: s.who, used: s.used, places: [r.run.id, s.a?.id, s.b?.id].filter((x): x is string => !!x) })
    })

    /** The day and crew behind a change: the newest mark it uses from this week, else what else happened to it this week. */
    const changed = (items: Item[], first: Who): Who => {
      const mine = (day: string) => day >= week && day <= end
      let day = '', by: Entry | null = null
      for (const e of items.flatMap((i) => i.used)) for (const x of rows.get(e.id) ?? []) {
        const d = counts(x.v, x.day)
        if (mine(d) && d >= day) { day = d; by = e }
      }
      if (by) return { date: day, crew: by.crew_name || first.crew, worker: by.author_name || first.worker }
      const places = new Set(items.flatMap((i) => i.places))
      for (const pass of ['pins', 'marks'] as const) {
        for (const x of [...rows.values()].flat()) {
          const hit = pass === 'pins' ? x.v.kind !== 'entries' && places.has(x.v.row_id) : x.v.kind === 'entries' && places.has(x.v.data.location_id ?? '')
          if (hit && mine(x.day) && x.day > day) day = x.day
        }
        if (day) break
      }
      return { date: day || week, crew: first.crew, worker: first.worker }
    }
    const difference = (items: Item[], first: Item, was: Finished | null, is: Finished | null, whole = false) =>
      out.push({ term: (items[0].tail ?? first.tail)?.term ?? null, run: first.span?.run ?? null, from: whole ? null : first.span?.a ?? null, to: whole ? null : first.span?.b ?? null,
        who: changed(items, first.who), first: first.who, was, now: is, change: true })

    // A pin added in the middle of a named cable splits one span in two: compare that whole cable instead of its spans.
    const regrouped = new Set([...before.values()].filter((b) => b.span && !now.has(b.key)).map((b) => b.group))
    for (const g of regrouped) {
      const a = [...before.values()].filter((x) => x.group === g), b = [...now.values()].filter((x) => x.group === g)
      const sum = (l: Item[]): Finished | null => (l.length ? { ft: l.reduce((t, x) => t + x.is.ft, 0), type: null } : null)
      if (sum(a)?.ft !== sum(b)?.ft) difference([...b, ...a.filter((x) => !now.has(x.key))], seen.get(a[0].key)!, sum(a), sum(b), true)
      for (const x of b) if (!seen.has(x.key)) seen.set(x.key, x)
    }

    for (const key of new Set([...before.keys(), ...now.keys()])) {
      const a = before.get(key), b = now.get(key)
      if (regrouped.has((a ?? b)!.group)) continue
      const first = seen.get(key)
      if (b && !first) {
        seen.set(key, b)
        if (b.who.date >= week) out.push({ term: b.tail?.term ?? null, run: b.span?.run ?? null, from: b.span?.a ?? null, to: b.span?.b ?? null, who: b.who, first: b.who, was: null, now: b.is, change: false })
        else difference([b], b, null, b.is)   // its own week has already locked
      } else if (a?.is.ft !== b?.is.ft || a?.is.type !== b?.is.type) difference([b ?? a!], first!, a?.is ?? null, b?.is ?? null)
    }
    before = now
  }
  return out
}
