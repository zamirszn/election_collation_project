import { useState } from 'react'

// Thumbnail that opens a full-screen viewer with zoom buttons and scroll/drag-to-pan.
export default function ZoomImage({ src, alt }) {
  const [open, setOpen] = useState(false)
  const [zoom, setZoom] = useState(1)
  const close = () => { setOpen(false); setZoom(1) }
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="block w-full overflow-hidden rounded-lg border border-slate-200" aria-label="Open photo to zoom">
        <img src={src} alt={alt} className="w-full object-contain" />
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex flex-col bg-black/90" role="dialog" aria-modal="true" onKeyDown={(e) => e.key === 'Escape' && close()}>
          <div className="flex items-center justify-end gap-2 p-3 text-white">
            <button className="rounded bg-white/20 px-3 py-2" onClick={() => setZoom((z) => Math.max(1, +(z - 0.5).toFixed(1)))} aria-label="Zoom out">−</button>
            <span className="w-14 text-center text-sm">{Math.round(zoom * 100)}%</span>
            <button className="rounded bg-white/20 px-3 py-2" onClick={() => setZoom((z) => Math.min(5, +(z + 0.5).toFixed(1)))} aria-label="Zoom in">+</button>
            <button className="rounded bg-white/20 px-3 py-2" onClick={() => setZoom(1)}>Reset</button>
            <button className="rounded bg-white px-3 py-2 text-black" onClick={close} autoFocus>Close</button>
          </div>
          <div className="flex-1 overflow-auto">
            <img src={src} alt={alt} style={{ width: `${zoom * 100}%`, maxWidth: 'none' }} className="mx-auto block" onDoubleClick={() => setZoom((z) => (z === 1 ? 2.5 : 1))} />
          </div>
        </div>
      )}
    </>
  )
}
