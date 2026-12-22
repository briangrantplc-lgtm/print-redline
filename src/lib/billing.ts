import type { Workbook, Worksheet, Cell } from 'exceljs'
import { supabase } from './supabase'
import type { Who } from './footage'
import { loadPart } from './update'
import { weekStart } from './dates'
import { replayWork, type Finished } from './ledger'
import type { ReportData } from './report'
import { TERM_TYPE_NAME, type TermType } from './types'

/**
 * Weekly billing: turns finished cable runs and terminals into billing codes by day, and fills in the
 * crew's own billing template (one sheet per week, six day blocks per sheet, rates on "Sheet2").
 * The template holds pay rates, so it lives in storage that only the crew's
 * admins can open (0007_admin_crew_roles.sql), never in the app itself.
 */

export const BILL_CODES = {
  cable: 'FP22D',                                                                   // place aerial cable, per ft
  tail: { primary: 'FP033A', secondary: 'FP034A' } as Record<TermType, string>,     // terminal tail, per ft
  install: 'FP015',                                                                 // fiber terminal installation, each
}
/** FP033A / FP034A pay only for the tail feet past the first 25'. */
export const FREE_TAIL_FT = 25

export type BillLine = {
  id: string  // the terminal or cable run
  date: string; crew: string; type: 'Cable' | 'Terminal'; item: string; print: string; page: number
  code: string | null; qty: number; note?: string
}
/** Billed after its own week locked: a change to earlier work (old and new), or work typed in late (no old). */
export type BillChange = { date: string; crew: string; type: 'Cable' | 'Terminal'; item: string; print: string; page: number; first: string
  was: Finished | null; now: Finished | null }

/** "250' Secondary", or "not finished". */
export const finished = (x: Finished | null, cable = false) =>
  x ? `${x.ft}'${cable ? '' : ` ${x.type ? TERM_TYPE_NAME[x.type] : 'type not set'}`}` : 'not finished'

/**
 * One line per cable run per day and crew, and the lines for each terminal, on the day it was first finished.
 * Whatever happens after a week has locked adds only the difference, on the day it happens (see ledger.ts).
 */
export function billing(d: ReportData, names: Map<string, string>, keep: (w: Who) => boolean = () => true): { lines: BillLine[]; changes: BillChange[] } {
  const file = new Map(d.prints.map((p) => [p.id, p.file_name]))
  const lines: BillLine[] = [], changes: BillChange[] = [], cable = new Map<string, BillLine>()
  const round = (n: number) => Math.round(n * 100) / 100
  /** Units of each code for a terminal as it stands. */
  const units = (x: Finished | null): Record<string, number> => (!x?.type ? {}
    : { [BILL_CODES.install]: 1, [BILL_CODES.tail[x.type]]: Math.max(0, x.ft - FREE_TAIL_FT) })

  for (const w of replayWork(d.history)) {
    if (!keep(w.who)) continue
    const on = (w.term ?? w.run)!, isCable = !w.term
    const span = w.from && w.to ? `${names.get(w.from.id) ?? w.from.label ?? ''} to ${names.get(w.to.id) ?? w.to.label ?? ''}` : ''
    const base = { id: on.id, date: w.who.date, crew: w.who.crew, type: isCable ? 'Cable' as const : 'Terminal' as const, print: file.get(on.print_id) ?? '', page: on.page,
      item: w.term ? names.get(w.term.id) ?? w.term.label ?? '' : [w.run!.cable_size, w.run!.label].filter(Boolean).join(' · ') }
    const why = !w.change ? '' : !w.was ? `Added after its week was billed, work dated ${w.first.date}`
      : `Changed after its week was billed: ${isCable && span ? `${span}, ` : ''}${finished(w.was, isCable)} is now ${finished(w.now, isCable)}, first finished ${w.first.date}`
    if (w.change) changes.push({ ...base, item: span ? `${base.item} (${span})` : base.item, first: w.first.date, was: w.was, now: w.now })

    if (isCable) {
      const qty = round((w.now?.ft ?? 0) - (w.was?.ft ?? 0))
      if (!qty) continue
      if (w.change) { lines.push({ ...base, code: BILL_CODES.cable, qty, note: why }); continue }
      const k = `${w.run!.id}|${base.date}|${base.crew}`, line = cable.get(k)
      if (line) line.qty = round(line.qty + qty)
      else { const l = { ...base, code: BILL_CODES.cable, qty }; cable.set(k, l); lines.push(l) }
      continue
    }
    if (w.now && !w.now.type && !w.was) { lines.push({ ...base, code: null, qty: w.now.ft, note: 'Not billed: mark this terminal Primary or Secondary' }); continue }
    const was = units(w.was), now = units(w.now)
    for (const code of new Set([...Object.keys(was), ...Object.keys(now)])) {
      const qty = round((now[code] ?? 0) - (was[code] ?? 0))
      const tail = code !== BILL_CODES.install && w.now ? `${w.now.ft}' tail, less the first ${FREE_TAIL_FT}'` : ''
      if (qty) lines.push({ ...base, code, qty, note: [w.was ? '' : tail, why].filter(Boolean).join('. ') || undefined })
    }
  }
  const order = (a: BillLine | BillChange, b: BillLine | BillChange) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type) || a.item.localeCompare(b.item, undefined, { numeric: true })
  return { lines: lines.sort(order), changes: changes.sort(order) }
}

