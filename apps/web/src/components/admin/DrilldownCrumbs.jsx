import { Link } from 'react-router-dom'

// The breadcrumb for the situation room. Every level is a real URL, so this doubles as the story
// for the Android back button and makes any level linkable.
//
// `crumbs` holds the ancestors between the election and the current level — the election itself is
// always rendered, so callers pass only what sits below it.
export default function DrilldownCrumbs({ election, crumbs = [] }) {
  return (
    <nav className="mb-2 flex flex-wrap gap-1 text-sm text-ng-dark" aria-label="Breadcrumb">
      <Link to="/admin/results" className="underline">All elections</Link>
      {election && (
        <span>/ <Link to={`/admin/results/${election.id}`} className="underline">{election.name}</Link></span>
      )}
      {crumbs.map((c) => (
        <span key={c.to}>/ <Link to={c.to} className="underline">{c.label}</Link></span>
      ))}
    </nav>
  )
}
