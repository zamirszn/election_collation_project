// The download control, in one place so all six of them look the same.
//
// A spreadsheet is the main thing: it is what keeps a polling unit code a code and a figure a figure,
// which is the whole reason the format changed. CSV stays reachable — a script, a paste into another
// system, a phone with no spreadsheet app — but as a quiet link rather than a second button, because
// two equally weighted buttons is a question, and this is not a question anybody should have to
// answer before downloading a file.

import { Button } from '../ui/button'

const DownloadIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
    strokeLinejoin="round" className="mr-1.5 h-4 w-4" aria-hidden="true">
    <path d="M12 3v11m0 0 4-4m-4 4-4-4M4 19h16" />
  </svg>
)

// `onDownload` is called with 'xlsx' or 'csv'; the caller owns building the rows, because three of
// the six sites have to fetch or page before they have any. `buttonClassName` is for the one place
// that wants this button larger and greener than the rest.
export default function SheetDownload({
  onDownload, busy = false, busyLabel, label = 'Download spreadsheet',
  disabled = false, size = 'default', className = '', buttonClassName = '',
}) {
  const off = disabled || busy
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${className}`}>
      <Button size={size} onClick={() => onDownload('xlsx')} disabled={off} className={buttonClassName}>
        {busy ? (busyLabel ?? 'Preparing…') : (<><DownloadIcon />{label}</>)}
      </Button>
      <button
        type="button"
        onClick={() => onDownload('csv')}
        disabled={off}
        className="text-xs text-slate-500 underline decoration-slate-300 underline-offset-2 hover:text-slate-800 disabled:opacity-50"
      >
        or CSV
      </button>
    </div>
  )
}