export type DayTotal = { date: string; code: string; qty: number }
/** Total units of each code on each day. */
export function dayTotals(lines: BillLine[]): DayTotal[] {
  const m = new Map<string, DayTotal>()
  for (const l of lines) {
    if (!l.code) continue
    const k = `${l.date}|${l.code}`
    const t = m.get(k) ?? { date: l.date, code: l.code, qty: 0 }
    t.qty = Math.round((t.qty + l.qty) * 100) / 100
    m.set(k, t)
  }
  return [...m.values()].filter((t) => t.qty)
}

// ---- the template file -------------------------------------------------------------------------

export type TemplateRef = { path: string; name: string }
const files = () => supabase.storage.from('billing')

/** The crew's newest billing template, if one was uploaded. */
export async function findTemplate(crewId: string): Promise<TemplateRef | null> {
  const { data, error } = await files().list(crewId, { limit: 1, sortBy: { column: 'name', order: 'desc' } })
  if (error) throw error
  const f = data?.[0]
  return f ? { path: `${crewId}/${f.name}`, name: f.name.replace(/^\d+_/, '') } : null
}

export async function downloadTemplate(t: TemplateRef): Promise<ArrayBuffer> {
  const { data, error } = await files().download(t.path)
  if (error) throw error
  return data.arrayBuffer()
}

