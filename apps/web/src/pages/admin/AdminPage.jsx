import DashboardShell from '../../components/admin/DashboardShell'

export function Msg({ msg }) {
  if (!msg) return null
  return <p role={msg.bad ? 'alert' : 'status'} className={`mt-3 rounded-lg p-3 text-sm ${msg.bad ? 'bg-red-50 text-red-800' : 'bg-ng-soft text-ng-dark'}`}>{msg.text}</p>
}

// Every admin screen renders through here, which is why the console's whole look lives in one place:
// changing this file changes all ten pages at once, and a new page is a dashboard page by default
// rather than by remembering to copy the layout.
//
// `actions` is for the one or two buttons a page wants next to its title (a "New election", a
// "Download CSV") — on the same line as the heading on a desktop, and in the flow on a phone.
export default function AdminPage({ title, subtitle, actions, children }) {
  return (
    <DashboardShell title={title} subtitle={subtitle} actions={actions}>
      {children}
    </DashboardShell>
  )
}
