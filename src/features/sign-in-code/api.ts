import { supabase } from '../../lib/supabase'

export type Sent = { ok: true; challengeId: string; destination: string; resendIn: number; expiresIn: number }
export type Failure = { ok: false; reason: string; message: string; retryIn?: number }
export type VerifyResult = { ok: true } | { ok: false; reason: 'invalid' | 'expired' | 'locked' | 'error'; message: string }

type Reply = { ok?: boolean; reason?: string; ready?: boolean; already_verified?: boolean; challenge_id?: string; destination?: string; resend_in?: number; expires_in?: number; retry_in?: number; attempts_left?: number; error?: string }

/** Calls an Edge Function and also reads the answer it gives with an error status. `null` means it could not be reached. */
export async function callFunction<T extends object>(name: string, body: object): Promise<T | null> {
  const { data, error } = await supabase.functions.invoke(name, { body })
  if (!error) return data as T
  const response = (error as { context?: unknown }).context
  return response instanceof Response ? await response.json().catch(() => null) : null
}

const call = (body: object) => callFunction<Reply>('auth-otp', body)

export const waitText = (seconds: number) => (seconds < 90 ? `${Math.max(1, seconds)} seconds` : `${Math.ceil(seconds / 60)} minutes`)

function failure(reply: Reply | null): Failure {
  const reason = reply?.reason || 'error', wait = waitText(reply?.retry_in ?? 900)
  const message = reason === 'wait' ? `Wait ${wait} before asking for another code.`
    : reason === 'limited' ? `Too many codes were requested. Try again in ${wait}.`
    : reason === 'not_configured' ? 'Verification codes are not set up yet. Contact RADX support.'
    : reason === 'not_sent' ? 'The code could not be sent. Try again in a moment.'
    : reason === 'signed_out' ? 'Your sign-in has timed out. Log in again.'
    : reason === 'refused' ? 'We could not verify these details. Check them and try again.'
    : 'Verification is not available right now. Check your connection and try again.'
  return { ok: false, reason, message, retryIn: reply?.retry_in }
}

/** Asks the database whether this session still owes a code. The database enforces the answer on every request. */
export async function codeNeeded(): Promise<boolean> {
  const { data, error } = await supabase.rpc('sign_in_code_status')
  if (error?.code === 'PGRST202') return false // sign-in codes are not installed on this server
  if (error) throw new Error('Could not check your sign-in. Check your connection and try again.')
  return data?.code_needed === true
}

/** True when the server can send codes. When it cannot, new accounts keep using the confirmation link. */
export const codesReady = async () => (await call({ action: 'ready' }).catch(() => null))?.ready === true

export type Purpose =
  | { purpose: 'sign_in'; proof?: string }
  | { purpose: 'confirm_email'; email: string; password: string }
  | { purpose: 'confirm_email'; email: string; user_id: string; registration_token: string }

export async function sendCode(who: Purpose, resend = false): Promise<Sent | { ok: true; alreadyVerified: true } | Failure> {
  const reply = await call({ ...who, action: resend ? 'resend' : 'start' }).catch(() => null)
  if (!reply?.ok) return failure(reply)
  if (reply.already_verified) return { ok: true, alreadyVerified: true }
  return { ok: true, challengeId: reply.challenge_id!, destination: reply.destination!, resendIn: reply.resend_in ?? 45, expiresIn: reply.expires_in ?? 300 }
}

export async function checkCode(purpose: Purpose['purpose'], challengeId: string, code: string): Promise<VerifyResult> {
  const reply = await call({ action: 'verify', purpose, challenge_id: challengeId, code }).catch(() => null)
  if (reply?.ok === true) return { ok: true }
  if (reply?.reason === 'invalid') {
    const left = reply.attempts_left
    return { ok: false, reason: 'invalid', message: left ? `Check the code and try again. ${left} ${left === 1 ? 'attempt' : 'attempts'} left.` : 'Check the code and try again.' }
  }
  if (reply?.reason === 'expired') return { ok: false, reason: 'expired', message: 'This code no longer works. Ask for a new one.' }
  if (reply?.reason === 'locked') return { ok: false, reason: 'locked', message: 'Too many wrong codes. Ask for a new one.' }
  return { ok: false, reason: 'error', message: failure(reply).message }
}