/** Saves a new template for the crew's admins. Older ones are kept; the newest is used. */
export async function uploadTemplate(crewId: string, file: File): Promise<TemplateRef> {
  const ExcelJS = (await loadPart(() => import('exceljs'))).default
  const wb = new ExcelJS.Workbook()
  try { await wb.xlsx.load(await file.arrayBuffer()) } catch { throw new Error("That file isn't an Excel workbook (.xlsx).") }
  checkTemplate(wb)
  const safe = file.name.replace(/[^\w.-]+/g, '_')
  const path = `${crewId}/${Date.now()}_${safe}`
  const { error } = await files().upload(path, file, { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  if (error) throw error
  return { path, name: safe }
}

// ---- filling it in -----------------------------------------------------------------------------

const RATES = 'Sheet2'
const DETAIL = 'Billing detail'
const BLOCK_COLS = [1, 13, 25]      // A, M, Y: the first column of each day block
const BLOCK_ROWS = [1, 19]          // the "Date" row of each day block
const LINES_PER_DAY = 14            // rows 3-16; the last row of a block is a flat add-on, not units x price

const text = (c: Cell) => String(c.value ?? '').trim()
const isWeek = (ws: Worksheet) => text(ws.getCell('A1')).toLowerCase() === 'date' && text(ws.getCell('A2')).toLowerCase() === 'codes'

function rateTable(ws: Worksheet) {
  const m = new Map<string, { name: string; rate: number; unit: string }>()
  ws.eachRow((row) => {
    const code = text(row.getCell('J')).toUpperCase()
    if (code && !m.has(code)) m.set(code, { name: text(row.getCell('K')), rate: Number(row.getCell('R').value) || 0, unit: text(row.getCell('S')).toUpperCase() })
  })
  return m
}

function checkTemplate(wb: Workbook) {
  const rates = wb.getWorksheet(RATES)
  const weeks = wb.worksheets.filter(isWeek)
  if (!rates || !weeks.length) throw new Error('That file doesn\'t look like the weekly billing template: it needs week sheets with "Date" and "Codes" at the top left, and the rate list on "Sheet2".')
  const table = rateTable(rates)
  const missing = [BILL_CODES.cable, BILL_CODES.install, ...Object.values(BILL_CODES.tail)].filter((c) => !table.get(c)?.rate)
  if (missing.length) throw new Error(`The billing template has no rate on Sheet2 for ${missing.join(', ')}.`)
  return { weeks, table }
}

const excelDate = (d: string) => new Date(`${d}T00:00:00Z`)

/** Fill the template already loaded in `wb` with these lines, and add a sheet listing what makes up each number. */
export function fillBilling(wb: Workbook, lines: BillLine[]) {
  const { weeks, table } = checkTemplate(wb)

  // The template's prices look up a rate list in another workbook on someone's computer. Use its own Sheet2.
  // Excel also stores copied-down formulas as links to the first one: read them all, then write each out in full.
  const formulas: [Cell, string][] = []
  for (const ws of weeks) ws.eachRow((row) => row.eachCell((c) => { if (c.formula && !(c.isMerged && c.master !== c)) formulas.push([c, c.formula]) }))
  for (const [c, f] of formulas) c.value = { formula: f.replace(/\[\d+\]Sheet2!/g, `${RATES}!`) } as Cell['value']

  // exceljs reads a table with a normal header row as having none, which makes Excel offer to repair the file.
  for (const ws of wb.worksheets) for (const t of Object.values((ws as unknown as { tables: Record<string, { table: { headerRow: boolean; totalsRow: boolean } }> }).tables ?? {})) {
    t.table.headerRow = true
    t.table.totalsRow = false
  }

  const totals = dayTotals(lines)
  const byWeek = new Map<string, string[]>()
  for (const date of [...new Set(totals.map((t) => t.date))].sort()) byWeek.set(weekStart(date), [...(byWeek.get(weekStart(date)) ?? []), date])
  // Six day blocks to a sheet: a seven-day week runs onto the next sheet.
  const perSheet = BLOCK_COLS.length * BLOCK_ROWS.length
  const pages: string[][] = []
  for (const days of byWeek.values()) for (let i = 0; i < days.length; i += perSheet) pages.push(days.slice(i, i + perSheet))
  if (pages.length > weeks.length) throw new Error(`These dates need ${pages.length} billing sheets, but the template has ${weeks.length}. Pick a shorter date range.`)

  pages.forEach((days, p) => days.forEach((date, n) => {
    const ws = weeks[p], top = BLOCK_ROWS[Math.floor(n / BLOCK_COLS.length)], col = BLOCK_COLS[n % BLOCK_COLS.length]
    const day = ws.getCell(top, col + 1)
    day.value = excelDate(date)
    day.numFmt = 'm/d/yyyy'
    const todays = totals.filter((t) => t.date === date)
    if (todays.length > LINES_PER_DAY) throw new Error(`${date} has more billing codes than the template has rows for.`)
    for (let i = 0; i < LINES_PER_DAY; i++) {
      const row = top + 2 + i, code = ws.getCell(row, col), units = ws.getCell(row, col + 8), t = todays[i]
      code.value = t ? t.code : null
      units.value = t ? { formula: `SUMIFS('${DETAIL}'!$H:$H,'${DETAIL}'!$A:$A,${day.$col$row},'${DETAIL}'!$F:$F,${code.address})`, result: t.qty } : null
    }
  }))

  const ws = wb.addWorksheet(DETAIL)
  ws.columns = [
    { header: 'Date', key: 'date', width: 12, style: { numFmt: 'm/d/yyyy' } }, { header: 'Type', key: 'type', width: 10 }, { header: 'Cable run / terminal', key: 'item', width: 22 },
    { header: 'Print', key: 'print', width: 28 }, { header: 'Page', key: 'page', width: 6 }, { header: 'Code', key: 'code', width: 10 },
    { header: 'Description', key: 'name', width: 34 }, { header: 'Units', key: 'qty', width: 10 }, { header: 'Unit', key: 'unit', width: 6 },
    { header: 'Price', key: 'rate', width: 10, style: { numFmt: '"$"#,##0.00' } }, { header: 'Total', key: 'total', width: 12, style: { numFmt: '"$"#,##0.00' } },
    { header: 'Crew', key: 'crew', width: 16 }, { header: 'Note', key: 'note', width: 46 },
  ]
  for (const l of lines) {
    const rate = l.code ? table.get(l.code)! : null
    const row = ws.addRow({ ...l, date: excelDate(l.date), name: rate?.name ?? '', unit: rate?.unit ?? 'FT', note: l.note ?? '' })
    if (!rate) continue
    row.getCell('rate').value = { formula: `VLOOKUP(F${row.number},${RATES}!$J:$R,9,FALSE)`, result: rate.rate }
    row.getCell('total').value = { formula: `H${row.number}*J${row.number}`, result: l.qty * rate.rate }
  }

  cacheResults(wb, weeks, table)
  wb.calcProperties.fullCalcOnLoad = true
}

/**
 * Store each template formula's answer in the file, so phone and email previews (which don't calculate)
 * show the right numbers. Covers the kinds of formula the template uses; Excel recalculates everything on open.
 */
function cacheResults(wb: Workbook, weeks: Worksheet[], table: ReturnType<typeof rateTable>) {
  const done = new Map<string, number | string | null>()
  const num = (v: unknown) => (typeof v === 'number' ? v : 0)
  const REF = String.raw`\$?[A-Z]+\$?\d+`

  const cells = (ws: Worksheet, range: string): Cell[] => {
    const [a, b = a] = range.replace(/\$/g, '').split(':').map((x) => ws.getCell(x))
    const out: Cell[] = []
    for (let r = +a.row; r <= +b.row; r++) for (let c = +a.col; c <= +b.col; c++) out.push(ws.getCell(r, c))
    return out
  }
  const at = (ws: Worksheet, ref: string) => value(ws, ws.getCell(ref.replace(/\$/g, '')))

  function value(ws: Worksheet, c: Cell): number | string | null {
    if (c.isMerged && c.master !== c) return null   // the rest of a merged cell is empty, not a copy
    if (!c.formula) return typeof c.value === 'number' || typeof c.value === 'string' ? c.value : null
    const key = `${ws.name}!${c.address}`
    if (!done.has(key)) { done.set(key, null); done.set(key, calc(ws, c)) }
    return done.get(key)!
  }

  function calc(ws: Worksheet, c: Cell): number | string | null {
    const f = c.formula
    let m: RegExpMatchArray | null
    if ((m = f.match(new RegExp(`^IF\\(ISNA\\(VLOOKUP\\((${REF}),Sheet2!\\$?J:\\$?R,([29]),FALSE\\)`)))) {
      const hit = table.get(String(at(ws, m[1]) ?? '').trim().toUpperCase())
      return m[2] === '2' ? hit?.name ?? ' ' : hit?.rate ?? 0
    }
    if ((m = f.match(new RegExp(`^(${REF})(?:([*-])(${REF}))?$`)))) {
      const a = num(at(ws, m[1]))
      if (!m[2]) return a
      const b = num(at(ws, m[3]))
      return m[2] === '*' ? a * b : a - b
    }
    if ((m = f.match(new RegExp(`^SUM\\((${REF})\\*([\\d.]+)\\)$`)))) return num(at(ws, m[1])) * Number(m[2])
    if ((m = f.match(/^SUM\(([^()]*)\)$/))) {
      let sum = 0
      for (const part of m[1].split(',')) {
        const [, sheet, range] = part.match(/^(?:'?([^'!]+)'?!)?(.+)$/)!
        const on = sheet ? wb.getWorksheet(sheet) : ws
        if (on) for (const x of cells(on, range)) sum += num(value(on, x))
      }
      return sum
    }
    const parts = [...f.matchAll(/SUMIFS\(([^,()]+),([^,()]+),([^,()]+)\)/g)]
    if (parts.length && parts.map((p) => p[0]).join('+') === f) {
      let sum = 0
      for (const [, sums, codes, want] of parts) {
        const code = String(at(ws, want) ?? '').toUpperCase(), units = cells(ws, sums)
        if (code) cells(ws, codes).forEach((x, i) => { if (String(value(ws, x) ?? '').toUpperCase() === code) sum += num(value(ws, units[i])) })
      }
      return sum
    }
    return (typeof c.result === 'number' || typeof c.result === 'string') ? c.result : null
  }

  for (const ws of weeks) ws.eachRow((row) => row.eachCell((c) => {
    if (!c.formula || (c.isMerged && c.master !== c)) return
    const result = value(ws, c)
    if (result !== null) c.value = { formula: c.formula, result } as Cell['value']
  }))
}
