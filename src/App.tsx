import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { configured, supabase } from './lib/supabase'
import type { Crew, Job, Print } from './lib/types'
import Account from './components/Account'
import Auth from './components/Auth'
import Crews from './components/Crews'
import Jobs from './components/Jobs'
import Viewer from './components/Viewer'

type View = { at: 'crews' } | { at: 'jobs'; crew: Crew } | { at: 'print'; crew: Crew; job: Job; print: Print }

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [account, setAccount] = useState(false)
  const [view, setView] = useState<View>({ at: 'crews' })

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s)
      if (!s) { setView({ at: 'crews' }); setAccount(false) } // the next person to sign in starts fresh
    })
    return () => data.subscription.unsubscribe()
  }, [])

  if (!configured) return (
    <div className="center"><div className="card"><h1>Print Redline</h1>
      <p>Supabase isn't configured yet. Copy <code>.env.example</code> to <code>.env</code> and fill in the project URL and anon key.</p></div></div>
  )
  if (session === undefined) return <div className="center muted">Loading…</div>
  if (!session) return <Auth />

  const me = { id: session.user.id, name: (session.user.user_metadata?.name as string) || session.user.email || 'Me' }

  if (view.at === 'print') return <Viewer print={view.print} job={view.job} crewName={view.crew.name} me={me} onBack={() => setView({ at: 'jobs', crew: view.crew })} />

  return (
    <div className="app">
      <header className="top">
        {view.at === 'jobs' ? <button onClick={() => setView({ at: 'crews' })}>‹ Crews</button> : <b>Print Redline</b>}
        <span className="muted who">{me.name}</span>
        <button onClick={() => setAccount(true)}>Change password</button>
        <button onClick={() => supabase.auth.signOut()}>Sign out</button>
      </header>
      {view.at === 'crews' && <Crews onOpen={(crew) => setView({ at: 'jobs', crew })} />}
      {view.at === 'jobs' && <Jobs crew={view.crew} meId={me.id} onRemoved={() => setView({ at: 'crews' })} onOpenPrint={(print, job) => setView({ at: 'print', crew: view.crew, job, print })} />}
      {account && <Account email={session.user.email ?? ''} onClose={() => setAccount(false)} />}
    </div>
  )
}
