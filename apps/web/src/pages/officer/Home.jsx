import Layout from '../../components/Layout'
import VerificationQueue from '../../components/verify/VerificationQueue'

// The officer's queue of polling units to verify, in the public shell.
//
// Everything is in the shared component: this file exists so the URL `/officer` and the shell an
// officer sees do not change when the console gained a page of its own on the same screen.
export default function OfficerHome() {
  return (
    <Layout title="Verification">
      <VerificationQueue />
    </Layout>
  )
}
