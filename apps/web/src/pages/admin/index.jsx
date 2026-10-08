import { Routes, Route, Navigate } from 'react-router-dom'
import AdminHome from './Home'
import Elections from './Elections'
import Parties from './Parties'
import PollingUnits from './PollingUnits'
import PollingUnit from './PollingUnit'
import Users from './Users'
import Audit from './Audit'
import Export from './Export'
import Results from './Results'
import ElectionResults from './ElectionResults'
import ResultsArea from './ResultsArea'
import PuResult from './PuResult'
import WardGrid from './WardGrid'
import Verify from './Verify'
import VerifyOne from './VerifyUnit'
import Incidents from './Incidents'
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
      {/* The list is for finding a unit; this is the one you land on to correct or remove it. */}
      <Route path="polling-units/:id" element={<PollingUnit />} />
      <Route path="geography" element={<Geography />} />
      <Route path="users" element={<Users />} />
      <Route path="audit" element={<Audit />} />
      <Route path="export" element={<Export />} />

      {/* The situation room. Opening an election lands on its polling units — the table is the point
          of the page, and the states/LGAs/wards above it are reachable from the ward named on each
          row. `results/:eid` therefore renders ElectionResults, not the generic area page the two
          levels below it still use. Every level is a real URL, so the Android back button and a
          shared link both work; React Router ranks by specificity, so the deeper paths are not
          shadowed. */}
      <Route path="results" element={<Results />} />
      <Route path="results/:eid" element={<ElectionResults />} />
      <Route path="results/:eid/state/:id" element={<ResultsArea level="state" />} />
      <Route path="results/:eid/lga/:id" element={<ResultsArea level="lga" />} />
      <Route path="results/:eid/ward/:id" element={<WardGrid />} />
      {/* One polling unit, still inside the console. Rows in the tables above open here, not on the
          public `/pu/:id`, which leaves the console and hides flagged and unverified results. */}
      <Route path="results/:eid/pu/:id" element={<PuResult />} />

      {/* Verification, which used to live only at `/officer` — a public page with the marketing header
          and footer around it, and no way in from this sidebar. An administrator reaches it here
          instead, one ward at a time, and the unit link keeps the `/pu/:id` shape the officer's own
          queue builds so the two screens stay the same screen. */}
      <Route path="verify" element={<Verify />} />
      <Route path="verify/pu/:puId" element={<VerifyOne />} />

      {/* What happened at polling units while the election was on. Console-only: an incident is an
          unreviewed claim in somebody's own words and the public pages say nothing about them, the
          same as they say nothing about flagged results. */}
      <Route path="incidents" element={<Incidents />} />

      <Route path="import" element={<ImportWorkbook />} />

      <Route path="*" element={<Navigate to="/admin" replace />} />
    </Routes>
  )
}
