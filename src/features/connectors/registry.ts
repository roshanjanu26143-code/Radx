// Connectors shown in Settings → Common Setup → Connectors. Each connector owns its own page under the
// "Connectors" navigation group (route = Connectors → <navChild>). Add new connectors here.
import { supabase } from '../../lib/supabase'

export type ConnectorStatus = { label: string; tone: 'muted' | 'info' | 'warning' | 'success' | 'danger' }
export type ConnectorDef = {
  key: string
  navChild: string
  title: string
  description: string
  brand: 'whatsapp' | 'sms' | 'gps' | 'camera'
  loadStatus?: (schoolId: string) => Promise<ConnectorStatus | null>
}

const WA_STATUS: Record<string, ConnectorStatus> = {
  not_connected: { label: 'Not Connected', tone: 'muted' }, connecting: { label: 'Connecting', tone: 'info' },
  verification_required: { label: 'Verification Required', tone: 'warning' }, connected: { label: 'Connected', tone: 'success' },
  expired: { label: 'Connection Expired', tone: 'danger' }, error: { label: 'Connection Error', tone: 'danger' }, disconnected: { label: 'Disconnected', tone: 'muted' },
}

export const CONNECTORS: ConnectorDef[] = [
  {
    key: 'whatsapp', navChild: 'WhatsApp', title: 'WhatsApp Business', brand: 'whatsapp',
    description: 'Connect the school\'s own WhatsApp Business number through Meta to send attendance, fee, exam, transport and circular updates to parents.',
    loadStatus: async schoolId => {
      const { data, error } = await supabase.from('whatsapp_connections').select('status,automation_active').eq('school_id', schoolId).maybeSingle()
      if (error) return null
      const s = WA_STATUS[data?.status || 'not_connected'] || WA_STATUS.not_connected
      return data?.status === 'connected' && data.automation_active ? { label: 'Connected · Active', tone: 'success' } : s
    },
  },
  {
    key: 'sms', navChild: 'SMS', title: 'SMS', brand: 'sms',
    description: 'Connect the school\'s own DLT-registered SMS provider account and sender ID for parent SMS alerts.',
  },
]
