import { useCallback, useState } from 'react'
import { useSynced } from './synced'
import type { Redline } from './types'

/** Markups saved offline by an earlier version of the app sit in their own queue: move them to the shared one. */
function moveOldQueue(printId: string) {
  const from = `redline-queue:${printId}`, to = `sync-queue:redlines:${printId}`
  try {
    const old = JSON.parse(localStorage.getItem(from) || '[]') as { op: 'insert' | 'delete'; row: Redline }[]
    if (old.length) {
      const q = JSON.parse(localStorage.getItem(to) || '[]')
      localStorage.setItem(to, JSON.stringify([...old.map(({ op, row }) => ({ op: op === 'insert' ? 'save' : 'delete', row })), ...q]))
    }
    localStorage.removeItem(from)
    localStorage.removeItem(`redline-cache:${printId}`)
  } catch { /* unreadable: leave it */ }
}

/** Live, shared redlines for one print. */
export function useRedlines(printId: string, me: { id: string; name: string }) {
  useState(() => moveOldQueue(printId)) // before the first read of the queue
  const { rows, save, remove, pending } = useSynced<Redline>('redlines', 'print_id', printId)

  const add = useCallback((r: Omit<Redline, 'id' | 'print_id' | 'author' | 'author_name'>) => {
    const row: Redline = { ...r, id: crypto.randomUUID(), print_id: printId, author: me.id, author_name: me.name }
    save(row)
    return row
  }, [printId, me.id, me.name, save])

  return { redlines: rows, add, remove, pending }
}
