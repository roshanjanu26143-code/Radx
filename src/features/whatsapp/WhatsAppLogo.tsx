export function WhatsAppLogo({ size = 40 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 48 48" role="img" aria-label="WhatsApp Business" className="wa-logo">
    <circle cx="24" cy="24" r="24" fill="#25D366" />
    <path fill="#fff" d="M24 10.5c-7.4 0-13.4 5.9-13.4 13.2 0 2.5.7 4.9 2 6.9L10.6 37.5l7.1-1.9c1.9 1 4.1 1.6 6.3 1.6 7.4 0 13.4-5.9 13.4-13.3S31.4 10.5 24 10.5Zm0 24.3c-2 0-4-.5-5.7-1.6l-.4-.2-4.2 1.1 1.1-4.1-.3-.4c-1.2-1.8-1.8-3.8-1.8-5.9 0-6 5-10.9 11.2-10.9s11.1 4.9 11.1 10.9-5 11.1-11 11.1Z" />
    <text x="24" y="28.4" textAnchor="middle" fontSize="11" fontWeight="800" fill="#25D366" fontFamily="Arial, sans-serif">B</text>
  </svg>
}
