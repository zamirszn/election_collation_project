import { Routes, Route, Navigate } from 'react-router-dom'
import AdminHome from './Home'
import Elections from './Elections'
import Parties from './Parties'
import PollingUnits from './PollingUnits'
import Users from './Users'
import Audit from './Audit'
import Export from './Export'

// All admin pages ship as one lazy chunk, so agents, officers and the public never download it.
export default function AdminRoutes() {
  return (
    <Routes>
      <Route index element={<AdminHome />} />
      <Route path="elections" element={<Elections />} />
      <Route path="parties" element={<Parties />} />
      <Route path="polling-units" element={<PollingUnits />} />
      <Route path="users" element={<Users />} />
      <Route path="audit" element={<Audit />} />
      <Route path="export" element={<Export />} />
      <Route path="*" element={<Navigate to="/admin" replace />} />
    </Routes>
  )
}
