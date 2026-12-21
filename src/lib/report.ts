import type { Change, Entry, Loc, Print, Run } from './types'
import { changeNumbers } from './changes'
import { tailEnd, tailStart } from './callouts'

export type ReportData = { prints: Print[]; entries: Entry[]; runs: Run[]; locs: Loc[]; changes?: Change[] }

const n = (v: number | null | undefined) => Number(v) || 0

const KIND: Record<string, string> = { pole: 'Pole', terminal: 'Terminal', splice: 'Splice', other: 'Other' }

/** Display names for pins: the pole/terminal number a worker typed, else "Pole <page>-<n>" numbered top to bottom. */
export function locNames(locs: Loc[]): Map<string, string> {
  const m = new Map<string, string>()
  const groups = new Map<string, Loc[]>()
  for (const l of locs) { const k = `${l.print_id}:${l.page}:${l.kind}`; groups.set(k, [...(groups.get(k) ?? []), l]) }
  for (const g of groups.values()) {
    g.sort((a, b) => a.y - b.y || a.x - b.x)
    g.forEach((l, i) => m.set(l.id, l.label || `${KIND[l.kind]} ${l.page}-${i + 1}`))
  }
  return m
}

export function summarize(d: ReportData) {
  const byCrewDate = new Map<string, { date: string; crew: string; footage: number; coil: number; count: number }>()
  const bySize = new Map<string, { size: string; planned: number; footage: number; coil: number }>()
  const byWorker = new Map<string, { worker: string; footage: number; coil: number; count: number }>()
  for (const r of d.runs) {
    const s = bySize.get(r.cable_size) ?? { size: r.cable_size, planned: 0, footage: 0, coil: 0 }
    s.planned += n(r.planned_ft); bySize.set(r.cable_size, s)
  }
  for (const e of d.entries) {
    const crew = e.crew_name || '(no crew)'
    const k = `${e.work_date}|${crew}`
    const c = byCrewDate.get(k) ?? { date: e.work_date, crew, footage: 0, coil: 0, count: 0 }
    c.footage += n(e.footage); c.coil += n(e.coil); c.count++; byCrewDate.set(k, c)
    const size = e.cable_size || '(none)'
    const s = bySize.get(size) ?? { size, planned: 0, footage: 0, coil: 0 }
    s.footage += n(e.footage); s.coil += n(e.coil); bySize.set(size, s)
    const wk = e.author_name || 'Unknown'
    const w = byWorker.get(wk) ?? { worker: wk, footage: 0, coil: 0, count: 0 }
    w.footage += n(e.footage); w.coil += n(e.coil); w.count++; byWorker.set(wk, w)
  }
  const crewDate = [...byCrewDate.values()].sort((a, b) => a.date.localeCompare(b.date) || a.crew.localeCompare(b.crew))
  const sizes = [...bySize.values()].sort((a, b) => parseInt(b.size) - parseInt(a.size) || a.size.localeCompare(b.size))
  const totals = d.entries.reduce((t, e) => ({ footage: t.footage + n(e.footage), coil: t.coil + n(e.coil) }), { footage: 0, coil: 0 })
  return { crewDate, sizes, workers: [...byWorker.values()], totals }
}

