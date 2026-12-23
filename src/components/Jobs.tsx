import { useCallback, useEffect, useState } from 'react'
import * as pdfjs from 'pdfjs-dist'
import { supabase } from '../lib/supabase'
import { useRefresh } from '../lib/live'
import type { Crew, Job, Print } from '../lib/types'
import { useIsAdmin } from '../lib/roles'
import Members from './Members'
import RemoveCrew from './RemoveCrew'
import Report from './Report'

export default function Jobs({ crew, meId, onOpenPrint, onRemoved }: { crew: Crew; meId: string; onOpenPrint: (p: Print, j: Job) => void; onRemoved: () => void }) {
  const admin = useIsAdmin(crew.id)
  const [jobs, setJobs] = useState<Job[]>([])
  const [prints, setPrints] = useState<Record<string, Print[]>>({})
  const [name, setName] = useState('')
  const [num, setNum] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [report, setReport] = useState<Job | null>(null)

  const load = useCallback(async () => {
    const { data: js, error } = await supabase.from('jobs').select('*').eq('crew_id', crew.id).order('created_at', { ascending: false })
    if (error) return setMsg(error.message)
    setJobs(js ?? [])
    const ids = (js ?? []).map((j) => j.id)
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

  async function upload(job: Job, file: File) {
    setBusy(job.id); setMsg(null)
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise
      const safe = file.name.replace(/[^\w.-]+/g, '_')
      const path = `${crew.id}/${job.id}/${Date.now()}_${safe}`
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
      <h2>{crew.name}{admin !== null && <span className="role">{admin ? 'Admin' : 'Crew'}</span>}</h2>
      {admin && <>
      <Members crew={crew} meId={meId} />
      <form className="row" onSubmit={addJob}>
        <input placeholder="Job name (e.g. Clarks Summit)" value={name} onChange={(e) => setName(e.target.value)} required />
        <input placeholder="Job #" value={num} onChange={(e) => setNum(e.target.value)} style={{ maxWidth: 140 }} />
        <button>Add job</button>
      </form>
      </>}
      {msg && <p className="msg">{msg}</p>}
      {jobs.map((j) => (
        <div key={j.id} className="card job">
          <div className="jobhead">
            <b>{j.name}</b>{j.job_number && <span className="muted"> #{j.job_number}</span>}
            {admin && <>
            <button onClick={() => setReport(j)}>📊 Footage report</button>
            <label className="upload" data-busy={busy === j.id || undefined}>
              {busy === j.id ? 'Uploading…' : 'Upload print (PDF)'}
              <input type="file" accept="application/pdf" hidden disabled={busy === j.id}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(j, f); e.target.value = '' }} />
            </label>
            </>}
          </div>
          <ul className="list">
            {(prints[j.id] ?? []).map((p) => (
              <li key={p.id}><button onClick={() => onOpenPrint(p, j)}>{p.file_name}<span className="muted">{p.page_count} pages</span></button></li>
            ))}
            {!(prints[j.id] ?? []).length && <li className="muted">No prints yet.</li>}
          </ul>
        </div>
      ))}
      {admin && <RemoveCrew crew={crew} jobs={jobs.length} onRemoved={onRemoved} />}
      {report && <Report job={report} onClose={() => setReport(null)} />}
    </div>
  )
}
