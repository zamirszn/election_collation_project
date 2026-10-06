import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import Layout from '../components/Layout'
import LiveTrackCount from '../components/LiveTrackCount'
import Hero from '../components/home/Hero'
import NextElection from '../components/home/NextElection'
import ElectionsSection from '../components/home/ElectionsSection'
import HowItWorks from '../components/home/HowItWorks'
import Faq from '../components/home/Faq'
import CallToAction from '../components/home/CallToAction'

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
      <NextElection />
      <ElectionsSection />
      <HowItWorks />
      <Faq />
      <CallToAction />
      <div className="h-20" />
    </Layout>
  )
}
