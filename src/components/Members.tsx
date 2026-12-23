import { useCallback, useEffect, useState } from 'react'
import { emailToLogin, loginProblem, loginToEmail, MIN_PASSWORD, office, suggestPassword } from '../lib/logins'
import { supabase } from '../lib/supabase'
import type { Role } from '../lib/roles'
import type { Crew } from '../lib/types'

type Member = { user_id: string; display_name: string | null; role: Role; login?: string }
type Given = { name: string; login: string; password: string }

/** For admins: everyone on the crew, their login and role, and adding or removing people. */
export default function Members({ crew, meId }: { crew: Crew; meId: string }) {
  const [members, setMembers] = useState<Member[]>([])
  const [msg, setMsg] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [resetting, setResetting] = useState<Member | null>(null)
  const [given, setGiven] = useState<Given | null>(null)

  const load = useCallback(async () => {
    const [list, logins] = await Promise.all([
      supabase.from('crew_members').select('user_id,display_name,role').eq('crew_id', crew.id).order('joined_at'),
      supabase.rpc('crew_logins', { c: crew.id }),
    ])
    const error = list.error ?? logins.error
    if (error) setMsg(error.message)
    const byId = new Map(((logins.data ?? []) as { user_id: string; login: string }[]).map((l) => [l.user_id, emailToLogin(l.login)]))
    setMembers(((list.data ?? []) as Member[]).map((m) => ({ ...m, login: byId.get(m.user_id) })))
  }, [crew.id])
  useEffect(() => { load() }, [load])

  async function setRole(m: Member, role: Role) {
    if (m.user_id === meId && !confirm('Switch yourself to Crew? You will lose reports and billing until another admin switches you back.')) return
    setMsg(null)
    const { error } = await supabase.rpc('set_role', { c: crew.id, member: m.user_id, new_role: role })
    if (error) return setMsg(error.message)
    if (m.user_id === meId) return location.reload()
    setMembers((list) => list.map((x) => (x.user_id === m.user_id ? { ...x, role } : x)))
  }

  async function remove(m: Member) {
    if (!confirm(`Remove ${m.display_name || m.login} from ${crew.name}?\n\nThey can no longer open this crew's prints. Everything they entered stays. You can add them back later with the same login.`)) return
    setMsg(null); setGiven(null)
    const { error } = await supabase.rpc('remove_member', { c: crew.id, member: m.user_id })
    if (error) return setMsg(error.message)
    load()
  }

  return (
    <details className="members">
      <summary>People and logins ({members.length})</summary>
      <p className="muted small"><b>Admin</b> has everything, including billing rates and logins. <b>Crew</b> can only enter and change redlines and footage.</p>
      {members.map((m) => (
        <div key={m.user_id} className="member">
          <span className="grow">{m.display_name || 'No name'}{m.user_id === meId && <span className="muted small"> (you)</span>}
            {m.login && m.login !== m.display_name && <span className="muted small login">{m.login}</span>}</span>
          {m.role === 'owner' ? <span className="muted small">Admin (created the crew)</span> : <>
            <select value={m.role} onChange={(e) => setRole(m, e.target.value as Role)} aria-label={`Role for ${m.display_name || 'No name'}`}>
              <option value="admin">Admin</option>
              <option value="crew">Crew</option>
            </select>
            {m.user_id !== meId && <>
              <button className="small" onClick={() => { setGiven(null); setResetting(m) }}>New password</button>
              <button className="small danger" onClick={() => remove(m)}>Remove</button>
            </>}
          </>}
        </div>
      ))}
      {msg && <p className="msg">{msg}</p>}
      {given && <Handout given={given} onClose={() => setGiven(null)} />}
      <button className="primary addperson" onClick={() => { setGiven(null); setMsg(null); setAdding(true) }}>Add person</button>
      {adding && <AddPerson crew={crew} onClose={() => setAdding(false)} onAdded={(g, note) => { setAdding(false); setGiven(g); setMsg(note); load() }} />}
      {resetting && <NewPassword crew={crew} member={resetting} onClose={() => setResetting(null)} onDone={(g) => { setResetting(null); setGiven(g) }} />}
    </details>
  )
}

