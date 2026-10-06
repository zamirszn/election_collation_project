import { NavLink } from 'react-router-dom'
import Layout from '../../components/Layout'

const LINKS = [
  ['/admin', 'Overview', true], ['/admin/results', 'Results'], ['/admin/import', 'Import results'],
  ['/admin/elections', 'Elections'], ['/admin/parties', 'Parties'],
  ['/admin/polling-units', 'Polling units'], ['/admin/geography', 'Geography'], ['/admin/users', 'Users'],
  ['/admin/audit', 'Audit log'], ['/admin/export', 'Export'],
]

export function Msg({ msg }) {
  if (!msg) return null
  return <p role={msg.bad ? 'alert' : 'status'} className={`mt-3 rounded-lg p-3 text-sm ${msg.bad ? 'bg-red-50 text-red-800' : 'bg-ng-soft text-ng-dark'}`}>{msg.text}</p>
}

export default function AdminPage({ title, children }) {
  return (
    <Layout title={title}>
      <nav aria-label="Admin sections" className="-mt-2 mb-6 flex flex-wrap gap-2">
        {LINKS.map(([to, label, end]) => (
          <NavLink key={to} to={to} end={end}
            className={({ isActive }) => `rounded-full border px-3 py-1.5 text-sm ${isActive ? 'border-ng bg-ng text-white' : 'border-slate-300 hover:bg-slate-50'}`}>
            {label}
          </NavLink>
        ))}
      </nav>
      {children}
    </Layout>
  )
}
