// Functions that act with the service key must refuse a session that still owes its sign-in code:
// the database check that covers the normal API does not run for them.
type Rpc = { rpc: (name: string) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }> };

export const SIGN_IN_CODE_NEEDED = "Enter your verification code to finish signing in.";

/** `caller` must be a client that sends the person's own Authorization header. Refuses when the answer is unknown. */
export async function owesSignInCode(caller: unknown): Promise<boolean> {
  const { data, error } = await (caller as Rpc).rpc("sign_in_code_status");
  if (error) return error.code !== "PGRST202"; // PGRST202: the sign-in code migration is not applied here
  return (data as { code_needed?: boolean } | null)?.code_needed !== false;
}
