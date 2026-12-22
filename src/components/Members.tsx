import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

type Member = { user_id: string; display_name: string | null; role: 'owner' | 'office' | 'member' }

/** For the crew's owner: who is on the crew, and which of them are office people who may see billing rates. */
export default function Members({ crewId }: { crewId: string }) {
  const [members, setMembers] = useState<Member[]>([])
  const [me, setMe] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    let on = true
    Promise.all([supabase.auth.getSession(), supabase.from('crew_members').select('user_id,display_name,role').eq('crew_id', crewId).order('joined_at')])
      .then(([s, m]) => { if (on) { setMe(s.data.session?.user.id ?? null); setMembers((m.data ?? []) as Member[]) } })
    return () => { on = false }
  }, [crewId])

  async function setOffice(m: Member, office: boolean) {
    setMsg(null)
    const { error } = await supabase.rpc('set_office', { c: crewId, member: m.user_id, office })
    if (error) return setMsg(error.message)
    setMembers((list) => list.map((x) => (x.user_id === m.user_id ? { ...x, role: office ? 'office' : 'member' } : x)))
  }

  if (!members.some((m) => m.user_id === me && m.role === 'owner')) return null
  return (
    <details className="members">
      <summary>Office access <span className="muted small">who can see billing and rates</span></summary>
      {members.map((m) => (
        <label key={m.user_id} className="check">
          <input type="checkbox" checked={m.role !== 'member'} disabled={m.role === 'owner'} onChange={(e) => setOffice(m, e.target.checked)} />
          {m.display_name || 'No name'}{m.role === 'owner' && <span className="muted small">owner, always office</span>}
        </label>
      ))}
      {members.length === 1 && <p className="muted small">Nobody else has joined yet. New people join without office access.</p>}
      {msg && <p className="msg">{msg}</p>}
    </details>
  )
}
