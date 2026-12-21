import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'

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
        if (q0[0].op === 'save') while (n < q0.length && n < 200 && q0[n].op === 'save') n++
        const batch = q0.slice(0, n)
        const now = new Date().toISOString()
        const res = batch[0].op === 'save'
          ? await supabase.from(table).upsert(batch.map((p) => ({ ...p.row, deleted: false, updated_at: now })))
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
    const load = () => supabase.from(table).select('*').eq(column, value).eq('deleted', false).then(({ data }) => {
      if (!alive || !data) return
      const m = new Map<string, T>(data.map((r) => [r.id, r as T]))
      for (const p of readQ()) { if (p.op === 'save') m.set(p.row.id, p.row); else m.delete(p.row.id) }
      setMap(m)
    })
    load()
    const onVisible = () => { if (document.visibilityState === 'visible') { load(); flush() } }
    document.addEventListener('visibilitychange', onVisible)
    const ch = supabase.channel(`${table}:${value}`)
      .on('postgres_changes', { event: '*', schema: 'public', table, filter: `${column}=eq.${value}` },
        (payload) => { if (payload.new && 'id' in payload.new) apply(payload.new as T) })
      .on('system', {}, (p: { extension?: string; status?: string }) => { if (p.extension === 'postgres_changes' && p.status === 'ok') load() })
      .subscribe()
    flush()
    const t = setInterval(flush, 15000)
    window.addEventListener('online', flush)
    return () => { alive = false; supabase.removeChannel(ch); clearInterval(t); window.removeEventListener('online', flush); document.removeEventListener('visibilitychange', onVisible) }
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