function PasswordField({ value, onChange }: { value: string; onChange: (p: string) => void }) {
  return (
    <label>Password
      <span className="row">
        <input value={value} onChange={(e) => onChange(e.target.value)} minLength={MIN_PASSWORD} autoComplete="off" autoCapitalize="none" spellCheck={false} required />
        <button type="button" onClick={() => onChange(suggestPassword())}>Suggest</button>
      </span>
    </label>
  )
}

function AddPerson({ crew, onClose, onAdded }: { crew: Crew; onClose: () => void; onAdded: (g: Given | null, note: string | null) => void }) {
  const [name, setName] = useState('')
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState(suggestPassword)
  const [role, setRole] = useState<'admin' | 'crew'>('crew')
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const problem = loginProblem(login)
    if (problem) return setMsg(problem)
    setBusy(true); setMsg(null)
    try {
      const email = loginToEmail(login)
      const { password_set } = await office({ action: 'add_person', crew: crew.id, name: name.trim(), email, password, role })
      if (password_set) onAdded({ name: name.trim(), login: emailToLogin(email), password }, null)
      else onAdded(null, `${name.trim()} was added. That login is already used on another crew, so its password stays the same.`)
    } catch (err) { setMsg((err as Error).message); setBusy(false) }
  }

  return (
    <div className="modal" onClick={() => !busy && onClose()}>
      <form className="sheetcard" onClick={(e) => e.stopPropagation()} onSubmit={submit} autoComplete="off">
        <div className="row"><b className="grow">Add a person to {crew.name}</b><button type="button" onClick={onClose} disabled={busy} aria-label="Close">✕</button></div>
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Mike Smith" required /></label>
        <label>Username or email<input value={login} onChange={(e) => setLogin(e.target.value)} placeholder="mike.smith" autoCapitalize="none" autoCorrect="off" spellCheck={false} required /></label>
        <PasswordField value={password} onChange={setPassword} />
        <label>Role
          <select value={role} onChange={(e) => setRole(e.target.value as 'admin' | 'crew')}>
            <option value="crew">Crew: enters redlines and footage</option>
            <option value="admin">Admin: everything, including billing and logins</option>
          </select>
        </label>
        {msg && <p className="msg">{msg}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Adding…' : 'Add person'}</button>
      </form>
    </div>
  )
}

function NewPassword({ crew, member, onClose, onDone }: { crew: Crew; member: Member; onClose: () => void; onDone: (g: Given) => void }) {
  const [password, setPassword] = useState(suggestPassword)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const name = member.display_name || member.login || 'No name'

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setMsg(null)
    try {
      await office({ action: 'set_password', crew: crew.id, member: member.user_id, password })
      onDone({ name, login: member.login ?? '', password })
    } catch (err) { setMsg((err as Error).message); setBusy(false) }
  }

  return (
    <div className="modal" onClick={() => !busy && onClose()}>
      <form className="sheetcard" onClick={(e) => e.stopPropagation()} onSubmit={submit} autoComplete="off">
        <div className="row"><b className="grow">New password for {name}</b><button type="button" onClick={onClose} disabled={busy} aria-label="Close">✕</button></div>
        <p className="muted small">Their old password stops working, and they have to sign in again with this one.</p>
        <PasswordField value={password} onChange={setPassword} />
        {msg && <p className="msg">{msg}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Set password'}</button>
      </form>
    </div>
  )
}

/** The login to pass on. The password can't be looked up again later. */
function Handout({ given, onClose }: { given: Given; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const text = `Print Redline login for ${given.name}\n${location.origin}\nUsername: ${given.login}\nPassword: ${given.password}`
  return (
    <div className="handout">
      <p><b>Give this to {given.name}.</b> The password isn't shown again.</p>
      <pre>{text}</pre>
      <div className="row">
        <button onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false))}>{copied ? 'Copied ✓' : 'Copy'}</button>
        <button onClick={onClose}>Done</button>
      </div>
    </div>
  )
}
