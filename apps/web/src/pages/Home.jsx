import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import Layout from '../components/Layout'
import LiveTrackCount from '../components/LiveTrackCount'
import Hero from '../components/home/Hero'
import NextElection from '../components/home/NextElection'
import HowItWorks from '../components/home/HowItWorks'
import Faq from '../components/home/Faq'
import CallToAction from '../components/home/CallToAction'

// Deliberately short. This page answers "what is this and is it worth my time" and then gets out of
// the way; the reference material about INEC's rules now lives on /elections, where someone who
// wants it will look, rather than between the reader and the live numbers.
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
      <HowItWorks />
      <Faq />
      <CallToAction />
      <div className="h-20" />
    </Layout>
  )
}
