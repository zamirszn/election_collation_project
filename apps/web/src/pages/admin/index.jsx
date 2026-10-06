import { Routes, Route, Navigate } from 'react-router-dom'
import AdminHome from './Home'
import Elections from './Elections'
import Parties from './Parties'
import PollingUnits from './PollingUnits'
import Users from './Users'
import Audit from './Audit'
import Export from './Export'
import Results from './Results'
import ResultsArea from './ResultsArea'
import WardGrid from './WardGrid'
import ImportWorkbook from './ImportWorkbook'
import Geography from './Geography'

// All admin pages ship as one lazy chunk, so agents, officers and the public never download it.
export default function AdminRoutes() {
  return (
    <Routes>
      <Route index element={<AdminHome />} />
      <Route path="elections" element={<Elections />} />
      <Route path="parties" element={<Parties />} />
      <Route path="polling-units" element={<PollingUnits />} />
      <Route path="geography" element={<Geography />} />
      <Route path="users" element={<Users />} />
      <Route path="audit" element={<Audit />} />
      <Route path="export" element={<Export />} />

      {/* The situation room: election → state → local government → ward → polling unit.
          Every level is a real URL, so the Android back button and a shared link both work.
          React Router ranks by specificity, so `results/:eid` does not shadow the deeper paths. */}
      <Route path="results" element={<Results />} />
      <Route path="results/:eid" element={<ResultsArea level="election" />} />
      <Route path="results/:eid/state/:id" element={<ResultsArea level="state" />} />
      <Route path="results/:eid/lga/:id" element={<ResultsArea level="lga" />} />
      <Route path="results/:eid/ward/:id" element={<WardGrid />} />
      <Route path="import" element={<ImportWorkbook />} />

      <Route path="*" element={<Navigate to="/admin" replace />} />
    </Routes>
  )
}
