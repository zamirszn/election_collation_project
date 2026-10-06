import { Link } from 'react-router-dom'
import { Button } from '../ui/button'

export default function Hero() {
 return <section className="relative overflow-hidden border-b border-slate-200 bg-white">
  <div className="absolute inset-x-0 top-0 h-72 bg-gradient-to-b from-ng-soft/80 to-transparent"/>
  <div className="relative mx-auto grid max-w-7xl items-center gap-10 px-4 pb-20 pt-16 sm:px-6 md:grid-cols-[1.05fr_.95fr] md:pb-28 md:pt-20">
   <div>
    <div className="inline-flex items-center gap-2 rounded-full border border-ng/15 bg-ng-soft px-3 py-1 text-xs font-semibold text-ng-deep"><span className="h-1.5 w-1.5 rounded-full bg-ng"/>Independent election result tracking</div>
    <h1 className="mt-5 max-w-3xl text-4xl font-extrabold leading-[1.08] sm:text-5xl lg:text-6xl">Follow election results from the <span className="text-ng">polling unit up.</span></h1>
    <p className="mt-6 max-w-2xl text-lg leading-8 text-slate-600">Track submitted figures, verify them against signed EC8A sheets, and drill from national totals down to a single polling unit.</p>
    <div className="mt-8 flex flex-wrap gap-3">
      <Button asChild size="lg"><Link to="/results">View live results <span>→</span></Link></Button>
      <Button asChild size="lg" variant="outline"><Link to="/login">Agent or officer login</Link></Button>
    </div>
    <div className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-500"><span>✓ Photo-backed results</span><span>✓ Verification workflow</span><span>✓ Public drill-down</span></div>
   </div>
   <div className="relative mx-auto w-full max-w-lg">
    <div className="absolute -inset-5 rounded-[2rem] bg-ng-soft/60 blur-2xl"/>
    <div className="relative overflow-hidden rounded-3xl border border-slate-200 bg-white p-3 shadow-2xl shadow-slate-200/70">
      <img src="/assets/hero.svg" alt="Election result tracking dashboard illustration" className="w-full rounded-2xl bg-slate-50"/>
      <div className="grid grid-cols-3 gap-2 p-2">
       {['Reported','Verified','Polling units'].map((x,i)=><div key={x} className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-slate-500">{x}</div><div className="mt-1 font-display text-lg font-bold text-slate-900">{i===0?'12.4k':i===1?'10.8k':'18.6k'}</div></div>)}
      </div>
    </div>
   </div>
  </div>
 </section>
}
