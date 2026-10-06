// One party's visual identity, in one place.
//
// A party has either an uploaded logo or nothing, and the nothing case is the common one: logos are
// uploaded through the admin Parties page into the `party-logos` bucket, and a party added five
// minutes ago has none. The fallback is the acronym in the party's own colour, which is what the
// agent's form and the Parties page already render — so a missing logo looks like a deliberate
// badge rather than a broken image.
//
// `alt` is empty on purpose wherever a visible text label sits next to the mark: the acronym is
// already there as text, and repeating it would make a screen reader say "PDP PDP".

const FALLBACK = '#475569'

export function partyColor(p) {
  return p?.color || FALLBACK
}

export default function PartyMark({ party, size = 24, className = '' }) {
  const p = party ?? {}
  const style = { width: size, height: size }
  if (p.logo_url) {
    return <img src={p.logo_url} alt="" style={style} className={`shrink-0 object-contain ${className}`} />
  }
  return (
    <span
      aria-hidden="true"
      style={{ ...style, background: partyColor(p), fontSize: Math.max(8, Math.round(size * 0.34)) }}
      className={`flex shrink-0 items-center justify-center rounded-full font-bold text-white ${className}`}
    >
      {String(p.acronym ?? '?').slice(0, 4)}
    </span>
  )
}
