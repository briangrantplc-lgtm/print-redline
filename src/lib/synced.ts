import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'
import { oneAtATime, watchLive } from './live'

type Row = { id: string; deleted?: boolean }
type Pending<T> = { op: 'save' | 'delete'; row: T }

/**
 * Live, shared rows of one table filtered by one column (e.g. all pins on a print).
 * Saves locally first and pushes to Supabase; offline changes queue and retry.
 */
export function useSynced<T extends Row>(table: string, column: string, value: string | null) {
  const key = `${table}:${value}`
  const qKey = `sync-queue:${key}`, cKey = `sync-cache:${key}`
  const readQ = useCallback((): Pending<T>[] => { try { return JSON.parse(localStorage.getItem(qKey) || '[]') } catch { return [] } }, [qKey])
  const writeQ = useCallback((q: Pending<T>[]) => localStorage.setItem(qKey, JSON.stringify(q)), [qKey])

  const [map, setMap] = useState<Map<string, T>>(() => {
    try { return new Map((JSON.parse(localStorage.getItem(cKey) || '[]') as T[]).map((r) => [r.id, r])) } catch { return new Map() }
  })
  const [pending, setPending] = useState(() => readQ().length)
  const flushing = useRef(false)

  const apply = useCallback((r: T) => {
    setMap((m) => { const n = new Map(m); if (r.deleted) n.delete(r.id); else n.set(r.id, r); return n })
  }, [])

  const flush = useCallback(async () => {
    if (flushing.current || !value) return
    flushing.current = true
    try {
      for (;;) {
        const q0 = readQ()
        if (!q0.length) break
        // Send a run of saves as one request (e.g. 200 pins found at once); deletes go one by one.
        let n = 1
        // Rows in one request must have the same columns: a missing one would be sent as empty.
        const cols = (p: Pending<T>) => Object.keys(p.row).sort().join()
        if (q0[0].op === 'save') while (n < q0.length && n < 200 && q0[n].op === 'save' && cols(q0[n]) === cols(q0[0])) n++
        const batch = q0.slice(0, n)
        // A row changed several times goes once, as it is now: the database refuses a request with the same row twice.
        const latest = [...new Map(batch.map((p) => [p.row.id, p.row])).values()]
        const now = new Date().toISOString()
        const res = batch[0].op === 'save'
          ? await supabase.from(table).upsert(latest.map((row) => ({ ...row, deleted: false, updated_at: now })))
          : await supabase.from(table).update({ deleted: true, updated_at: now }).eq('id', batch[0].row.id)
        if (res.error) {
          console.warn(`${table} sync failed, will retry`, res.error.message)
          // A pin this entry belongs to may still be uploading: try again shortly.
          if (res.error.code === '23503') setTimeout(() => flush(), 3000)
          break
        }
        // Re-read: more changes may have been queued while this batch was uploading.
        const q = readQ()
        for (const done of batch.map((b) => JSON.stringify(b))) {
          const i = q.findIndex((p) => JSON.stringify(p) === done)
          if (i >= 0) q.splice(i, 1)
        }
        writeQ(q)
      }
      setPending(readQ().length)
    } finally { flushing.current = false }
  }, [table, value, readQ, writeQ])

  useEffect(() => {
    if (!value) return
    let alive = true
    try { setMap(new Map((JSON.parse(localStorage.getItem(cKey) || '[]') as T[]).map((r) => [r.id, r]))) } catch { /* ignore */ }
    // Rows that arrive over the live feed while a load is on its way are newer than that load.
    let arrived: Map<string, T> | null = null
    const load = oneAtATime(async () => {
      const since = arrived = new Map<string, T>()
      const { data } = await supabase.from(table).select('*').eq(column, value).eq('deleted', false)
      arrived = null
      if (!alive || !data) return
      const m = new Map<string, T>(data.map((r) => [r.id, r as T]))
      for (const r of since.values()) { if (r.deleted) m.delete(r.id); else m.set(r.id, r) }
      for (const p of readQ()) { if (p.op === 'save') m.set(p.row.id, p.row); else m.delete(p.row.id) }
      setMap(m)
    })
    load()
    const stop = watchLive(`${table}:${value}`, [{ table, filter: `${column}=eq.${value}` }], (row) => {
      const r = row as T
      arrived?.set(r.id, r)
      // Our own newer change to this row is still uploading: keep showing that one.
      if (!readQ().some((p) => p.row.id === r.id)) apply(r)
    }, () => { load(); flush() })
    flush()
    const t = setInterval(flush, 15000)
    return () => { alive = false; clearInterval(t); stop() }
  }, [table, column, value, cKey, apply, flush, readQ])

  useEffect(() => { if (value) localStorage.setItem(cKey, JSON.stringify([...map.values()])) }, [map, cKey, value])

  const save = useCallback((rows: T | T[]) => {
    const list = Array.isArray(rows) ? rows : [rows]
    for (const r of list) apply(r)
    writeQ([...readQ(), ...list.map((row) => ({ op: 'save' as const, row }))]); setPending(readQ().length)
    flush()
  }, [apply, flush, readQ, writeQ])

  const remove = useCallback((rows: T | T[]) => {
    const list = Array.isArray(rows) ? rows : [rows]
    for (const r of list) apply({ ...r, deleted: true })
    writeQ([...readQ(), ...list.map((row) => ({ op: 'delete' as const, row }))]); setPending(readQ().length)
    flush()
  }, [apply, flush, readQ, writeQ])

  return { rows: [...map.values()], save, remove, pending }
}
