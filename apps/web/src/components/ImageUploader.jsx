import { useRef, useState } from 'react'
import { prepareImage } from '../lib/images'

// Camera or gallery, several photos, each compressed to 1 MB or less and hashed.
// `max` caps how many photos can be held (the incident form takes one). Omitted, it behaves as before.
export default function ImageUploader({ images, onChange, disabled, max }) {
  const input = useRef(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const add = async (e) => {
    const files = [...e.target.files]; e.target.value = ''
    if (!files.length) return
    setBusy(true); setErr('')
    try {
      const prepared = []
      for (const f of files) prepared.push({ ...(await prepareImage(f)), preview: URL.createObjectURL(f) })
      const merged = [...images, ...prepared.filter((p) => !images.some((i) => i.sha256 === p.sha256))]
      onChange(max ? merged.slice(0, max) : merged)
    } catch { setErr('Could not read that photo. Try again.') }
    setBusy(false)
  }
  const remove = (sha) => onChange(images.filter((i) => i.sha256 !== sha))

  return (
    <div>
      <input ref={input} type="file" accept="image/*" capture="environment" multiple={max !== 1} hidden onChange={add} />
      <div className="flex flex-wrap gap-3">
        {images.map((i) => (
          <div key={i.sha256} className="relative">
            <img src={i.preview} alt="Result sheet photo" className="h-24 w-24 rounded-lg border object-cover" />
            <span className="absolute bottom-0 left-0 rounded-tr bg-black/60 px-1 text-[10px] text-white">{(i.size / 1024).toFixed(0)} KB</span>
            {!disabled && <button type="button" onClick={() => remove(i.sha256)} aria-label="Remove photo" className="absolute -right-2 -top-2 h-6 w-6 rounded-full bg-red-600 text-sm text-white">×</button>}
          </div>
        ))}
        {!disabled && !(max && images.length >= max) && (
          <button type="button" onClick={() => input.current.click()} disabled={busy} className="flex h-24 w-24 items-center justify-center rounded-lg border-2 border-dashed border-slate-300 px-2 text-center text-sm text-slate-600">
            {busy ? 'Preparing…' : 'Add photo'}
          </button>
        )}
      </div>
      {err && <p role="alert" className="mt-2 text-sm text-red-700">{err}</p>}
    </div>
  )
}