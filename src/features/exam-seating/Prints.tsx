// Puts printed pages in a portal on <body>, so that the app around them is left out of the print.
import { createPortal } from 'react-dom'

export function PrintPortal({ children }: { children: React.ReactNode }) {
  return createPortal(<div className="xs-print-root">{children}</div>, document.body)
}
