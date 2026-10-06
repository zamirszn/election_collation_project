import { Link } from 'react-router-dom'
import { Card as UiCard, CardHeader, CardTitle, CardDescription, CardContent } from './ui/card'
import { cn } from './ui/utils'

export default function Card({ title, subtitle, actions, children, className = '', as: Tag = 'section' }) {
  return (
    <UiCard as={Tag} className={cn('overflow-hidden', className)}>
      {(title || subtitle || actions) && (
        <CardHeader className="flex-row items-start justify-between gap-4 space-y-0 border-b border-slate-100 bg-slate-50/60">
          <div className="min-w-0">
            {title && <CardTitle>{title}</CardTitle>}
            {subtitle && <CardDescription className="mt-1">{subtitle}</CardDescription>}
          </div>
          {actions && <div className="shrink-0">{actions}</div>}
        </CardHeader>
      )}
      {title || subtitle || actions ? <CardContent className="pt-5">{children}</CardContent> : children}
    </UiCard>
  )
}

export function StatTile({ label, value, to, hint, accent = false }) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className={cn('block font-display text-3xl font-bold tabular-nums leading-none', accent ? 'text-ng-dark' : 'text-slate-950')}>{value}</span>
        <span className="mt-2 block text-sm font-semibold text-slate-700">{label}</span>
        {hint && <span className="mt-1 block text-xs leading-relaxed text-slate-500">{hint}</span>}
      </span>
      {to && <span aria-hidden="true" className="mt-1 shrink-0 text-lg text-slate-400">→</span>}
    </>
  )
  const cls = 'group flex min-h-28 items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:border-ng/30 hover:shadow-md'
  return to ? <Link to={to} className={cls}>{body}</Link> : <div className={cls}>{body}</div>
}
