import type { Entry, Loc, Run } from './types'
import { computeFootage, type SpanCalc, type TailCalc, type Who } from './footage'
import { addDays, monday } from './dates'

/**
 * What to bill on which day, so that a week that was already billed never changes when a mark is corrected later.
 *  - Work bills on the day it was first finished. Corrections made before that week ends are simply part of it.
 *  - A correction made in a later week leaves the first week alone and bills only the difference, on the day it was made.
 * It works by replaying the marks week by week: the footage as it stood at the end of each week, compared with the week before.
 */

export type Work = {
  tail: TailCalc | null; run: Run | null   // one of the two
  from: Loc | null; to: Loc | null         // cable: the span's two pins (none when a whole run is compared)
  who: Who; first: Who                     // the day and crew it bills on, and the ones that first finished it
  was: number | null; now: number | null   // feet before and after; null = not finished
  change: boolean                          // a difference on work from an earlier week
  late: string | null                      // the day it was typed in, when that was after its week had ended
}

/** `removed` holds deleted entries: without them, deleting a mark and typing it again would look like new work. */
export function replayWork(runs: Run[], locs: Loc[], entries: Entry[], removed: Entry[] = []): Work[] {
  const localDay = (ts?: string) => { const d = new Date(ts ?? ''); return isNaN(+d) ? '' : d.toLocaleDateString('en-CA') }
  const max = (a: string, b: string) => (a > b ? a : b)

  // "Delete all footage" stamps every row with one time. Those start over from zero, so they are left out here.
  const stamps = new Map<string, number>()
  for (const e of removed) stamps.set(e.updated_at ?? '', (stamps.get(e.updated_at ?? '') ?? 0) + 1)
  const marks = [...entries.filter((e) => !e.deleted), ...removed.filter((e) => e.updated_at && stamps.get(e.updated_at) === 1)].map((e) => {
    const known = max(e.work_date, localDay(e.created_at))
    return { e: { ...e, deleted: false }, known, gone: e.deleted ? max(known, localDay(e.updated_at)) : null }
  })
  const knownDay = new Map(marks.map((m) => [m.e.id, m.known]))
  const weeks = [...new Set(marks.flatMap((m) => (m.gone ? [m.known, m.gone] : [m.known])).map((d) => monday(d)))].sort()

  type Item = { key: string; group: string; tail: TailCalc | null; span: SpanCalc | null; ft: number; who: Who; used: Entry[]; places: (string | undefined)[] }
  const seen = new Map<string, Item>()     // every item ever finished, as first finished
  let before = new Map<string, Item>()
  const out: Work[] = []

  for (const week of weeks) {
    const end = addDays(week, 6)
    const f = computeFootage(runs, locs, marks.filter((m) => m.known <= end && !(m.gone && m.gone <= end)).map((m) => m.e))
    const now = new Map<string, Item>()
    for (const t of f.tails) if (t.who && t.ft != null) now.set(`t:${t.term.id}`, { key: `t:${t.term.id}`, group: `t:${t.term.id}`, tail: t, span: null, ft: t.ft, who: t.who, used: t.used, places: [t.term.id] })
    for (const r of f.runs) r.spans.forEach((s, i) => {
      if (!s.who || s.ft == null) return
      // Spans of a named cable follow the order of its marks, so they go by their two pins, not by position.
      const key = `r:${r.run.id}:${r.run.points.length ? i : `${s.a?.id}>${s.b?.id}`}`
      now.set(key, { key, group: `r:${r.run.id}`, tail: null, span: s, ft: s.ft, who: s.who, used: s.used, places: [s.a?.id, s.b?.id] })
    })

    /** The day and crew of the newest mark, or deletion, this week that touched these items. */
    const changed = (items: Item[], first: Who): Who => {
      let day = '', by: Entry | null = null
      for (const e of items.flatMap((i) => i.used)) { const k = knownDay.get(e.id)!; if (k >= week && k <= end && k >= day) { day = k; by = e } }
      const places = new Set(items.flatMap((i) => i.places))
      if (!by) for (const m of marks) if (m.gone && m.gone >= week && m.gone <= end && places.has(m.e.location_id ?? undefined)) day = max(day, m.gone)
      return { date: day || week, crew: by?.crew_name || first.crew, worker: by?.author_name || first.worker }
    }
    const difference = (items: Item[], first: Item, was: number | null, nowFt: number | null, whole = false) =>
      out.push({ tail: first.tail, run: first.span?.run ?? null, from: whole ? null : first.span?.a ?? null, to: whole ? null : first.span?.b ?? null,
        who: changed(items, first.who), first: first.who, was, now: nowFt, change: true, late: null })

    // A pin added in the middle of a named cable splits one span in two: compare that whole cable instead of its spans.
    const regrouped = new Set([...before.values()].filter((b) => b.span && !now.has(b.key)).map((b) => b.group))
    for (const g of regrouped) {
      const a = [...before.values()].filter((x) => x.group === g), b = [...now.values()].filter((x) => x.group === g)
      const sum = (l: Item[]) => l.reduce((t, x) => t + x.ft, 0)
      if (sum(a) !== sum(b)) difference([...b, ...a.filter((x) => !now.has(x.key))], seen.get(a[0].key)!, sum(a), b.length ? sum(b) : null, true)
      for (const x of b) if (!seen.has(x.key)) seen.set(x.key, x)
    }

    for (const key of new Set([...before.keys(), ...now.keys()])) {
      const a = before.get(key), b = now.get(key), first = seen.get(key)
      if (regrouped.has((a ?? b)!.group)) continue
      if (b && !first) {
        seen.set(key, b)
        const typed = b.used.reduce((d, e) => max(d, knownDay.get(e.id)!), '')
        out.push({ tail: b.tail, run: b.span?.run ?? null, from: b.span?.a ?? null, to: b.span?.b ?? null, who: b.who, first: b.who, was: null, now: b.ft,
          change: false, late: monday(typed) > monday(b.who.date) ? typed : null })
      } else if (a?.ft !== b?.ft) difference([b ?? a!], first!, a?.ft ?? null, b?.ft ?? null)
    }
    before = now
  }
  return out
}
