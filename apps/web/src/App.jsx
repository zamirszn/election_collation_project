import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import ProtectedRoute from './components/ProtectedRoute'
import Login from './pages/Login'
import Home from './pages/Home'
const Area = lazy(() => import('./pages/public/Area'))
const PublicResults = lazy(() => import('./pages/public/Results'))
const PublicElectionResults = lazy(() => import('./pages/public/ElectionResults'))
const PuDetail = lazy(() => import('./pages/public/PuDetail'))
const AgentHome = lazy(() => import('./pages/agent/Home'))
const ResultForm = lazy(() => import('./pages/agent/ResultForm'))
const AgentIncident = lazy(() => import('./pages/agent/Incident'))
const OfficerHome = lazy(() => import('./pages/officer/Home'))
const Verify = lazy(() => import('./pages/officer/Verify'))
const AdminRoutes = lazy(() => import('./pages/admin'))

export default function App() {
  return (
    <Suspense fallback={<p className="p-6 text-slate-500">Loading…</p>}>
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/results" element={<PublicResults />} />
      <Route path="/results/:eid" element={<PublicElectionResults />} />
      <Route path="/live/results" element={<Navigate to="/results" replace />} />
      <Route path="/state/:id" element={<Area level="state" />} />
      <Route path="/lga/:id" element={<Area level="lga" />} />
      <Route path="/ward/:id" element={<Area level="ward" />} />
      <Route path="/pu/:id" element={<PuDetail />} />
      <Route path="/login" element={<Login />} />
      <Route path="/agent" element={<ProtectedRoute roles={['agent']}><AgentHome /></ProtectedRoute>} />
      <Route path="/agent/results/:electionId" element={<ProtectedRoute roles={['agent']}><ResultForm /></ProtectedRoute>} />
      {/* Reporting what happened at a polling unit, alongside reporting its figures. The two are
          separate pages rather than one because they are separate acts: a figure is entered once and
          can be corrected, and an incident is an event with a time and a photograph that may happen
          before any figure exists. */}
      <Route path="/agent/incident/:electionId" element={<ProtectedRoute roles={['agent']}><AgentIncident /></ProtectedRoute>} />
      <Route path="/officer" element={<ProtectedRoute roles={['ward_officer', 'lga_officer', 'admin']}><OfficerHome /></ProtectedRoute>} />
      <Route path="/officer/pu/:puId" element={<ProtectedRoute roles={['ward_officer', 'lga_officer', 'admin']}><Verify /></ProtectedRoute>} />
      <Route path="/admin/*" element={<ProtectedRoute roles={['admin']}><AdminRoutes /></ProtectedRoute>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  )
}
