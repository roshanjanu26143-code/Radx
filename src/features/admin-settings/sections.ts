/** Settings pages, in menu order. */
export const SETTINGS_SECTIONS = ['School Information', 'Users & Passwords', 'Connectors', 'Data & Storage', 'Subscription & Billing', 'Audit Log'] as const
export type SettingsSection = typeof SETTINGS_SECTIONS[number]
