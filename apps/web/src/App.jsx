import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import ProtectedRoute from './components/ProtectedRoute'
import Login from './pages/Login'
import Home from './pages/Home'
const Elections = lazy(() => import('./pages/Elections'))
const Area = lazy(() => import('./pages/public/Area'))
const PuDetail = lazy(() => import('./pages/public/PuDetail'))
const AgentHome = lazy(() => import('./pages/agent/Home'))
const ResultForm = lazy(() => import('./pages/agent/ResultForm'))
const OfficerHome = lazy(() => import('./pages/officer/Home'))
const Verify = lazy(() => import('./pages/officer/Verify'))
const AdminRoutes = lazy(() => import('./pages/admin'))

export default function App() {
  return (
    <Suspense fallback={<p className="p-6 text-slate-500">Loading…</p>}>
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/elections" element={<Elections />} />
      <Route path="/results" element={<Area level="national" />} />
      <Route path="/state/:id" element={<Area level="state" />} />
      <Route path="/lga/:id" element={<Area level="lga" />} />
      <Route path="/ward/:id" element={<Area level="ward" />} />
      <Route path="/pu/:id" element={<PuDetail />} />
      <Route path="/login" element={<Login />} />
      <Route path="/agent" element={<ProtectedRoute roles={['agent']}><AgentHome /></ProtectedRoute>} />
      <Route path="/agent/results/:electionId" element={<ProtectedRoute roles={['agent']}><ResultForm /></ProtectedRoute>} />
      <Route path="/officer" element={<ProtectedRoute roles={['ward_officer', 'lga_officer', 'admin']}><OfficerHome /></ProtectedRoute>} />
      <Route path="/officer/pu/:puId" element={<ProtectedRoute roles={['ward_officer', 'lga_officer', 'admin']}><Verify /></ProtectedRoute>} />
      <Route path="/admin/*" element={<ProtectedRoute roles={['admin']}><AdminRoutes /></ProtectedRoute>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  )
}
