import { NextResponse } from 'next/server'
import { API } from '@/lib/content'

/** Hands over to the RADX download service, which checks the release and answers with a link that works for two minutes. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ok = id === 'windows' || /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
  if (!ok) return new NextResponse(null, { status: 302, headers: { Location: '/download?problem=invalid_request' } })
  return NextResponse.redirect(`${API}/download/acadamix/${id === 'windows' ? 'latest' : id}`, { status: 302, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } })
}
