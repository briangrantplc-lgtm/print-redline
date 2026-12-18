import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { Crew } from '../lib/types'

export default function Crews({ onOpen }: { onOpen: (c: Crew) => void }) {
  const [crews, setCrews] = useState<Crew[] | null>(null)
  const [newName, setNewName] = useState('')
  const [code, setCode] = useState('')
  const [msg, setMsg] = useState<string | null>(null)

  async function load() {
    const { data, error } = await supabase.from('crews').select('id,name,invite_code').order('name')
    if (error) setMsg(error.message)
    setCrews(data ?? [])
  }
  useEffect(() => { load() }, [])

  async function create(e: React.FormEvent) {
    e.preventDefault()
    const { error } = await supabase.from('crews').insert({ name: newName.trim() })
    if (error) return setMsg(error.message)
    setNewName('')
    load()
  }
  async function join(e: React.FormEvent) {
    e.preventDefault()
    const { error } = await supabase.rpc('join_crew', { code })
    if (error) return setMsg(error.message)
    setCode('')
    load()
  }

  return (
    <div className="page">
      <h2>Your crews</h2>
      {crews === null ? <p className="muted">Loading…</p> : crews.length === 0 ? (
        <p className="muted">You're not on a crew yet. Create one, or join with an invite code from your foreman.</p>
      ) : (
        <ul className="list">
          {crews.map((c) => (
            <li key={c.id}><button onClick={() => onOpen(c)}>{c.name}<span className="muted">Invite code {c.invite_code}</span></button></li>
          ))}
        </ul>
      )}
      <form className="row" onSubmit={join}>
        <input placeholder="Invite code" value={code} onChange={(e) => setCode(e.target.value)} required />
        <button>Join crew</button>
      </form>
      <form className="row" onSubmit={create}>
        <input placeholder="New crew name" value={newName} onChange={(e) => setNewName(e.target.value)} required />
        <button>Create crew</button>
      </form>
      {msg && <p className="msg">{msg}</p>}
    </div>
  )
}
