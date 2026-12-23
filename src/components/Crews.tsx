import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { Crew } from '../lib/types'
import AddCrew from './AddCrew'
import { Handout, type Given } from './Handout'

export default function Crews({ onOpen }: { onOpen: (c: Crew) => void }) {
  const [crews, setCrews] = useState<Crew[] | null>(null)
  const [canAdd, setCanAdd] = useState(false)
  const [adding, setAdding] = useState(false)
  const [given, setGiven] = useState<Given | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  async function load() {
    const [{ data, error }, can] = await Promise.all([
      supabase.from('crews').select('id,name,removed_at').order('name'),
      supabase.rpc('can_add_crew'),
    ])
    if (error) setMsg(error.message)
    setCrews(data ?? [])
    setCanAdd(can.data === true)
  }
  useEffect(() => { load() }, [])

  const active = crews?.filter((c) => !c.removed_at) ?? []
  const removed = crews?.filter((c) => c.removed_at) ?? []

  return (
    <div className="page">
      <h2>Your crews</h2>
      {crews === null ? <p className="muted">Loading…</p> : active.length === 0 ? (
        <p className="muted">{canAdd ? 'No crews right now. Add one below.' : 'You\'re not on a crew right now. Ask your office to add you.'}</p>
      ) : (
        <ul className="list">
          {active.map((c) => <li key={c.id}><button onClick={() => onOpen(c)}>{c.name}</button></li>)}
        </ul>
      )}
      {given && <Handout given={given} onClose={() => setGiven(null)} />}
      {canAdd && <button className="primary addperson" onClick={() => { setGiven(null); setMsg(null); setAdding(true) }}>Add crew</button>}
      {adding && <AddCrew crews={crews ?? []} onClose={() => setAdding(false)} onAdded={(g, notes) => { setAdding(false); setGiven(g); load(); setMsg(notes.join(' ') || null) }} />}
      {removed.length > 0 && (
        <details className="members">
          <summary>Removed crews ({removed.length})</summary>
          <p className="muted small">Their work is saved. Open one to see it, download reports or bring the crew back.</p>
          <ul className="list">
            {removed.map((c) => <li key={c.id}><button onClick={() => onOpen(c)}>{c.name}<span className="muted">Removed {new Date(c.removed_at!).toLocaleDateString()}</span></button></li>)}
          </ul>
        </details>
      )}
      {msg && <p className="msg">{msg}</p>}
    </div>
  )
}
