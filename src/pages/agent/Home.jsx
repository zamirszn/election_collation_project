import Layout from '../../components/Layout'
import { useAuth } from '../../hooks/useAuth'

export default function AgentHome() {
  const { profile } = useAuth()
  return (
    <Layout title="Agent portal">
      <p>Signed in as <strong>{profile?.full_name}</strong>.</p>
      <p className="mt-2 text-slate-600">This portal is built in an upcoming feature.</p>
    </Layout>
  )
}
