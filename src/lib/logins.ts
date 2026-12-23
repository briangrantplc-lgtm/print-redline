import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js'
import { supabase } from './supabase'

/**
 * Crews can sign in with a plain username, so nobody needs an email address. Supabase only knows emails, so a
 * username is stored with this ending. ".invalid" can never be a real address, so no mail can go to a stranger.
 */
const USERNAME_ENDING = '@crew.invalid'

export const MIN_PASSWORD = 8

/** What someone typed to sign in, as the email Supabase knows them by. Capitals and spaces don't matter. */
export function loginToEmail(typed: string): string {
  const t = typed.toLowerCase().replace(/\s+/g, '')
  return t.includes('@') ? t : t + USERNAME_ENDING
}

/** The other way round, to show an admin what the person types. */
export function emailToLogin(email: string): string {
  return email.endsWith(USERNAME_ENDING) ? email.slice(0, -USERNAME_ENDING.length) : email
}

/** What is wrong with a new login, or null. */
export function loginProblem(typed: string): string | null {
  const t = typed.trim()
  return /^[\w.-]+(\s+[\w.-]+)*$/.test(t) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)
    ? null : 'Use letters and numbers for the username, or a full email address'
}

const WORDS = ('amber anchor apple arrow aspen badger barrel beacon birch bison bridge brook canyon cedar cider clover cobalt ' +
  'comet copper coral crane delta eagle ember falcon fern forest fossil garnet ginger granite harbor hazel hickory island ' +
  'ivory jasper juniper lantern laurel lemon lilac maple marble meadow mesa nickel oak ocean olive orbit otter pebble pepper ' +
  'pine planet prairie quartz raven river rocket saddle salmon silver spruce summit timber tulip tundra velvet walnut willow').split(' ')

/** A password that is easy to read out over the phone, such as "maple-river-4821". */
export function suggestPassword(): string {
  const [a, b, n] = crypto.getRandomValues(new Uint32Array(3))
  return `${WORDS[a % WORDS.length]}-${WORDS[b % WORDS.length]}-${1000 + (n % 9000)}`
}

type Request =
  | { action: 'add_person'; crew: string; name: string; email: string; password: string; role: 'admin' | 'crew' }
  | { action: 'set_password'; crew: string; member: string; password: string }

/** The name supabase/functions/crew-logins was deployed under in Supabase. A function can't be renamed there. */
const FUNCTION_NAME = 'smart-api'

/** Ask supabase/functions/crew-logins to do something that needs an admin. Throws a message to show. */
export async function office(request: Request): Promise<{ password_set?: boolean }> {
  const { data, error } = await supabase.functions.invoke(FUNCTION_NAME, { body: request })
  if (!error) return data
  if (error instanceof FunctionsHttpError) {
    const res = error.context as Response
    if (res.status === 404) throw new Error(`Logins aren't set up in Supabase yet. The ${FUNCTION_NAME} function is missing.`)
    const body = await res.json().catch(() => null)
    throw new Error(body?.error ?? 'Something went wrong. Try again')
  }
  if (error instanceof FunctionsFetchError) throw new Error("Couldn't reach the server. Check your connection and try again")
  throw error
}
