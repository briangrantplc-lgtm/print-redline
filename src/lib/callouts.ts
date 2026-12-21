import type { Callout, Entry, Loc, Offset, Pt } from './types'

/**
 * Middletown-style as-built callouts: a yellow box with black Helvetica text beside each
 * pole, terminal or splice, joined to the pin by an orange leader with an open arrow.
 * All sizes are PDF points (viewport units at scale 1), so the screen and the exported PDF match.
 */
export const CALLOUT = { font: 12, line: 13.8, pad: 2.5, minW: 58, gap: 12, fill: '#ffff80', text: '#000000', leader: '#ff8000', leaderW: 1 }

export type CalloutKey = 'main' | 'coil'
export type CalloutBox = {
  key: CalloutKey; lines: string[]
  x0: number; y0: number; x1: number; y1: number
  leader: Pt[]           // from the box to the pin
  arrow: [Pt, Pt, Pt]    // open arrowhead at the pin: wing, tip, wing
}

// Helvetica advance widths (per 1pt of font size) for the characters callouts use.
const W: Record<string, number> = { '.': 0.278, ':': 0.278, ',': 0.278, ' ': 0.278, '-': 0.333, "'": 0.191, '/': 0.278, '#': 0.556 }
function charW(c: string) {
  if (W[c] != null) return W[c]
  if (/[0-9]/.test(c)) return 0.556
  if (/[MW]/.test(c)) return 0.833
  if (/[A-Z]/.test(c)) return 0.667
  if (/[il]/.test(c)) return 0.222
  if (/[mw]/.test(c)) return 0.8
  return 0.53
}
export const textWidth = (s: string, size = CALLOUT.font) => [...s].reduce((t, c) => t + charW(c), 0) * size

const fmt = (n: number | null | undefined) => (n == null ? '' : String(n))
const count = (size: string | null) => {
  const m = size?.match(/^(\d+)\s*F?$/i)
  return m ? `${m[1]}CT` : size || ''
}

/** Latest entry for each cable at a pin (by run, else cable size), oldest group first. */
function latest(entries: Entry[], has: (e: Entry) => boolean) {
  const sorted = [...entries].filter(has).sort((a, b) => (a.work_date + (a.created_at ?? '')).localeCompare(b.work_date + (b.created_at ?? '')))
  const m = new Map<string, Entry>()
  for (const e of sorted) { const k = e.run_id ?? e.cable_size ?? ''; m.delete(k); m.set(k, e) }
  return [...m.values()]
}

/** The text of a pin's callout(s), built from what the crew entered (or typed over by hand). */
export function calloutText(loc: Loc, entries: Entry[]): Record<CalloutKey, string[]> {
  const mine = entries.filter((e) => e.location_id === loc.id && !e.deleted)
  const coils = latest(mine, (e) => e.coil_in != null || e.coil_out != null)
  const coilLines = (e: Entry) => [`IN:${fmt(e.coil_in)}`, `OUT:${fmt(e.coil_out)}`]
  let main: string[] = []
  let coil: string[] = []

  if (loc.kind === 'splice') {
    // e.g. 144CT / P.1850 / T.1750, or 144CT / IN:3246 / OUT:3346 for a coil in the splice
    for (const e of latest(mine, (e) => e.reading != null || e.reading_out != null || e.coil_in != null || e.coil_out != null)) {
      main.push(count(e.cable_size))
      if (e.reading != null || e.reading_out != null) main.push(`P.${fmt(e.reading)}`, `T.${fmt(e.reading_out)}`)
      if (e.coil_in != null || e.coil_out != null) main.push(...coilLines(e))
    }
  } else {
    const reads = latest(mine, (e) => e.reading != null)
    const id = loc.kind === 'terminal' && loc.label ? `${loc.label.trim()}:` : ''
    main = reads.map((e) => (reads.length > 1 && !id ? `${e.cable_size ?? ''}:${e.reading}` : `${id}${e.reading}`))
    if (coils.length) coil = coilLines(coils[coils.length - 1])
  }

  const typed = loc.callout?.text?.trim()
  if (typed) main = typed.split(/\r?\n/).map((s) => s.trimEnd())
  return { main, coil }
}

