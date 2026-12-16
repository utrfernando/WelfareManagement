import { createClient } from '@supabase/supabase-js'

// The project's public address and publishable key. Both are public by design (every visitor's
// browser receives them); Row Level Security is what protects the data. Used when the hosting
// provider's environment variables are missing or still hold the .env.example placeholders.
// NEVER put the secret / service_role key here.
const PROJECT_URL = 'https://ifytvyavdxgyiphavsgn.supabase.co'
const PROJECT_KEY = 'sb_publishable_CB0e7hd9aORW-O-nwicAAQ_me8VbQxK'

const envUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim()
const envKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim()
const url = envUrl && /^https?:\/\/[^\s]+$/.test(envUrl) && !envUrl.includes('your-project') ? envUrl : PROJECT_URL
const key = envKey && envKey.startsWith('sb_publishable_') && envKey !== 'sb_publishable_xxx' ? envKey : PROJECT_KEY

export const isConfigured = Boolean(url && key)

export const supabase = createClient(url ?? 'http://localhost', key ?? 'missing', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
})

/**
 * A throw-away client used by administrators to create another person's
 * login without replacing the administrator's own session.
 */
export function isolatedClient() {
  return createClient(url!, key!, { auth: { persistSession: false, autoRefreshToken: false, storageKey: 'wh-isolated' } })
}

/** Call a Postgres function and throw a readable Error on failure. */
export async function rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(friendlyError(error.message))
  return data as T
}

export function friendlyError(message: string): string {
  if (message.includes('row-level security')) return 'You do not have permission to do that.'
  if (message.includes('duplicate key')) return 'That record already exists.'
  if (message.includes('violates foreign key')) return 'This record is linked to other records and cannot be removed.'
  if (message.startsWith('POSSIBLE_DUPLICATE')) return message
  return message.replace(/^Permission denied: /, 'Permission denied: ')
}

/** Plain-language versions of common Supabase Auth sign-up / sign-in errors. */
export function authError(message: string): string {
  const m = message.toLowerCase()
  if (m.includes('rate limit')) return 'Too many sign-up emails were sent recently. Please wait an hour and try again, or ask the administrator to set up custom email (SMTP) in Supabase.'
  if (m.includes('sending') && m.includes('email')) return 'Your account could not be emailed a confirmation link. The administrator needs to set up email (SMTP) in Supabase, or turn off "Confirm email".'
  if (m.includes('already registered') || m.includes('already been registered')) return 'An account with this email already exists. Sign in, or use "Forgot password".'
  if (m.includes('database error saving new user')) return 'The account could not be created because the database rejected it. Please tell the administrator.'
  if (m.includes('password') && (m.includes('weak') || m.includes('pwned') || m.includes('leaked') || m.includes('characters'))) return 'Please choose a stronger password (longer, with letters, numbers and symbols, not a commonly used one).'
  if (m.includes('invalid') && m.includes('email')) return 'Please enter a valid email address.'
  if (m.includes('email not confirmed')) return 'Please confirm your email first: open the link we sent you.'
  return message
}

/** Throw on a Supabase query error, return data otherwise. */
// The client is untyped (no generated DB types): rows are `any` and callers cast to their row types.
export function unwrap<T>(res: { data: T; error: { message: string } | null }): Exclude<T, null> {
  if (res.error) throw new Error(friendlyError(res.error.message))
  return res.data as Exclude<T, null>
}

export function publicUrl(bucket: string, path: string) {
  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl
}

export async function uploadFile(bucket: string, folder: string, file: File, maxMb = 5): Promise<string> {
  const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
  if (!allowed.includes(file.type)) throw new Error('Only JPG, PNG, WebP or PDF files are allowed')
  if (file.size > maxMb * 1024 * 1024) throw new Error(`File must be smaller than ${maxMb} MB`)
  const ext = file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin'
  const path = `${folder}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`
  const { error } = await supabase.storage.from(bucket).upload(path, file, { upsert: false, contentType: file.type })
  if (error) throw new Error(friendlyError(error.message))
  return path
}

export async function signedUrl(bucket: string, path: string) {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 300)
  if (error) throw new Error(error.message)
  return data.signedUrl
}
