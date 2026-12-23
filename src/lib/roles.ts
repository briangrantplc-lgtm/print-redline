import { useEffect, useState } from 'react'
import { supabase } from './supabase'

/** 'owner' created the crew and is always an admin. */
export type Role = 'owner' | 'admin' | 'crew'

/** The crews this person runs. */
export async function crewsIRun(): Promise<Set<string>> {
  const { data } = await supabase.auth.getSession()
  const mine = await supabase.from('crew_members').select('crew_id').eq('user_id', data.session?.user.id ?? '').in('role', ['owner', 'admin'])
  return new Set((mine.data ?? []).map((m) => m.crew_id as string))
}

/**
 * Is this person an admin of the crew? Null while loading. The database enforces what each role can do
 * (0007_admin_crew_roles.sql); this only decides what to show, and shows the crew version when unsure.
 */
export function useIsAdmin(crewId: string): boolean | null {
  const [admin, setAdmin] = useState<{ crewId: string; yes: boolean } | null>(null)
  useEffect(() => {
    let on = true
    supabase.auth.getSession()
      .then(({ data }) => supabase.from('crew_members').select('role').eq('crew_id', crewId).eq('user_id', data.session?.user.id ?? '').maybeSingle())
      .then(({ data }) => { if (on) setAdmin({ crewId, yes: data?.role === 'owner' || data?.role === 'admin' }) })
    return () => { on = false }
  }, [crewId])
  return admin?.crewId === crewId ? admin.yes : null
}
