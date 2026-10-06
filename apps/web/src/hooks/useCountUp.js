import { useEffect, useRef, useState } from 'react'

// Eases a number up (or down) to its new value. Skips the animation when the visitor prefers reduced motion.
export function useCountUp(target, ms = 900) {
  const [val, setVal] = useState(0)
  const from = useRef(0)
  useEffect(() => {
    const to = Number(target) || 0
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduce || from.current === to) { from.current = to; setVal(to); return undefined }
    const a = from.current
    const start = performance.now()
    let raf
    const tick = (t) => {
      const p = Math.min(1, (t - start) / ms)
      const eased = 1 - Math.pow(1 - p, 3)
      setVal(Math.round(a + (to - a) * eased))
      if (p < 1) raf = requestAnimationFrame(tick)
      else from.current = to
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, ms])
  return val
}
