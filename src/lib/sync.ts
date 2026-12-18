import { useEffect, useRef, useState, useCallback } from 'react'
import { supabase } from './supabase'
import type { Redline } from './types'

type Pending = { op: 'insert' | 'delete'; row: Redline }
const qKey = (printId: string) => `redline-queue:${printId}`
const cacheKey = (printId: string) => `redline-cache:${printId}`

function readQ(printId: string): Pending[] {
  try { return JSON.parse(localStorage.getItem(qKey(printId)) || '[]') } catch { return [] }
}
function writeQ(printId: string, q: Pending[]) { localStorage.setItem(qKey(printId), JSON.stringify(q)) }

/**
 * Live, shared redlines for one print. Changes are saved locally first and
 * pushed to Supabase; if the device is offline they queue and retry.
 */
export function useRedlines(printId: string, me: { id: string; name: string }) {
  const [map, setMap] = useState<Map<string, Redline>>(() => {
    try { return new Map((JSON.parse(localStorage.getItem(cacheKey(printId)) || '[]') as Redline[]).map((r) => [r.id, r])) } catch { return new Map() }
  })
  const [pending, setPending] = useState(() => readQ(printId).length)
  const flushing = useRef(false)

  const apply = useCallback((r: Redline) => {
    setMap((m) => { const n = new Map(m); if (r.deleted) n.delete(r.id); else n.set(r.id, r); return n })
  }, [])

  const flush = useCallback(async () => {
    if (flushing.current) return
    flushing.current = true
    try {
      for (;;) {
        const head = readQ(printId)[0]
        if (!head) break
        const { op, row } = head
        const res = op === 'insert'
          ? await supabase.from('redlines').upsert({ ...row, deleted: false })
          : await supabase.from('redlines').update({ deleted: true, updated_at: new Date().toISOString() }).eq('id', row.id)
        if (res.error) { console.warn('Redline sync failed, will retry', res.error.message); break }
        // Re-read: more changes may have been queued while this one was uploading.
        writeQ(printId, readQ(printId).filter((p) => !(p.op === op && p.row.id === row.id)))
      }
      setPending(readQ(printId).length)
    } finally { flushing.current = false }
  }, [printId])

  useEffect(() => {
    let alive = true
    const load = () => supabase.from('redlines').select('*').eq('print_id', printId).eq('deleted', false).then(({ data }) => {
      if (!alive || !data) return
      const m = new Map<string, Redline>(data.map((r) => [r.id, r as Redline]))
      for (const p of readQ(printId)) { if (p.op === 'insert') m.set(p.row.id, p.row); else m.delete(p.row.id) }
      setMap(m)
    })
    load()
    const onVisible = () => { if (document.visibilityState === 'visible') { load(); flush() } }
    document.addEventListener('visibilitychange', onVisible)
    const ch = supabase.channel(`redlines:${printId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'redlines', filter: `print_id=eq.${printId}` },
        (payload) => { if (payload.new && 'id' in payload.new) apply(payload.new as Redline) })
      // Reload once the live feed is connected so nothing drawn in between is missed.
      .on('system', {}, (p: { extension?: string; status?: string }) => { if (p.extension === 'postgres_changes' && p.status === 'ok') load() })
      .subscribe()
    flush()
    const t = setInterval(flush, 15000)
    window.addEventListener('online', flush)
    return () => { alive = false; supabase.removeChannel(ch); clearInterval(t); window.removeEventListener('online', flush); document.removeEventListener('visibilitychange', onVisible) }
  }, [printId, apply, flush])

  useEffect(() => { localStorage.setItem(cacheKey(printId), JSON.stringify([...map.values()])) }, [map, printId])

  const add = useCallback((r: Omit<Redline, 'id' | 'print_id' | 'author' | 'author_name'>) => {
    const row: Redline = { ...r, id: crypto.randomUUID(), print_id: printId, author: me.id, author_name: me.name }
    apply(row)
    writeQ(printId, [...readQ(printId), { op: 'insert', row }]); setPending(readQ(printId).length)
    flush()
    return row
  }, [printId, me.id, me.name, apply, flush])

  const remove = useCallback((r: Redline) => {
    apply({ ...r, deleted: true })
    writeQ(printId, [...readQ(printId), { op: 'delete', row: r }]); setPending(readQ(printId).length)
    flush()
  }, [printId, apply, flush])

  return { redlines: [...map.values()], add, remove, pending }
}
