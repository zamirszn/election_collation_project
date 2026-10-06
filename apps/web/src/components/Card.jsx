import { Link } from 'react-router-dom'

// The two shapes every dashboard page is built from. Kept here rather than in each page so the
// console's cards cannot drift apart — the same radius, the same border, the same heading scale.

export default function Card({ title, subtitle, actions, children, className = '', as: Tag = 'section' }) {
  return (
    <Tag className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-sm ${className}`}>
      {(title || subtitle || actions) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {title && <h2 className="font-display text-base font-bold text-slate-900">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
          </div>
          {actions && <div className="shrink-0">{actions}</div>}
        </div>
      )}
      {children}
    </Tag>
  )
}

// A headline number. When it is given a `to` it becomes a link, with a chevron that is always
// visible — a hover-only affordance is invisible on the phones these screens get used from.
export function StatTile({ label, value, to, hint, accent = false }) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className={`block font-display text-3xl font-extrabold tabular-nums leading-none ${accent ? 'text-ng-dark' : 'text-slate-900'}`}>{value}</span>
        <span className="mt-1.5 block text-sm font-medium text-slate-700">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-slate-500">{hint}</span>}
      </span>
      {to && <span aria-hidden="true" className="shrink-0 self-center text-slate-400">›</span>}
    </>
  )

  const cls = 'flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm'
  return to
    ? <Link to={to} className={`${cls} hover:border-ng/40 hover:bg-slate-50 focus-visible:bg-slate-50`}>{body}</Link>
    : <div className={cls}>{body}</div>
}
