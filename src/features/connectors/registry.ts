// Connectors shown in Settings → Connectors. Each one opens its own configuration page there.
import { supabase } from '../../lib/supabase'
import { WHATSAPP_AVAILABLE } from '../whatsapp/available'
import { callAi, type AiStatus } from '../ai-assistant/api'

export type ConnectorStatus = { label: string; tone: 'muted' | 'info' | 'warning' | 'success' | 'danger'; error?: string }
export type ConnectorKey = 'whatsapp' | 'sms' | 'gps' | 'camera' | 'ai'
export type ConnectorDef = { key: ConnectorKey; title: string; description: string; steps: string[]; loadStatus: (schoolId: string) => Promise<ConnectorStatus> }

const WA_STATUS: Record<string, ConnectorStatus> = {
  not_connected: { label: 'Not connected', tone: 'muted' }, connecting: { label: 'Connecting', tone: 'info' }, verification_required: { label: 'Verification required', tone: 'warning' },
  connected: { label: 'Connected', tone: 'success' }, expired: { label: 'Connection expired', tone: 'danger' }, error: { label: 'Connection error', tone: 'danger' }, disconnected: { label: 'Disconnected', tone: 'muted' },
}
const SMS_STATUS: Record<string, ConnectorStatus> = {
  not_connected: { label: 'Not connected', tone: 'muted' }, disconnected: { label: 'Disconnected', tone: 'muted' }, connected: { label: 'Connected', tone: 'success' },
  connection_error: { label: 'Connection error', tone: 'danger' }, connection_expired: { label: 'Connection expired', tone: 'danger' },
}
const UNKNOWN: ConnectorStatus = { label: 'Status not available', tone: 'warning' }

const ALL: ConnectorDef[] = [
  {
    key: 'whatsapp', title: 'WhatsApp Business', description: 'Send attendance, fee, exam and transport updates from the school\'s own WhatsApp number.',
    steps: ['Keep the school\'s Meta Business account and a phone number that is not used in the WhatsApp app ready.', 'Select Connect and sign in to Meta in the window that opens.', 'Choose the business and phone number, then return here.', 'Send a test message before you switch on automatic messages.'],
    loadStatus: async schoolId => {
      const { data, error } = await supabase.from('whatsapp_connections').select('status').eq('school_id', schoolId).maybeSingle()
      return error ? { label: 'Not available yet', tone: 'muted' } : WA_STATUS[data?.status || 'not_connected'] || UNKNOWN
    },
  },
  {
    key: 'sms', title: 'SMS', description: 'Send SMS alerts to parents with the school\'s own DLT-registered account and sender ID.',
    steps: ['Register the school, its sender ID and its templates on a DLT portal.', 'Open Setup, choose the provider and enter the Auth Key. It is stored on the server and never shown again.', 'Add the approved templates.', 'Send a test SMS, then activate sending.'],
    loadStatus: async schoolId => {
      const { data, error } = await supabase.rpc('sms_get_overview', { p_school_id: schoolId })
      const o = data as { status?: string; status_detail?: string | null } | null
      if (error || !o) return UNKNOWN
      const s = SMS_STATUS[o.status || 'not_connected'] || { label: (o.status || '').replace(/_/g, ' '), tone: 'warning' as const }
      return s.tone === 'danger' ? { ...s, error: o.status_detail || undefined } : s
    },
  },
  {
    key: 'gps', title: 'GPS for buses', description: 'Register the GPS tracker fitted in each bus so its real position shows on the map.',
    steps: ['Add the bus under Transport → Buses first.', 'Register the tracker here with its IMEI and model. Copy the address and token shown.', 'Enter that address and token in the tracker or in the tracker company\'s portal.', 'The status changes to Connected when the first real position arrives.'],
    loadStatus: async schoolId => {
      const { data, error } = await supabase.from('school_bus_gps_devices').select('status,last_seen_at,last_error,last_error_at').eq('school_id', schoolId)
      if (error) return UNKNOWN
      if (!data?.length) return { label: 'No trackers', tone: 'muted' }
      const online = data.filter(d => d.last_seen_at && Date.now() - Date.parse(d.last_seen_at) < 10 * 60_000).length
      const failed = data.filter(d => d.last_error && (!d.last_seen_at || (d.last_error_at || '') > d.last_seen_at)).sort((a, b) => (b.last_error_at || '').localeCompare(a.last_error_at || ''))[0]
      return { label: online + ' of ' + data.length + ' sending', tone: failed ? 'danger' : online === data.length ? 'success' : 'warning', error: failed?.last_error || undefined }
    },
  },
  {
    key: 'camera', title: 'Safety Camera', description: 'Connect the school\'s CCTV cameras for Campus Safety: live view, alerts and incidents.',
    steps: ['Install the RADX Safety Gateway on a computer in the school network. Campus Safety → Camera Management shows the steps.', 'Pair the gateway with the code shown there.', 'Add each camera or recorder. Camera passwords are encrypted for the gateway and are never shown in the browser.', 'Place each camera on the School Design plan and choose what it should watch for.'],
    loadStatus: async schoolId => {
      const access = await supabase.rpc('safety_my_access', { p_school_id: schoolId })
      const a = access.data as { available?: boolean; entitled?: boolean; active?: boolean } | null
      if (access.error || !a?.available) return { label: 'Not switched on by RADX', tone: 'muted' }
      if (!a.entitled && !a.active) return { label: 'Not in your plan', tone: 'muted' }
      const { data, error } = await supabase.rpc('safety_cameras', { p_school_id: schoolId })
      if (error) return UNKNOWN
      const cameras = ((data as { cameras?: { status: string; is_simulated: boolean }[] })?.cameras || []).filter(c => !c.is_simulated)
      if (!cameras.length) return { label: 'No cameras', tone: 'muted' }
      const online = cameras.filter(c => c.status === 'online').length
      return { label: online + ' of ' + cameras.length + ' online', tone: online === cameras.length ? 'success' : online ? 'warning' : 'danger' }
    },
  },
  {
    key: 'ai', title: 'AI Assistant', description: 'Turn Acadamix AI on or off and add school documents it may answer from.',
    steps: ['Switch the assistant on. Every person only gets answers from pages they can already open.', 'Add school documents if the assistant should answer from them.', 'Open the assistant with the Acadamix AI tab on the right edge of any page.'],
    loadStatus: async schoolId => {
      const s = await callAi<AiStatus>('status', schoolId)
      return !s.provider_configured ? { label: 'Not set up by RADX', tone: 'warning' } : s.access.allowed ? { label: 'On', tone: 'success' } : { label: 'Off', tone: 'muted' }
    },
  },
]
export const CONNECTORS = ALL.filter(c => c.key !== 'whatsapp' || WHATSAPP_AVAILABLE)
