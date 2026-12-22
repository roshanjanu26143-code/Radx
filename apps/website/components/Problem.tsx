'use client'
import { useSearchParams } from 'next/navigation'

const TEXT: Record<string, string> = {
  no_stable_release: 'There is no Stable release to download yet.', withdrawn: 'RADX withdrew that version, so it can no longer be downloaded. Choose another version below.', not_found: 'That version is not available. Choose one of the versions below.',
  storage_error: 'The installer could not be delivered right now. Please try again in a few minutes.', rate_limited: 'Too many downloads from your connection. Please wait a few minutes and try again.', invalid_request: 'That download link is not valid. Use the button below.',
}
/** Shown when a download link could not be served and the visitor was sent back here. */
export function Problem() { const code = useSearchParams().get('problem'); return code ? <p className="alert" role="alert">{TEXT[code] ?? TEXT.not_found}</p> : null }
