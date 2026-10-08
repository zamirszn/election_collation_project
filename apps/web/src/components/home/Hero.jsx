import { Link } from 'react-router-dom'
import { Button } from '../ui/button'

// No illustration beside the words. The panel that used to sit here showed a product screenshot with
// three invented counts under it ("12.4k reported"), which is exactly the kind of figure this site
// exists to replace with a real one — and on a tracker whose whole claim is that its numbers are
// backed by sheets, a decorative number is the wrong first thing to show. The copy carries the page.
export default function Hero() {
 return <section className="relative overflow-hidden border-b border-slate-200 bg-white">
  <div className="absolute inset-x-0 top-0 h-72 bg-gradient-to-b from-ng-soft/80 to-transparent"/>
  <div className="relative mx-auto max-w-7xl px-4 pb-20 pt-16 sm:px-6 md:pb-28 md:pt-20">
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
  </div>
 </section>
}