/** Build the as-built footage workbook. Totals are live Excel formulas so edits in Excel still add up. */
export async function buildWorkbook(d: ReportData): Promise<Blob> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Print Redline'
  const head = (ws: any) => { ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }; ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB00000' } }; ws.views = [{ state: 'frozen', ySplit: 1 }] }
  const totalRow = (ws: any, label: string, cols: string[]) => {
    const last = ws.rowCount
    const r = ws.addRow([])
    r.getCell(1).value = label
    for (const c of cols) r.getCell(c).value = { formula: `SUM(${c}2:${c}${last})` }
    r.font = { bold: true }
  }
  const locs = new Map(d.locs.map((l) => [l.id, l]))
  const names = locNames(d.locs.filter((l) => !l.deleted))
  const prints = new Map(d.prints.map((p) => [p.id, p]))
  const runs = new Map(d.runs.map((r) => [r.id, r]))
  const s = summarize(d)

  const ws1 = wb.addWorksheet('By crew & date')
  ws1.columns = [
    { header: 'Date', key: 'date', width: 12 }, { header: 'Crew', key: 'crew', width: 18 },
    { header: 'Footage placed (ft)', key: 'footage', width: 18 }, { header: 'Coil (ft)', key: 'coil', width: 10 },
    { header: 'Total (ft)', key: 'total', width: 12 }, { header: 'Entries', key: 'count', width: 9 },
  ]
  s.crewDate.forEach((c, i) => ws1.addRow({ ...c, total: { formula: `C${i + 2}+D${i + 2}` } }))
  head(ws1); totalRow(ws1, 'Total', ['C', 'D', 'E', 'F'])

  const ws2 = wb.addWorksheet('By cable size')
  ws2.columns = [
    { header: 'Cable size', key: 'size', width: 12 }, { header: 'Planned (ft, from runs)', key: 'planned', width: 22 },
    { header: 'Placed (ft)', key: 'footage', width: 12 }, { header: 'Coil (ft)', key: 'coil', width: 10 },
    { header: 'Remaining (ft)', key: 'left', width: 14 },
  ]
  s.sizes.forEach((r, i) => ws2.addRow({ ...r, left: { formula: `MAX(0,B${i + 2}-C${i + 2})` } }))
  head(ws2); totalRow(ws2, 'Total', ['B', 'C', 'D', 'E'])

  const ws3 = wb.addWorksheet('Entries')
  ws3.columns = [
    { header: 'Date', key: 'date', width: 12 }, { header: 'Crew', key: 'crew', width: 16 }, { header: 'Worker', key: 'worker', width: 18 },
    { header: 'Print', key: 'print', width: 28 }, { header: 'Page', key: 'page', width: 6 }, { header: 'Location', key: 'loc', width: 14 },
    { header: 'Type', key: 'kind', width: 10 }, { header: 'Cable size', key: 'size', width: 10 }, { header: 'Run', key: 'run', width: 16 },
    { header: 'Planned span (ft)', key: 'planned', width: 16 }, { header: 'Footage placed (ft)', key: 'footage', width: 18 },
    { header: 'Coil (ft)', key: 'coil', width: 10 }, { header: 'Sequential mark', key: 'reading', width: 15 },
    { header: 'Second mark (T.)', key: 'readingOut', width: 15 }, { header: 'Coil IN', key: 'coilIn', width: 10 },
    { header: 'Coil OUT', key: 'coilOut', width: 10 }, { header: 'Notes', key: 'notes', width: 30 },
  ]
  const sorted = [...d.entries].sort((a, b) => a.work_date.localeCompare(b.work_date) || (a.crew_name ?? '').localeCompare(b.crew_name ?? ''))
  for (const e of sorted) {
    const l = e.location_id ? locs.get(e.location_id) : undefined
    const r = e.run_id ? runs.get(e.run_id) : undefined
    let planned: number | null = null
    if (r && l) {
      const i = r.points.findIndex((p) => p.loc === l.id)
      if (i >= 0) planned = r.spans[i < r.spans.length ? i : i - 1] ?? null
    }
    ws3.addRow({
      date: e.work_date, crew: e.crew_name ?? '', worker: e.author_name ?? '', print: prints.get(e.print_id)?.file_name ?? '',
      page: e.page, loc: l ? names.get(l.id) ?? l.label ?? '' : '', kind: l?.kind ?? '', size: e.cable_size ?? '', run: r ? r.label || r.cable_size : '',
      planned, footage: e.footage, coil: e.coil, reading: e.reading ?? null, readingOut: e.reading_out ?? null,
      coilIn: e.coil_in ?? null, coilOut: e.coil_out ?? null, notes: e.notes ?? '',
    })
  }
  head(ws3); totalRow(ws3, 'Total', ['K', 'L'])

  const ws4 = wb.addWorksheet('Cable runs')
  ws4.columns = [
    { header: 'Print', key: 'print', width: 28 }, { header: 'Page', key: 'page', width: 6 }, { header: 'Run', key: 'label', width: 20 },
    { header: 'Cable size', key: 'size', width: 10 }, { header: 'Spans', key: 'spans', width: 8 },
    { header: 'Planned (ft)', key: 'planned', width: 12 }, { header: 'Placed (ft)', key: 'placed', width: 12 },
  ]
  for (const r of d.runs) {
    const placed = d.entries.filter((e) => e.run_id === r.id).reduce((t, e) => t + n(e.footage), 0)
    ws4.addRow({ print: prints.get(r.print_id)?.file_name ?? '', page: r.page, label: r.label ?? '', size: r.cable_size, spans: r.spans.length, planned: r.planned_ft, placed })
  }
  head(ws4); totalRow(ws4, 'Total', ['F', 'G'])

  // Terminal tails: length = end tic mark (at the splice) minus starting tic mark (at the terminal).
  const ws5 = wb.addWorksheet('Terminal tails')
  ws5.columns = [
    { header: 'Print', key: 'print', width: 28 }, { header: 'Page', key: 'page', width: 6 }, { header: 'Terminal', key: 'term', width: 12 },
    { header: 'Ends at splice', key: 'splice', width: 16 }, { header: 'Start tic mark', key: 'start', width: 14 },
    { header: 'End tic mark', key: 'end', width: 14 }, { header: 'Tail length (ft)', key: 'len', width: 16 },
  ]
  for (const t of d.locs.filter((l) => l.kind === 'terminal' && !l.deleted)) {
    const start = tailStart(d.entries, t.id), end = tailEnd(d.entries, t.id)
    const sp = t.callout?.ends_at ? locs.get(t.callout.ends_at) : undefined
    const row = ws5.addRow({ print: prints.get(t.print_id)?.file_name ?? '', page: t.page, term: names.get(t.id) ?? t.label ?? '',
      splice: sp ? names.get(sp.id) ?? sp.label ?? 'Splice' : '', start, end })
    if (start != null && end != null) row.getCell('len').value = { formula: `ABS(F${row.number}-E${row.number})`, result: Math.abs(end - start) }
  }
  head(ws5); totalRow(ws5, 'Total', ['G'])

  if (d.changes?.length) addChangesSheet(wb, d.changes, d.prints)

  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

