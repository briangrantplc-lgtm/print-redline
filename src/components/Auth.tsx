import { useState } from 'react'
import { loginToEmail } from '../lib/logins'
import { supabase } from '../lib/supabase'

export default function Auth() {
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    const { error } = await supabase.auth.signInWithPassword({ email: loginToEmail(login), password })
    setBusy(false)
    if (error) setMsg(error.code === 'invalid_credentials' ? 'That login and password don\'t match. Check both, or ask your office for a new password.' : error.message)
  }

  return (
    <div className="center">
      <form className="card" onSubmit={submit}>
        <h1>Print Redline</h1>
        <p className="muted">Sign in to your crew</p>
        <input placeholder="Username or email" aria-label="Username or email" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={login} onChange={(e) => setLogin(e.target.value)} required />
        <input type="password" placeholder="Password" aria-label="Password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <button className="primary" disabled={busy}>Sign in</button>
        {msg && <p className="msg">{msg}</p>}
        <p className="muted small">Need a login or a new password? Ask your office.</p>
      </form>
    </div>
  )
}
