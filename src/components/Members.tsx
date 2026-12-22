import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { Role } from '../lib/roles'

type Member = { user_id: string; display_name: string | null; role: Role }

/** For admins: everyone on the crew and their role. */
export default function Members({ crewId, meId }: { crewId: string; meId: string }) {
  const [members, setMembers] = useState<Member[]>([])
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    let on = true
    supabase.from('crew_members').select('user_id,display_name,role').eq('crew_id', crewId).order('joined_at')
      .then(({ data, error }) => { if (!on) return; if (error) setMsg(error.message); setMembers((data ?? []) as Member[]) })
    return () => { on = false }
  }, [crewId])

  async function setRole(m: Member, role: Role) {
    if (m.user_id === meId && !confirm('Switch yourself to Crew? You will lose reports and billing until another admin switches you back.')) return
    setMsg(null)
    const { error } = await supabase.rpc('set_role', { c: crewId, member: m.user_id, new_role: role })
    if (error) return setMsg(error.message)
    if (m.user_id === meId) return location.reload()
    setMembers((list) => list.map((x) => (x.user_id === m.user_id ? { ...x, role } : x)))
  }

  return (
    <details className="members">
      <summary>People and roles ({members.length})</summary>
      <p className="muted small"><b>Admin</b> has everything, including billing rates. <b>Crew</b> can only enter and change redlines and footage. New people start as Crew.</p>
      {members.map((m) => (
        <div key={m.user_id} className="member">
          <span className="grow">{m.display_name || 'No name'}{m.user_id === meId && <span className="muted small"> (you)</span>}</span>
          {m.role === 'owner' ? <span className="muted small">Admin (created the crew)</span> : (
            <select value={m.role} onChange={(e) => setRole(m, e.target.value as Role)} aria-label={`Role for ${m.display_name || 'No name'}`}>
              <option value="admin">Admin</option>
              <option value="crew">Crew</option>
            </select>
          )}
        </div>
      ))}
      {msg && <p className="msg">{msg}</p>}
    </details>
  )
}
