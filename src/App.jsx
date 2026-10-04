import { Routes, Route, Navigate } from 'react-router-dom'
import ProtectedRoute from './components/ProtectedRoute'
import Login from './pages/Login'
import PublicDashboard from './pages/public/Dashboard'
import AgentHome from './pages/agent/Home'
import ResultForm from './pages/agent/ResultForm'
import OfficerHome from './pages/officer/Home'
import Verify from './pages/officer/Verify'
import AdminHome from './pages/admin/Home'

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<PublicDashboard />} />
      <Route path="/login" element={<Login />} />
      <Route path="/agent" element={<ProtectedRoute roles={['agent']}><AgentHome /></ProtectedRoute>} />
      <Route path="/agent/results/:electionId" element={<ProtectedRoute roles={['agent']}><ResultForm /></ProtectedRoute>} />
      <Route path="/officer" element={<ProtectedRoute roles={['ward_officer', 'lga_officer', 'admin']}><OfficerHome /></ProtectedRoute>} />
      <Route path="/officer/pu/:puId" element={<ProtectedRoute roles={['ward_officer', 'lga_officer', 'admin']}><Verify /></ProtectedRoute>} />
      <Route path="/admin" element={<ProtectedRoute roles={['admin']}><AdminHome /></ProtectedRoute>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
