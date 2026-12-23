// Creates logins, sets passwords and removes crews for admins.
// These need the project's secret key, which Supabase gives this function and which never reaches the app.
// Every request is first checked in the database as the person who sent it (0009_admin_logins.sql).
// Deploy in Supabase: Edge Functions -> Deploy a new function -> Via Editor, named crew-logins. Keep "Verify JWT" on.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

const url = Deno.env.get('SUPABASE_URL')!
const secretKeys = Deno.env.get('SUPABASE_SECRET_KEYS')
const secret = (secretKeys && JSON.parse(secretKeys).default) || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const noSession = { persistSession: false, autoRefreshToken: false }
const office = createClient(url, secret, { auth: noSession })

/** A message to show the admin. */
class Refused extends Error {}

const MIN_PASSWORD = 8
function goodPassword(p: unknown): string {
  if (typeof p !== 'string' || p.length < MIN_PASSWORD) throw new Refused(`The password needs at least ${MIN_PASSWORD} characters`)
  return p
}

async function ask<T>(asCaller: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await asCaller.rpc(fn, args)
  if (error) throw new Refused(error.message)
  return data as T
}

async function addPerson(asCaller: SupabaseClient, b: Record<string, unknown>) {
  const name = String(b.name ?? '').trim()
  const email = String(b.email ?? '').trim().toLowerCase()
  if (!name || !email) throw new Refused('Enter a name and a login')
  const member = { c: b.crew, member_name: name, new_role: b.role }

  const existing = await ask<{ id: string; on_a_crew: boolean } | null>(asCaller, 'find_login', { c: b.crew, login: email })
  if (existing) {
    // Someone working on another crew keeps their password. Someone who was removed comes back with the new one.
    const password = existing.on_a_crew ? null : goodPassword(b.password)
    if (password) {
      const { error } = await office.auth.admin.updateUserById(existing.id, { password, email_confirm: true })
      if (error) throw new Refused(error.message)
    }
    await ask(asCaller, 'add_member', { ...member, member: existing.id })
    return { password_set: password !== null }
  }

  const { data, error } = await office.auth.admin.createUser({
    email, password: goodPassword(b.password), email_confirm: true, user_metadata: { name },
  })
  if (error) throw new Refused(error.message)
  try {
    await ask(asCaller, 'add_member', { ...member, member: data.user.id })
  } catch (e) {
    await office.auth.admin.deleteUser(data.user.id) // don't leave a login behind that is on no crew
    throw e
  }
  return { password_set: true }
}

async function setPassword(asCaller: SupabaseClient, b: Record<string, unknown>) {
  const password = goodPassword(b.password)
  if (!await ask<boolean>(asCaller, 'can_set_password', { c: b.crew, member: b.member })) {
    throw new Refused("You can't set this person's password. They are on a crew you don't run, or they created a crew")
  }
  const { error } = await office.auth.admin.updateUserById(String(b.member), { password, email_confirm: true })
  if (error) throw new Refused(error.message)
  return { password_set: true }
}

async function filesIn(bucket: string, folder: string): Promise<string[]> {
  const files: string[] = []
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await office.storage.from(bucket).list(folder, { limit: 1000, offset })
    if (error) throw error
    for (const f of data) {
      const path = `${folder}/${f.name}`
      if (f.id) files.push(path)
      else files.push(...await filesIn(bucket, path))
    }
    if (data.length < 1000) return files
  }
}

async function removeCrew(asCaller: SupabaseClient, b: Record<string, unknown>) {
  await ask(asCaller, 'remove_crew', { c: b.crew })
  // The crew is gone and nobody can open its files any more, so a failure here only leaves unused files behind.
  for (const bucket of ['prints', 'billing']) {
    try {
      const files = await filesIn(bucket, String(b.crew))
      for (let i = 0; i < files.length; i += 100) {
        const { error } = await office.storage.from(bucket).remove(files.slice(i, i + 100))
        if (error) throw error
      }
    } catch (e) { console.error(`Files left in ${bucket}/${b.crew}`, e) }
  }
  return {}
}

const actions: Record<string, (asCaller: SupabaseClient, b: Record<string, unknown>) => Promise<unknown>> = {
  add_person: addPerson, set_password: setPassword, remove_crew: removeCrew,
}

Deno.serve(async (req) => {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': req.headers.get('Access-Control-Request-Headers') ?? 'authorization, apikey, content-type, x-client-info',
  }
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: cors })
  try {
    const asCaller = createClient(url, req.headers.get('apikey') ?? '', {
      auth: noSession, global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    })
    const body = await req.json()
    const action = Object.hasOwn(actions, body?.action) ? actions[body.action] : null
    if (!action) return reply({ error: 'Unknown request' }, 400)
    return reply(await action(asCaller, body))
  } catch (e) {
    if (e instanceof Refused) return reply({ error: e.message }, 400)
    console.error(e)
    return reply({ error: 'Something went wrong. Try again' }, 500)
  }
})