const CHANGE_NAME: Record<string, string> = { footage: 'Footage', pole: 'Pole', splice: 'Splice', terminal: 'Terminal', cable: 'Cable', note: 'Note', other: 'Other' }

/** One row per logged redline change. "#" matches the numbered tags on the redlined PDF (numbered per print). */
export function addChangesSheet(wb: any, changes: Change[], prints: Print[]) {
  const names = new Map(prints.map((p) => [p.id, p.file_name]))
  const ws = wb.addWorksheet('Redline changes')
  ws.columns = [
    { header: '#', key: 'num', width: 5 }, { header: 'Print', key: 'print', width: 28 }, { header: 'Page', key: 'page', width: 6 },
    { header: 'Type', key: 'type', width: 10 }, { header: 'Item', key: 'item', width: 24 }, { header: 'Planned', key: 'planned', width: 14 },
    { header: 'As-built', key: 'as_built', width: 14 }, { header: 'Comment', key: 'comment', width: 44 },
    { header: 'Logged by', key: 'by', width: 18 }, { header: 'Date', key: 'date', width: 12 },
  ]
  const byPrint = new Map<string, Change[]>()
  for (const c of changes) byPrint.set(c.print_id, [...(byPrint.get(c.print_id) ?? []), c])
  for (const [pid, list] of byPrint) {
    const nums = changeNumbers(list)
    for (const c of [...list].sort((a, b) => nums.get(a.id)! - nums.get(b.id)!)) {
      ws.addRow({
        num: nums.get(c.id), print: names.get(pid) ?? '', page: c.page, type: CHANGE_NAME[c.change_type] ?? c.change_type,
        item: c.item ?? '', planned: c.planned ?? '', as_built: c.as_built ?? '', comment: c.comment ?? '',
        by: c.author_name ?? '', date: c.created_at ? new Date(c.created_at).toLocaleDateString('en-CA') : '',
      })
    }
  }
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB00000' } }
  ws.views = [{ state: 'frozen', ySplit: 1 }]
  ws.getColumn('as_built').font = { bold: true, color: { argb: 'FFB00000' } }
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
  ws.getColumn('comment').alignment = { wrapText: true, vertical: 'top' }
  ws.autoFilter = { from: 'A1', to: 'J1' }
}

/** Spreadsheet for one print's change log, from the viewer. */
export async function buildChangesWorkbook(changes: Change[], print: Print): Promise<Blob> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Print Redline'
  addChangesSheet(wb, changes, [print])
  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}
