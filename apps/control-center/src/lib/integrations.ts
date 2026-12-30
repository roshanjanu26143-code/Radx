export type Kind = 'database' | 'storage' | 'hosting'
export const isKind = (s: string): s is Kind => ['database', 'storage', 'hosting'].includes(s)
export type Integration = {
  id: string; kind: Kind; provider: 'supabase' | 'vercel' | 'other'; project_name: string; project_ref: string | null
  team: string | null; region: string | null; dashboard_url: string | null; note: string; updated_at: string
}

/** Pages of the linked project at its provider. They open with the admin's own Supabase or Vercel sign-in. */
export function providerLinks(i: Integration): [string, string][] {
  if (i.provider === 'supabase' && i.project_ref) {
    const base = `https://supabase.com/dashboard/project/${i.project_ref}`
    return i.kind === 'storage' ? [['Open storage', `${base}/storage/buckets`], ['Project home', base]]
      : [['Open database', `${base}/editor`], ['Project home', base], ['Backups', `${base}/database/backups/scheduled`], ['Logs', `${base}/logs/explorer`]]
  }
  if (i.provider === 'vercel' && i.project_ref && i.team) {
    const base = `https://vercel.com/${i.team}/${i.project_ref}`
    return [['Open hosting project', base], ['Deployments', `${base}/deployments`], ['Logs', `${base}/logs`], ['Domains', `${base}/settings/domains`]]
  }
  return i.dashboard_url ? [['Open project', i.dashboard_url]] : []
}
