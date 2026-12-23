import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { Crew } from '../lib/types'

export default function Crews({ onOpen }: { onOpen: (c: Crew) => void }) {
  const [crews, setCrews] = useState<Crew[] | null>(null)
  const [canAdd, setCanAdd] = useState(false)
  const [newName, setNewName] = useState('')
  const [msg, setMsg] = useState<string | null>(null)

  async function load() {
    const [{ data, error }, can] = await Promise.all([
      supabase.from('crews').select('id,name').order('name'),
      supabase.rpc('can_add_crew'),
    ])
    if (error) setMsg(error.message)
    setCrews(data ?? [])
    setCanAdd(can.data === true)
  }
  useEffect(() => { load() }, [])

  async function create(e: React.FormEvent) {
    e.preventDefault()
    setMsg(null)
    const { error } = await supabase.from('crews').insert({ name: newName.trim() })
    if (error) return setMsg(error.message)
    setNewName('')
    load()
  }

  return (
    <div className="page">
      <h2>Your crews</h2>
      {crews === null ? <p className="muted">Loading…</p> : crews.length === 0 ? (
        <p className="muted">{canAdd ? 'No crews yet. Add the first one below.' : 'You\'re not on a crew right now. Ask your office to add you.'}</p>
      ) : (
        <ul className="list">
          {crews.map((c) => <li key={c.id}><button onClick={() => onOpen(c)}>{c.name}</button></li>)}
        </ul>
      )}
      {canAdd && <>
        <form className="row" onSubmit={create}>
          <input placeholder="New crew name" aria-label="New crew name" value={newName} onChange={(e) => setNewName(e.target.value)} required />
          <button>Add crew</button>
        </form>
        <p className="muted small">Open a crew to add its people and give them logins.</p>
      </>}
      {msg && <p className="msg">{msg}</p>}
    </div>
  )
}
