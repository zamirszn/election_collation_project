import Layout from '../../components/Layout'
import VerifyUnit from '../../components/verify/VerifyUnit'

// One polling unit to verify, in the public shell. The screen itself is shared with the console's
// `/admin/verify/pu/:id`; only the shell and the back-link differ.
export default function Verify() {
  return (
    <Layout>
      <VerifyUnit />
    </Layout>
  )
}
