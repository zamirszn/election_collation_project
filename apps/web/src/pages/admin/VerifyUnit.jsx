import AdminPage from './AdminPage'
import VerifyUnit from '../../components/verify/VerifyUnit'

// One polling unit to verify, inside the console.
//
// The same screen an officer works from at `/officer/pu/:id`, in the console's shell and reached from
// `/admin/verify`, so an administrator checks a submission without leaving the console for the public
// one. The heading comes down a level (`headingLevel="h2"`): the shell already renders this page's
// <h1>, and the unit's own name belongs underneath it rather than competing with it.
export default function VerifyOne() {
  return (
    <AdminPage title="Verify result" subtitle="Compare every figure with the photo of the sheet, then close it.">
      <VerifyUnit base="/admin/verify" headingLevel="h2" />
    </AdminPage>
  )
}
