import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import Layout from '../components/Layout'
import LiveTrackCount from '../components/LiveTrackCount'
import Hero from '../components/home/Hero'
import HowItWorks from '../components/home/HowItWorks'
import Faq from '../components/home/Faq'
import CallToAction from '../components/home/CallToAction'

// Deliberately short. This page answers "what is this and is it worth my time" and then gets out of
// the way: what the tracker is, how many results are in, how it works and the questions people ask
// before trusting a number. The long reference material on INEC's rules used to sit on a /elections
// page between the reader and the live figures; it was removed for that reason, and nothing links to
// it any more. The election calendar stood here too, and came off for the same reason: a countdown to
// a date nobody in this project controls is not the page's job, and it pushed the live figures down.
export default function Home() {
  const { hash } = useLocation()
  // React Router does not scroll to #anchors by itself.
  useEffect(() => {
    if (!hash) { window.scrollTo(0, 0); return }
    const t = setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView(), 50)
    return () => clearTimeout(t)
  }, [hash])

  return (
    <Layout bare>
      <Hero />
      <div className="relative z-10 mx-auto -mt-16 max-w-6xl px-4">
        <LiveTrackCount />
      </div>
      <HowItWorks />
      <Faq />
      <CallToAction />
      <div className="h-20" />
    </Layout>
  )
}