const boxSize = (lines: string[]) => ({
  w: Math.max(CALLOUT.minW, Math.max(...lines.map((l) => textWidth(l))) + CALLOUT.pad * 2 + 2),
  h: lines.length * CALLOUT.line + CALLOUT.pad * 2,
})

/** Where the boxes go: beside the pin by default, or wherever the crew dragged them. */
export function defaultOffset(key: CalloutKey, mainLines: string[]): Offset {
  const first = -(CALLOUT.pad + CALLOUT.line / 2)
  if (key === 'main' || !mainLines.length) return { dx: CALLOUT.gap, dy: first }
  return { dx: CALLOUT.gap, dy: first + boxSize(mainLines).h + 4 }
}

export function offsetOf(c: Callout | null | undefined, key: CalloutKey, mainLines: string[]): Offset {
  const o = key === 'main' ? c : c?.coil
  return o && Number.isFinite(o.dx) && Number.isFinite(o.dy) ? { dx: o.dx, dy: o.dy } : defaultOffset(key, mainLines)
}

function box(key: CalloutKey, lines: string[], pin: Pt, off: Offset): CalloutBox {
  const { w, h } = boxSize(lines)
  const x0 = pin[0] + off.dx, y0 = pin[1] + off.dy, x1 = x0 + w, y1 = y0 + h
  // The leader leaves the side of the box facing the pin, level with the first line, with a short tail.
  const left = pin[0] <= (x0 + x1) / 2
  const ay = y0 + CALLOUT.pad + CALLOUT.line / 2
  const ax = left ? x0 : x1
  const knee: Pt = [ax + (left ? -6 : 6), ay]
  const leader: Pt[] = Math.hypot(pin[0] - knee[0], pin[1] - knee[1]) < 3 ? [[ax, ay], pin] : [[ax, ay], knee, pin]
  const from = leader[leader.length - 2]
  const ang = Math.atan2(from[1] - pin[1], from[0] - pin[0]), L = 6, s = 0.45
  const arrow: [Pt, Pt, Pt] = [[pin[0] + L * Math.cos(ang + s), pin[1] + L * Math.sin(ang + s)], pin, [pin[0] + L * Math.cos(ang - s), pin[1] + L * Math.sin(ang - s)]]
  return { key, lines, x0, y0, x1, y1, leader, arrow }
}

/**
 * Callouts for every pin on a page. Boxes the crew has not dragged yet are nudged down
 * so they don't sit on top of each other.
 */
export function layoutPage(locs: Loc[], entries: Entry[], drag?: { loc: string; key: CalloutKey; off: Offset } | null) {
  const placed: CalloutBox[] = []
  const out: { loc: Loc; box: CalloutBox }[] = []
  const hits = (b: CalloutBox) => placed.some((o) => b.x0 < o.x1 + 1 && o.x0 < b.x1 + 1 && b.y0 < o.y1 + 1 && o.y0 < b.y1 + 1)
  // Boxes with a fixed spot go first so the automatic ones move around them.
  const fixed = (l: Loc) => (l.callout && Number.isFinite(l.callout.dx) ? 0 : 1)
  for (const l of [...locs].filter((l) => !l.deleted).sort((a, b) => fixed(a) - fixed(b))) {
    const t = calloutText(l, entries)
    for (const key of ['main', 'coil'] as CalloutKey[]) {
      if (!t[key].length) continue
      const stored = key === 'main' ? l.callout : l.callout?.coil
      const dragging = drag?.loc === l.id && drag.key === key
      let off = dragging ? drag.off : offsetOf(l.callout, key, t.main)
      let b = box(key, t[key], [l.x, l.y], off)
      if (!dragging && !(stored && Number.isFinite(stored.dx))) {
        for (let k = 0; k < 12 && hits(b); k++) {
          off = { dx: off.dx, dy: off.dy + (b.y1 - b.y0) + 2 }
          b = box(key, t[key], [l.x, l.y], off)
        }
      }
      placed.push(b); out.push({ loc: l, box: b })
    }
  }
  return out
}

/** The latest sequential mark entered at a pin for a cable run (used to work out span footage). */
export function lastReading(entries: Entry[], locId: string, runId: string | null): number | null {
  const l = latest(entries.filter((e) => e.location_id === locId && !e.deleted && (!runId || e.run_id === runId)), (e) => e.reading != null)
  return l.length ? l[l.length - 1].reading! : null
}
