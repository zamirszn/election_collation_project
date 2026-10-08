import { Link } from 'react-router-dom'
import { NEXT_ELECTIONS, daysUntil } from '../../lib/electionFacts'
import { Card } from '../ui/card'
import { Badge } from '../ui/badge'
function When({days}){if(days>1)return <><span className="font-display text-3xl font-bold text-ng-dark">{days.toLocaleString()}</span><span className="ml-2 text-sm font-medium text-slate-500">days to go</span></>;if(days===1)return <span className="font-display text-2xl font-bold text-ng-dark">Tomorrow</span>;if(days===0)return <span className="font-display text-2xl font-bold text-ng-dark">Today</span>;return <span className="font-display text-xl font-bold text-slate-600">Held {Math.abs(days).toLocaleString()} days ago</span>}
export default function NextElection(){return <section aria-labelledby="next-heading" className="mx-auto max-w-7xl px-4 pt-16 sm:px-6">
 <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><p className="eyebrow">Election calendar</p><h2 id="next-heading" className="mt-2 text-2xl font-bold sm:text-3xl">The next general election</h2></div><Link to="/elections" className="text-sm font-semibold text-ng-dark hover:underline">View election guide →</Link></div>
 <div className="mt-6 grid gap-4 md:grid-cols-2">{NEXT_ELECTIONS.map(e=><Card key={e.key} className="p-0 transition hover:-translate-y-0.5 hover:shadow-md"><div className="p-6"><div className="flex items-start justify-between gap-4"><div><h3 className="text-lg font-bold">{e.label}</h3><p className="mt-1 text-sm text-slate-600">{e.long}</p></div><Badge variant="secondary">2027</Badge></div><p className="mt-6"><When days={daysUntil(e.date)}/></p></div></Card>)}</div>
 <p className="mt-4 max-w-3xl text-sm text-slate-500">Dates can change. Confirm the official calendar on <a className="font-medium text-ng-dark underline" href="https://www.inecnigeria.org" target="_blank" rel="noreferrer">inecnigeria.org</a>.</p>
 </section>}
