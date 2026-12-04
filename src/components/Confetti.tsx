import { useEffect, useRef } from 'react'

const COLORS = ['#facc15', '#f97316', '#ec4899', '#22d3ee', '#a3e635', '#f5f5f4']

/**
 * One short burst of confetti over the whole window. Pure canvas, about 2 s, removed when
 * done. Nothing is drawn when the user prefers reduced motion.
 */
export function Confetti({ fire }: { fire: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!fire) return
    if (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const c = ref.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const W = window.innerWidth
    const H = window.innerHeight
    c.width = W * dpr
    c.height = H * dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const parts = Array.from({ length: 140 }, (_, i) => {
      const fromLeft = i % 2 === 0
      const angle = (fromLeft ? -60 : -120) * (Math.PI / 180) + (Math.random() - 0.5) * 0.9
      const speed = 9 + Math.random() * 9
      return {
        x: fromLeft ? W * 0.15 : W * 0.85,
        y: H * 0.75,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        r: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.4,
        w: 6 + Math.random() * 6,
        h: 8 + Math.random() * 8,
        color: COLORS[i % COLORS.length],
      }
    })
    const start = performance.now()
    let raf = 0
    const frame = (now: number) => {
      const el = now - start
      ctx.clearRect(0, 0, W, H)
      const fade = Math.max(0, 1 - Math.max(0, el - 1400) / 700)
      for (const p of parts) {
        p.vy += 0.32
        p.vx *= 0.99
        p.x += p.vx
        p.y += p.vy
        p.r += p.vr
        ctx.save()
        ctx.globalAlpha = fade
        ctx.translate(p.x, p.y)
        ctx.rotate(p.r)
        ctx.fillStyle = p.color
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)))
        ctx.restore()
      }
      if (el < 2100) raf = requestAnimationFrame(frame)
      else ctx.clearRect(0, 0, W, H)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [fire])
  return <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 z-[80] size-full" data-testid="confetti" />
}
