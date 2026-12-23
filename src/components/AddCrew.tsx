import { useEffect, useState } from 'react'
import { emailToLogin, loginProblem, loginToEmail, office, suggestPassword } from '../lib/logins'
import { crewsIRun } from '../lib/roles'
import { supabase } from '../lib/supabase'
import type { Crew, Job } from '../lib/types'
import { PasswordField, type Given } from './Handout'

/** For admins: a new crew, the login it signs in with, and the job in progress it goes on, all in one step. */
export default function AddCrew({ crews, onClose, onAdded }: { crews: Crew[]; onClose: () => void; onAdded: (given: Given | null, notes: string[]) => void }) {
  const [name, setName] = useState('')
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState(suggestPassword)
  const [jobs, setJobs] = useState<Job[]>([])
  const [jobId, setJobId] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let on = true
    Promise.all([supabase.from('jobs').select('*').order('created_at', { ascending: false }), crewsIRun()])
      .then(([{ data }, mine]) => { if (on) setJobs(((data ?? []) as Job[]).filter((j) => mine.has(j.crew_id))) })
    return () => { on = false }
  }, [])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const crewName = name.trim()
    const problem = loginProblem(login)
    if (problem) return setMsg(problem)
    setBusy(true); setMsg(null)
    const id = crypto.randomUUID()
    const { error } = await supabase.from('crews').insert({ id, name: crewName })
    if (error) { setBusy(false); return setMsg(error.message) }

    // The crew exists from here on, so a problem with the rest is reported on the crews page instead of trying again.
    const email = loginToEmail(login), notes: string[] = []
    let given: Given | null = null
    try {
      const { password_set } = await office({ action: 'add_person', crew: id, name: crewName, email, password, role: 'crew' })
      if (password_set) given = { name: crewName, login: emailToLogin(email), password }
      else notes.push(`${crewName} was added. The login ${emailToLogin(email)} was already in use on another crew, so it keeps its password.`)
    } catch (err) {
      notes.push(`${crewName} was added, but its login wasn't: ${(err as Error).message}. Open the crew and use People and logins, then Add person.`)
    }
    if (jobId) {
      const shared = await supabase.from('job_crews').insert({ job_id: jobId, crew_id: id })
      if (shared.error) notes.push(`${crewName} wasn't put on the job: ${shared.error.message}. Open the crew and pick the job there.`)
    }
    onAdded(given, notes)
  }

  const crewName = (id: string) => crews.find((c) => c.id === id)?.name ?? 'another crew'
  return (
    <div className="modal" onClick={() => !busy && onClose()}>
      <form className="sheetcard" onClick={(e) => e.stopPropagation()} onSubmit={submit} autoComplete="off">
        <div className="row"><b className="grow">Add a crew</b><button type="button" onClick={onClose} disabled={busy} aria-label="Close">✕</button></div>
        <label>Crew name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="North Crew" required /></label>
        <label>Username or email they sign in with<input value={login} onChange={(e) => setLogin(e.target.value)} placeholder="northcrew" autoCapitalize="none" autoCorrect="off" spellCheck={false} required /></label>
        <PasswordField value={password} onChange={setPassword} />
        {jobs.length > 0 && (
          <label>Job they'll work on
            <select value={jobId} onChange={(e) => setJobId(e.target.value)}>
              <option value="">None yet, or a new job</option>
              {jobs.map((j) => <option key={j.id} value={j.id}>{j.name}{j.job_number ? ` #${j.job_number}` : ''} ({crewName(j.crew_id)})</option>)}
            </select>
          </label>
        )}
        <p className="muted small">This login can enter redlines and footage. It can't see billing, reports or other jobs. You can add more people to the crew later.</p>
        {msg && <p className="msg">{msg}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Adding…' : 'Add crew'}</button>
      </form>
    </div>
  )
}
