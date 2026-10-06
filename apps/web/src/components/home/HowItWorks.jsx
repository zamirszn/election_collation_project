import { Link } from 'react-router-dom'
import { Card } from '../ui/card'
import { Button } from '../ui/button'
const STEPS=[
 {n:1,title:'Record the signed EC8A',body:'An agent enters the polling unit figures and photographs the signed result sheet. The form can be saved while working with a weak connection.',img:'/assets/ec8a-sheet.svg'},
 {n:2,title:'Check the arithmetic',body:'The tracker checks the relationships between votes, valid votes and rejected votes, while unusual figures are surfaced for review rather than silently discarded.'},
 {n:3,title:'Verify against the photo',body:'A ward or LGA officer compares the submitted figures with the signed sheet, then verifies, requests a correction or flags the entry.'},
 {n:4,title:'Roll results up',body:'Reported and verified figures aggregate through ward, LGA, state and national levels. Anyone can drill down to the underlying polling unit.',img:'/assets/ballot-box.svg'}
]
export default function HowItWorks(){return <section id="how-it-works" className="mx-auto max-w-7xl px-4 pt-24 sm:px-6">
 <p className="eyebrow">How it works</p><h2 className="mt-2 text-3xl font-bold sm:text-4xl">Every figure keeps its signed sheet</h2><p className="mt-4 max-w-3xl text-lg leading-8 text-slate-600">A simple chain from a polling unit result sheet to a public, auditable total.</p>
 <div className="mt-10 grid gap-4 md:grid-cols-2">{STEPS.map(s=><Card key={s.n} className="overflow-hidden p-0"><div className="flex h-full flex-col p-6 sm:p-7"><div className="flex items-start gap-4"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ng font-display font-bold text-white">{s.n}</span><div><h3 className="text-xl font-bold">{s.title}</h3><p className="mt-2 leading-7 text-slate-600">{s.body}</p></div></div>{s.img&&<img src={s.img} alt="" loading="lazy" className="mt-6 h-40 w-full object-contain rounded-2xl bg-slate-50 p-4"/>}</div></Card>)}</div>
 <div className="mt-8"><Button asChild variant="outline"><Link to="/results">Open live results →</Link></Button></div>
 </section>}
