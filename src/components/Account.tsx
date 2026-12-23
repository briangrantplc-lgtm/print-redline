import { useState } from 'react'
import { emailToLogin, MIN_PASSWORD } from '../lib/logins'
import { supabase } from '../lib/supabase'

/** Change your own password. */
export default function Account({ email, onClose }: { email: string; onClose: () => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (next !== again) return setMsg('The two new passwords don\'t match')
    setBusy(true); setMsg(null)
    // Signing in again proves it is really them, not someone who picked up a phone that was left signed in.
    const check = await supabase.auth.signInWithPassword({ email, password: current })
    if (check.error) {
      setBusy(false)
      return setMsg(check.error.code === 'invalid_credentials' ? 'The current password isn\'t right' : check.error.message)
    }
    const { error } = await supabase.auth.updateUser({ password: next })
    setBusy(false)
    if (error) return setMsg(error.message)
    setDone(true)
  }

  return (
    <div className="modal" onClick={onClose}>
      <form className="sheetcard" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="row"><b className="grow">Change password</b><button type="button" onClick={onClose} aria-label="Close">✕</button></div>
        {done ? <p>Your password is changed. Use the new one next time you sign in.</p> : <>
          <p className="muted small">Signed in as {emailToLogin(email)}</p>
          <input type="text" name="username" autoComplete="username" value={emailToLogin(email)} readOnly hidden />
          <label>Current password<input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required /></label>
          <label>New password<input type="password" autoComplete="new-password" minLength={MIN_PASSWORD} value={next} onChange={(e) => setNext(e.target.value)} required /></label>
          <label>New password again<input type="password" autoComplete="new-password" minLength={MIN_PASSWORD} value={again} onChange={(e) => setAgain(e.target.value)} required /></label>
          <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
        </>}
        {msg && <p className="msg">{msg}</p>}
      </form>
    </div>
  )
}
