import { useState } from 'react'
import { office } from '../lib/logins'
import type { Crew } from '../lib/types'

/** For admins: delete a crew and everything in it, after typing its name. */
export default function RemoveCrew({ crew, jobs, onRemoved }: { crew: Crew; jobs: number; onRemoved: () => void }) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const close = () => { if (!busy) { setOpen(false); setTyped(''); setMsg(null) } }

  async function remove(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setMsg(null)
    try {
      await office({ action: 'remove_crew', crew: crew.id })
      onRemoved()
    } catch (err) { setMsg((err as Error).message); setBusy(false) }
  }

  return (
    <>
      <button className="danger removecrew" onClick={() => setOpen(true)}>Remove this crew</button>
      {open && (
        <div className="modal" onClick={close}>
          <form className="sheetcard" onClick={(e) => e.stopPropagation()} onSubmit={remove}>
            <b>Remove {crew.name}?</b>
            <p>This deletes {jobs === 0 ? 'the crew' : `the crew, its ${jobs === 1 ? 'job' : `${jobs} jobs`}, and every print, redline, footage entry and billing record`}. It can't be undone.</p>
            <p className="muted small">Download any reports you need first. People on this crew lose access, but their logins can be added to another crew.</p>
            <label>Type the crew name to confirm<input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={crew.name} autoComplete="off" /></label>
            {msg && <p className="msg">{msg}</p>}
            <div className="row">
              <button type="button" className="grow" onClick={close} disabled={busy}>Cancel</button>
              <button className="danger" disabled={busy || typed.trim().toLowerCase() !== crew.name.trim().toLowerCase()}>{busy ? 'Removing…' : 'Remove crew'}</button>
            </div>
          </form>
        </div>
      )}
    </>
  )
}
