import { useCallback, useEffect, useState } from 'react'
import * as pdfjs from 'pdfjs-dist'
import { supabase } from '../lib/supabase'
import { useRefresh } from '../lib/live'
import type { Crew, Job, JobCrew, Print } from '../lib/types'
import { crewsIRun, useIsAdmin } from '../lib/roles'
import Members from './Members'
import Report from './Report'

/** A job as listed for an admin who runs several crews. */
function jobLabel(j: Job, crewNames: Map<string, string>) {
  return `${j.name}${j.job_number ? ` #${j.job_number}` : ''} (${crewNames.get(j.crew_id) ?? 'another crew'})`
}

export default function Jobs({ crew, meId, onOpenPrint, onLeave }: { crew: Crew; meId: string; onOpenPrint: (p: Print, j: Job) => void; onLeave: () => void }) {
  const admin = useIsAdmin(crew.id)
  const [jobs, setJobs] = useState<Job[]>([])
  const [prints, setPrints] = useState<Record<string, Print[]>>({})
  const [name, setName] = useState('')
  const [num, setNum] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [report, setReport] = useState<Job | null>(null)
  const [others, setOthers] = useState<Job[]>([])               // jobs of other crews this admin runs
  const [shares, setShares] = useState<JobCrew[]>([])
  const [run, setRun] = useState<Set<string>>(new Set())        // crews this person runs
  const [crewNames, setCrewNames] = useState<Map<string, string>>(new Map())

  const load = useCallback(async () => {
    const [all, shared, mine, names] = await Promise.all([
      supabase.from('jobs').select('*').order('created_at', { ascending: false }),
      supabase.from('job_crews').select('job_id,crew_id'),
      crewsIRun(),
      supabase.from('crews').select('id,name'),
    ])
    const error = all.error ?? shared.error ?? names.error
    if (error) return setMsg(error.message)
    const on = new Set((shared.data ?? []).filter((s) => s.crew_id === crew.id).map((s) => s.job_id))
    const js = ((all.data ?? []) as Job[]).filter((j) => j.crew_id === crew.id || on.has(j.id))
    setJobs(js)
    setOthers(((all.data ?? []) as Job[]).filter((j) => j.crew_id !== crew.id && !on.has(j.id) && mine.has(j.crew_id)))
    setShares(shared.data ?? [])
    setRun(mine)
    setCrewNames(new Map((names.data ?? []).map((c) => [c.id, c.name])))
    const ids = js.map((j) => j.id)
    if (!ids.length) return setPrints({})
    const { data: ps } = await supabase.from('prints').select('*').in('job_id', ids).order('created_at')
    const by: Record<string, Print[]> = {}
    for (const p of ps ?? []) (by[p.job_id] ??= []).push(p)
    setPrints(by)
  }, [crew.id])
  useEffect(() => { load() }, [load])
  useRefresh(load)

  async function addJob(e: React.FormEvent) {
    e.preventDefault()
    const { error } = await supabase.from('jobs').insert({ crew_id: crew.id, name: name.trim(), job_number: num.trim() || null })
    if (error) return setMsg(error.message)
    setName(''); setNum(''); load()
  }

  async function putOnJob(job: Job) {
    setMsg(null)
    const { error } = await supabase.from('job_crews').insert({ job_id: job.id, crew_id: crew.id })
    if (error) return setMsg(error.message)
    load()
  }

  async function takeOffJob(job: Job, crewId: string, name: string) {
    if (!confirm(`Take ${name} off ${job.name}?\n\nThey can no longer open its prints. Everything they entered stays on the job.`)) return
    setMsg(null)
    const { error } = await supabase.from('job_crews').delete().eq('job_id', job.id).eq('crew_id', crewId)
    if (error) return setMsg(error.message)
    load()
  }

  async function setRemoved(removed: boolean) {
    if (!confirm(removed
      ? `Remove ${crew.name}?\n\nIts people can no longer open it. All of its jobs, prints, redlines, footage and billing stay saved, and admins can open them under Removed crews or bring the crew back.`
      : `Bring ${crew.name} back? Its people can open its prints again.`)) return
    setMsg(null)
    const { error } = await supabase.rpc('set_crew_removed', { c: crew.id, removed })
    if (error) return setMsg(error.message)
    onLeave()
  }

  async function upload(job: Job, file: File) {
    setBusy(job.id); setMsg(null)
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise
      const safe = file.name.replace(/[^\w.-]+/g, '_')
      const path = `${job.crew_id}/${job.id}/${Date.now()}_${safe}`
      const up = await supabase.storage.from('prints').upload(path, file, { contentType: 'application/pdf' })
      if (up.error) throw up.error
      const { error } = await supabase.from('prints').insert({ job_id: job.id, file_name: file.name, storage_path: path, page_count: doc.numPages })
      if (error) throw error
      load()
    } catch (err) {
      setMsg((err as Error).message)
    } finally { setBusy(null) }
  }

  return (
    <div className="page">
      <h2>{crew.name}{admin !== null && <span className="role">{admin ? "You're an admin" : "You're on this crew"}</span>}</h2>
      {admin && crew.removed_at && (
        <div className="handout">
          <p>This crew was removed on {new Date(crew.removed_at).toLocaleDateString()}. All of its work is saved here, and only admins can open it.</p>
          <button onClick={() => setRemoved(false)}>Bring this crew back</button>
        </div>
      )}
      {admin && <>
      <Members crew={crew} meId={meId} />
      <form className="row" onSubmit={addJob}>
        <input placeholder="Job name (e.g. Clarks Summit)" value={name} onChange={(e) => setName(e.target.value)} required />
        <input placeholder="Job #" value={num} onChange={(e) => setNum(e.target.value)} style={{ maxWidth: 140 }} />
        <button>Add job</button>
      </form>
      {others.length > 0 && !crew.removed_at && (
        <label>Or put {crew.name} on a job in progress
          <select value="" onChange={(e) => { const j = others.find((x) => x.id === e.target.value); if (j) putOnJob(j) }}>
            <option value="" disabled>Pick a job…</option>
            {others.map((j) => <option key={j.id} value={j.id}>{jobLabel(j, crewNames)}</option>)}
          </select>
        </label>
      )}
      </>}
      {msg && <p className="msg">{msg}</p>}
      {jobs.map((j) => (
        <div key={j.id} className="card job">
          <div className="jobhead">
            <b>{j.name}</b>{j.job_number && <span className="muted"> #{j.job_number}</span>}
            {run.has(j.crew_id) && <>
            <button onClick={() => setReport(j)}>📊 Footage report</button>
            <label className="upload" data-busy={busy === j.id || undefined}>
              {busy === j.id ? 'Uploading…' : 'Upload print (PDF)'}
              <input type="file" accept="application/pdf" hidden disabled={busy === j.id}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(j, f); e.target.value = '' }} />
            </label>
            </>}
          </div>
          {j.crew_id !== crew.id ? (
            <p className="muted small shared">Shared with {crewNames.get(j.crew_id) ?? 'another crew'}. Everyone on the job sees the same prints and redlines.
              {run.has(j.crew_id) && <button className="small" onClick={() => takeOffJob(j, crew.id, crew.name)}>Take {crew.name} off this job</button>}</p>
          ) : shares.some((s) => s.job_id === j.id) && (
            <p className="muted small shared">Also on this job:
              {shares.filter((s) => s.job_id === j.id).map((s) => {
                const name = crewNames.get(s.crew_id) ?? 'Another crew'
                return <span key={s.crew_id} className="chip">{name}{admin && <button className="small" aria-label={`Take ${name} off this job`} onClick={() => takeOffJob(j, s.crew_id, name)}>✕</button>}</span>
              })}</p>
          )}
          <ul className="list">
            {(prints[j.id] ?? []).map((p) => (
              <li key={p.id}><button onClick={() => onOpenPrint(p, j)}>{p.file_name}<span className="muted">{p.page_count} pages</span></button></li>
            ))}
            {!(prints[j.id] ?? []).length && <li className="muted">No prints yet.</li>}
          </ul>
        </div>
      ))}
      {admin && !crew.removed_at && <button className="danger removecrew" onClick={() => setRemoved(true)}>Remove this crew</button>}
      {report && <Report job={report} onClose={() => setReport(null)} />}
    </div>
  )
}
