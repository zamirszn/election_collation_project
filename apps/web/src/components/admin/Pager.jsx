import { Button } from '../ui/button'

// Which numbers the pager shows: the first page, the last page, and the current page with one either
// side of it, with an ellipsis standing in for the run that was left out. A short list is printed
// whole — an ellipsis that hides one page is wider than the page it hides.
function pageItems(page, pageCount) {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1)

  const wanted = new Set([1, pageCount, page, page - 1, page + 1])
  // Near either end the window would otherwise leave a gap of one, which the ellipsis above would
  // spend two characters on. Widening to four numbers closes it.
  if (page <= 3) [2, 3, 4].forEach((n) => wanted.add(n))
  if (page >= pageCount - 2) [pageCount - 1, pageCount - 2, pageCount - 3].forEach((n) => wanted.add(n))

  const nums = [...wanted].filter((n) => n >= 1 && n <= pageCount).sort((a, b) => a - b)
  const out = []
  for (const n of nums) {
    if (out.length && n - out[out.length - 1] > 1) out.push('gap')
    out.push(n)
  }
  return out
}

// Numbered pages rather than a bare Previous/Next, because the two questions a reader has of a list
// of eleven thousand rows are "where am I" and "how much of it is there" — and a pair of arrows
// answers neither. The page number is not in the URL: this is a browse, not a link to share.
export default function Pager({ page, pageCount, onChange, label = 'Pages' }) {
  if (!pageCount || pageCount <= 1) return null

  return (
    <nav className="mt-4 flex flex-wrap items-center justify-center gap-1" aria-label={label}>
      <Button variant="outline" size="sm" onClick={() => onChange(page - 1)} disabled={page <= 1}>
        Previous
      </Button>
      {pageItems(page, pageCount).map((n, i) => (n === 'gap' ? (
        <span key={`gap-${i}`} aria-hidden="true" className="px-1 text-slate-400">…</span>
      ) : (
        <Button key={n} size="sm" variant={n === page ? 'default' : 'outline'}
          aria-current={n === page ? 'page' : undefined}
          aria-label={`Page ${n}`} onClick={() => onChange(n)}>
          {n}
        </Button>
      )))}
      <Button variant="outline" size="sm" onClick={() => onChange(page + 1)} disabled={page >= pageCount}>
        Next
      </Button>
    </nav>
  )
}
