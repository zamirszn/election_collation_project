import AdminPage from './AdminPage'
import VerificationQueue from '../../components/verify/VerificationQueue'

// Verifying a result, from inside the console.
//
// The same queue an officer works from, in the console's shell: before this, an administrator had to
// leave the console for `/officer`, which paints the public marketing header and footer around a
// working screen. `requireWard` is what makes it usable at this scale — an administrator covers every
// polling unit in the country, so the page reads one ward at a time rather than trying to list 11,408
// rows under a heading that says "1,000 of them".
export default function Verify() {
  return (
    <AdminPage
      title="Verify results"
      subtitle="What agents have submitted, and what still has to be checked against a result sheet."
    >
      <VerificationQueue base="/admin/verify" requireWard />
    </AdminPage>
  )
}
