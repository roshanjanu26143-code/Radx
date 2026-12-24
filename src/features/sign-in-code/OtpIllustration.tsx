import type { OtpStage } from './OtpVerification'

/** One drawing for every stage; otp.css moves its parts, so changing stage never swaps the picture abruptly. */
export default function OtpIllustration({ stage }: { stage: OtpStage }) {
  return <div className="otp-art" aria-hidden="true">
    <span className="otp-glow"/>
    {stage === 'success' && <><span className="otp-ripple"/><span className="otp-ripple otp-ripple-late"/></>}
    <svg viewBox="0 0 160 132" width="160" height="132">
      <defs>
        <linearGradient id="otp-shield" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FFB627"/><stop offset=".5" stopColor="#FF9505"/><stop offset="1" stopColor="#CC5803"/></linearGradient>
        <linearGradient id="otp-ok" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#34D27B"/><stop offset="1" stopColor="#15803D"/></linearGradient>
      </defs>
      <circle className="otp-track" cx="80" cy="66" r="54"/>
      <circle className="otp-arc" cx="80" cy="66" r="54" pathLength="100"/>
      <g className="otp-orbit"><circle cx="80" cy="12" r="4" fill="#FFB627"/><circle cx="126.8" cy="93" r="3" fill="#E2711D"/><circle cx="33.2" cy="93" r="2.5" fill="#FFC971"/></g>
      <g className="otp-shield">
        <path d="M80 30l30 10.5v21c0 19-12.4 32.6-30 39.5-17.6-6.900-30-20.500-30-39.500v-21z" fill="url(#otp-shield)"/>
        <path d="M80 30l30 10.500v21c0 19-12.400 32.600-30 39.500z" fill="#fff" opacity=".12"/>
        <g fill="#fff"><rect x="67" y="60" width="26" height="20" rx="5"/><path d="M71.500 61v-5.500a8.500 8.500 0 0 1 17 0V61" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round"/></g>
        <path d="M80 67.500v5" stroke="#CC5803" strokeWidth="3.600" strokeLinecap="round"/>
      </g>
      <g className="otp-check"><circle cx="80" cy="66" r="38" fill="url(#otp-ok)"/><path d="M62.500 67.500l12 12 23.500-25" fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" pathLength="100"/></g>
    </svg>
  </div>
}
