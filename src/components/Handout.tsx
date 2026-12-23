import { useState } from 'react'
import { MIN_PASSWORD, suggestPassword } from '../lib/logins'

export type Given = { name: string; login: string; password: string }

export function PasswordField({ value, onChange }: { value: string; onChange: (p: string) => void }) {
  return (
    <label>Password
      <span className="row">
        <input value={value} onChange={(e) => onChange(e.target.value)} minLength={MIN_PASSWORD} autoComplete="off" autoCapitalize="none" spellCheck={false} required />
        <button type="button" onClick={() => onChange(suggestPassword())}>Suggest</button>
      </span>
    </label>
  )
}

/** The login to pass on. The password can't be looked up again later. */
export function Handout({ given, onClose }: { given: Given; onClose: () => void }) {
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
