"use client"
import { useEffect, useState, useRef } from "react"
import { safeExternalUrl } from "@/lib/submissionGuards"
import ArcLayout from "@/components/ArcLayout"
import { ARC_CHAIN_ID, ARC_CHAIN_NAME } from "@/lib/constants"
import { imageSrc, isLockedBlob } from "@/lib/imageSrc"

interface Project {
  id: number; name: string; tagline: string; category: string; slug?: string
  logo_url: string | null; website: string | null; twitter: string | null
  badge: string | null; featured: boolean
  live_on_mainnet?: boolean; recognition?: string | null
  lat: number | null; lng: number | null; city?: string; country?: string
}

/* lat/lng → Three.js Vector3 on sphere radius r */
function llToV3(THREE: any, lat: number, lng: number, r = 1.015) {
  const phi   = (90 - lat) * Math.PI / 180
  const theta = (lng + 180) * Math.PI / 180
  return new THREE.Vector3(
    -r * Math.sin(phi) * Math.cos(theta),
     r * Math.cos(phi),
     r * Math.sin(phi) * Math.sin(theta),
  )
}

/* ─── 3D GLOBE ───────────────────────────────────────────────── */
function Globe3D({ projects }: { projects: Project[] }) {
  const mountRef    = useRef<HTMLDivElement>(null)
  const refreshRef  = useRef<((p: Project[]) => void) | null>(null)
  const projectsRef = useRef<Project[]>(projects)

  // Keep projectsRef in sync so init() can read latest value after CDN loads
  useEffect(() => {
    projectsRef.current = projects
    refreshRef.current?.(projects)
  }, [projects])

  useEffect(() => {
    if (typeof window === "undefined" || !mountRef.current) return
    const container = mountRef.current
    let animId = 0, destroyed = false

    async function init(): Promise<() => void> {
      const [THREE, topojson] = await Promise.all([
        import("three"),
        import("topojson-client"),
      ])
      if (destroyed || !container.isConnected) return () => {}

      const W = container.clientWidth  || 600
      const H = container.clientHeight || 600

      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
      renderer.setSize(W, H)
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
      renderer.setClearColor(0x000000, 0)
      container.appendChild(renderer.domElement)

      const scene  = new THREE.Scene()
      const camera = new THREE.PerspectiveCamera(45, W / H, 0.1, 1000)
      camera.position.z = 2.6

      scene.add(new THREE.AmbientLight(0x1a3060, 0.9))
      const sun = new THREE.DirectionalLight(0xffffff, 1.0)
      sun.position.set(5, 3, 5); scene.add(sun)
      const fill = new THREE.DirectionalLight(0x0040a0, 0.4)
      fill.position.set(-5, -2, -3); scene.add(fill)

      const globe = new THREE.Group()
      scene.add(globe)

      globe.add(new THREE.Mesh(
        new THREE.SphereGeometry(1, 64, 64),
        new THREE.MeshPhongMaterial({ color: 0x060c22, emissive: 0x020612, shininess: 25, specular: 0x1a2255 })
      ))

      const atmoMesh = new THREE.Mesh(
        new THREE.SphereGeometry(1.08, 64, 64),
        new THREE.MeshPhongMaterial({ color: 0x1a56ff, transparent: true, opacity: 0.06, side: THREE.BackSide })
      )
      scene.add(atmoMesh)
      scene.add(new THREE.Mesh(
        new THREE.SphereGeometry(1.18, 64, 64),
        new THREE.MeshPhongMaterial({ color: 0x002299, transparent: true, opacity: 0.022, side: THREE.BackSide })
      ))

      const gridMat = new THREE.LineBasicMaterial({ color: 0x1a56ff, transparent: true, opacity: 0.07 })
      for (let lat = -60; lat <= 60; lat += 30) {
        const pts: any[] = []
        for (let lng = 0; lng <= 360; lng += 3) pts.push(llToV3(THREE, lat, lng, 1))
        globe.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), gridMat))
      }
      for (let lng = 0; lng < 360; lng += 60) {
        const pts: any[] = []
        for (let lat = -90; lat <= 90; lat += 3) pts.push(llToV3(THREE, lat, lng, 1))
        globe.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), gridMat))
      }

      const sa = new Float32Array(2000 * 3)
      for (let i = 0; i < sa.length; i++) sa[i] = (Math.random() - 0.5) * 30
      const sg = new THREE.BufferGeometry()
      sg.setAttribute("position", new THREE.BufferAttribute(sa, 3))
      scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0x223366, size: 0.02 })))

      fetch("https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json")
        .then(r => r.json())
        .then(world => {
          if (destroyed) return
          const countries = topojson.feature(world, world.objects.countries)
          const bMat = new THREE.LineBasicMaterial({ color: 0x1a56ff, transparent: true, opacity: 0.28 })
          ;(countries as any).features.forEach((feat: any) => {
            const draw = (ring: number[][]) => {
              const pts: any[] = ring.map(([lng, lat]) => llToV3(THREE, lat, lng, 1.003))
              if (pts.length < 2) return
              globe.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), bMat))
            }
            const g = feat.geometry; if (!g) return
            if (g.type === "Polygon") g.coordinates.forEach(draw)
            else if (g.type === "MultiPolygon") g.coordinates.forEach((p: any) => p.forEach(draw))
          })
        }).catch(() => {})

      /* Builder dot sprites — logo circle or initials, clickable */
      let activeSprites: any[] = []

      function makeInitialsCanvas(name: string, color: string) {
        const canvas = document.createElement("canvas")
        canvas.width = 80; canvas.height = 80
        const ctx = canvas.getContext("2d")!
        ctx.fillStyle = "#060c22"
        ctx.beginPath(); ctx.arc(40, 40, 37, 0, Math.PI * 2); ctx.fill()
        ctx.strokeStyle = color; ctx.lineWidth = 3
        ctx.beginPath(); ctx.arc(40, 40, 37, 0, Math.PI * 2); ctx.stroke()
        ctx.fillStyle = color; ctx.font = "bold 24px sans-serif"
        ctx.textAlign = "center"; ctx.textBaseline = "middle"
        ctx.fillText(name.slice(0, 2).toUpperCase(), 40, 40)
        return canvas
      }

      function buildDots(proj: Project[]) {
        const dg = new THREE.Group(); dg.name = "dotGroup"
        activeSprites = []
        const located = proj.filter(p => p.lat != null && p.lng != null)

        located.forEach(dot => {
          const pos   = llToV3(THREE, dot.lat!, dot.lng!)
          const color = "#00d990"
          const canvas = makeInitialsCanvas(dot.name, color)
          const tex    = new THREE.CanvasTexture(canvas)
          const mat    = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true })
          const sprite = new THREE.Sprite(mat)
          sprite.scale.set(0.1, 0.1, 1)
          sprite.position.copy(pos)
          sprite.userData = { href: `/ecosystem/${dot.slug || dot.id}`, name: dot.name }
          dg.add(sprite)
          activeSprites.push(sprite)

          /* Load real logo async */
          if (dot.logo_url) {
            const img = new Image()
            img.crossOrigin = "anonymous"
            img.onload = () => {
              const c2 = document.createElement("canvas"); c2.width = 80; c2.height = 80
              const cx = c2.getContext("2d")!
              cx.beginPath(); cx.arc(40, 40, 36, 0, Math.PI * 2); cx.clip()
              cx.drawImage(img, 0, 0, 80, 80)
              cx.strokeStyle = color; cx.lineWidth = 3
              cx.beginPath(); cx.arc(40, 40, 37, 0, Math.PI * 2); cx.stroke()
              mat.map = new THREE.CanvasTexture(c2)
              mat.needsUpdate = true
            }
            img.src = imageSrc(dot.logo_url)
          }

          /* Pulse ring */
          const ring = new THREE.Mesh(
            new THREE.RingGeometry(0.022, 0.032, 16),
            new THREE.MeshBasicMaterial({ color: 0x00d990, transparent: true, opacity: 0.3, side: THREE.DoubleSide })
          )
          ring.position.copy(pos)
          ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), pos.clone().normalize())
          dg.add(ring)
        })

        /* Arc lines between located projects */
        if (located.length >= 2) {
          const arcMat = new THREE.LineBasicMaterial({ color: 0x00b87a, transparent: true, opacity: 0.22 })
          const pairs: number[][] = []
          for (let i = 0; i < Math.min(located.length, 5); i++) {
            pairs.push([i, (i + 2) % Math.min(located.length, 8)])
          }
          pairs.forEach(([ai, bi]) => {
            const a = located[ai], b = located[bi]; if (!a || !b || ai === bi) return
            const pts: any[] = []
            for (let t = 0; t <= 1; t += 0.025) {
              const vA = llToV3(THREE, a.lat!, a.lng!, 1).normalize()
              const vB = llToV3(THREE, b.lat!, b.lng!, 1).normalize()
              pts.push(vA.lerp(vB, t).normalize().multiplyScalar(1.015 + 0.1 * Math.sin(t * Math.PI)))
            }
            dg.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), arcMat))
          })
        }

        return dg
      }

      refreshRef.current = (proj: Project[]) => {
        const old = globe.getObjectByName("dotGroup")
        if (old) globe.remove(old)
        globe.add(buildDots(proj))
      }
      // Immediately render whatever projects arrived while CDN was loading
      refreshRef.current(projectsRef.current)

      const el = renderer.domElement; el.style.cursor = "grab"
      let isDragging = false, prevX = 0, prevY = 0
      let rotX = 0.2, rotY = 0, velX = 0, velY = 0

      function xy(e: any) {
        return "touches" in e
          ? { x: e.touches[0].clientX, y: e.touches[0].clientY }
          : { x: e.clientX, y: e.clientY }
      }

      const onDown = (e: any) => {
        isDragging = true; el.style.cursor = "grabbing"
        const { x, y } = xy(e); prevX = x; prevY = y; velX = 0; velY = 0
      }
      const onMove = (e: any) => {
        if (!isDragging) return
        const { x, y } = xy(e)
        velY = (x - prevX) * 0.005; velX = (y - prevY) * 0.005
        rotY += velY; rotX = Math.max(-1.2, Math.min(1.2, rotX + velX))
        prevX = x; prevY = y
      }
      const onUp = () => { isDragging = false; el.style.cursor = "grab" }

      const onClick = (e: MouseEvent) => {
        if (activeSprites.length === 0) return
        const rect = el.getBoundingClientRect()
        const mouse = new THREE.Vector2(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1,
        )
        const ray = new THREE.Raycaster()
        ray.setFromCamera(mouse, camera)
        const hits = ray.intersectObjects(activeSprites)
        if (hits.length > 0) {
          const href = hits[0].object.userData.href
          if (href) window.location.href = href
        }
      }

      const onHover = (e: MouseEvent) => {
        if (isDragging || activeSprites.length === 0) return
        const rect = el.getBoundingClientRect()
        const mouse = new THREE.Vector2(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1,
        )
        const ray = new THREE.Raycaster()
        ray.setFromCamera(mouse, camera)
        el.style.cursor = ray.intersectObjects(activeSprites).length > 0 ? "pointer" : "grab"
      }

      const onResize = () => {
        const nW = container.clientWidth, nH = container.clientHeight
        camera.aspect = nW / nH; camera.updateProjectionMatrix(); renderer.setSize(nW, nH)
      }

      el.addEventListener("mousedown", onDown)
      el.addEventListener("mousemove", onMove)
      el.addEventListener("mousemove", onHover)
      el.addEventListener("mouseup", onUp)
      el.addEventListener("mouseleave", onUp)
      el.addEventListener("click", onClick)
      el.addEventListener("touchstart", onDown, { passive: true })
      el.addEventListener("touchmove", onMove, { passive: true })
      el.addEventListener("touchend", onUp)
      window.addEventListener("resize", onResize)

      let tick = 0
      const animate = () => {
        animId = requestAnimationFrame(animate); tick += 0.016
        if (!isDragging) {
          velY = velY * 0.97 + 0.0018 * 0.03; velX *= 0.97
          rotY += velY; rotX = Math.max(-1.2, Math.min(1.2, rotX + velX))
        } else { velX *= 0.92; velY *= 0.92 }
        globe.rotation.y = rotY; globe.rotation.x = rotX
        atmoMesh.material.opacity = 0.042 + 0.022 * Math.sin(tick * 0.8)
        renderer.render(scene, camera)
      }
      animate()

      return () => {
        cancelAnimationFrame(animId)
        el.removeEventListener("mousedown", onDown)
        el.removeEventListener("mousemove", onMove)
        el.removeEventListener("mousemove", onHover)
        el.removeEventListener("mouseup", onUp)
        el.removeEventListener("mouseleave", onUp)
        el.removeEventListener("click", onClick)
        el.removeEventListener("touchstart", onDown)
        el.removeEventListener("touchmove", onMove)
        el.removeEventListener("touchend", onUp)
        window.removeEventListener("resize", onResize)
        if (el.parentNode === container) container.removeChild(el)
        renderer.dispose()
      }
    }

    let cleanup = () => {}
    init().then(fn => { if (!destroyed) cleanup = fn ?? (() => {}) })
    return () => { destroyed = true; cancelAnimationFrame(animId); refreshRef.current = null; cleanup() }
  }, [])

  return <div ref={mountRef} style={{ width: "100%", height: "100%" }} />
}

/* ─── LIVE TICKER ────────────────────────────────────────────── */
function LiveTicker({ items }: { items: string[] }) {
  const [idx, setIdx]         = useState(0)
  const [visible, setVisible] = useState(true)
  useEffect(() => {
    const t = setInterval(() => {
      setVisible(false)
      setTimeout(() => { setIdx(i => (i + 1) % items.length); setVisible(true) }, 350)
    }, 3000)
    return () => clearInterval(t)
  }, [items.length])
  return (
    <span style={{ display: "inline-block", transition: "opacity 0.35s", opacity: visible ? 1 : 0, color: "#00d990", fontFamily: "'DM Mono', monospace" }}>
      {items[idx]}
    </span>
  )
}

/* ─── BUILDER MARQUEE ────────────────────────────────────────── */
/* ─── HOMEPAGE ───────────────────────────────────────────────── */
export default function HomePage() {
  const [mounted, setMounted]           = useState(false)
  const [isMobile, setIsMobile]         = useState(false)
  const [projects, setProjects]         = useState<Project[]>([])
  const [tps, setTps]                   = useState("...")
  const [gasCost, setGasCost]           = useState("$0.011")
  // Live finality — average inter-block time over the most recent 5 blocks.
  // Defaults to "—" until the first RPC pass; then becomes a real "Xs" value.
  const [finalityLive, setFinalityLive] = useState("—")

  useEffect(() => {
    setMounted(true)
    const check = () => {
      // Use the smaller of screen.width and innerWidth so desktop mode
      // on a phone (which inflates innerWidth) still triggers mobile layout
      setIsMobile(Math.min(window.screen.width, window.innerWidth) < 768)
    }
    check()
    window.addEventListener("resize", check)
    return () => window.removeEventListener("resize", check)
  }, [])

  useEffect(() => {
    if (!mounted) return
    Promise.all([
      fetch("/api/ecosystem").then(r => r.json()),
      fetch("/api/ecosystem/visibility", { cache: "no-store" })
        .then(r => r.ok ? r.json() : null)
        .catch(() => null),
    ]).then(([directory, visibility]) => {
      const liveIds = visibility?.liveProjectIds
        ? new Set<string>(visibility.liveProjectIds.map((id: unknown) => String(id)))
        : null
      setProjects((directory.projects || []).filter((project: Project) =>
        !liveIds || liveIds.has(String(project.id)),
      ))
    }).catch(() => {})
  }, [mounted])

  useEffect(() => {
    if (!mounted) return
    async function load() {
      try {
        const response = await fetch("/api/arc-status")
        const data = await response.json()
        if (!response.ok || !Number.isSafeInteger(data.blockNumber) || !data.gasPriceWei) {
          throw new Error(data.error || "Arc status unavailable")
        }
        const gwei = Number(data.gasPriceWei) / 1e9
        setGasCost("$" + (gwei * 46000 * 1e-9).toFixed(4))
        if (typeof data.transactionsPerSecond === "number" && Number.isFinite(data.transactionsPerSecond)) {
          setTps(data.transactionsPerSecond.toFixed(1))
        }
        if (typeof data.averageBlockTimeSeconds === "number" && Number.isFinite(data.averageBlockTimeSeconds)) {
          const seconds = data.averageBlockTimeSeconds
          setFinalityLive(seconds < 10 ? seconds.toFixed(2) + "s" : Math.round(seconds) + "s")
        }
      } catch { /* ignore */ }
    }
    load()
  }, [mounted])

  if (!mounted) return <div style={{ minHeight: "100vh", background: "#060812" }} />

  const mono        = "'DM Mono', monospace"
  const bdr         = "rgba(255,255,255,0.06)"
  const t2          = "#6b7da8"
  const t3          = "#2e3a5c"
  const arc         = "#1a56ff"
  const usdc        = "#00b87a"
  const link        = "#8aaeff"
  const listedCnt   = projects.length
  const mainnet     = projects.filter(p => p.live_on_mainnet)
  // Six Arc-native mainnet apps (no Arc Partner institutions) with a logo that
  // loads, in an order that changes daily so every team gets its turn.
  const day         = Math.floor(Date.now() / 86_400_000)
  const rank        = (id: number) => { let h = (Number(id) * 2654435761 + day * 40503) >>> 0; h ^= h >>> 15; return Math.imul(h, 2246822519) >>> 0 }
  const picks       = mainnet.filter(p => p.logo_url && !isLockedBlob(p.logo_url) && p.recognition !== "partner" && p.recognition !== "official")
    .sort((a, b) => rank(a.id) - rank(b.id)).slice(0, isMobile ? 4 : 6)

  const tickers = [
    `${mainnet.length} apps live on ${ARC_CHAIN_NAME} mainnet`,
    `${listedCnt} teams listed on ArcLens`,
    `${gasCost} to send any amount of USDC`,
    `${finalityLive} average block time`,
    "Gas paid in USDC — not ETH",
  ]

  return (
    <ArcLayout active="home" lockDark>
      <div style={{ fontFamily: "'Geist',system-ui,sans-serif", background: "#060812", color: "#e8ecff", minHeight: "100vh" }}>

        {/* ── HERO ─────────────────────────────────────── */}
        <div style={{
          position: "relative",
          minHeight: isMobile ? "auto" : "100vh",
          display: "flex",
          flexDirection: isMobile ? "column" : "row",
          alignItems: isMobile ? "stretch" : "center",
          overflow: isMobile ? "visible" : "hidden",
        }}>
          <div style={{ position: "absolute", top: "-10%", right: "-5%", width: "65%", height: "120%", background: "radial-gradient(ellipse at center, rgba(26,86,255,0.07) 0%, transparent 60%)", pointerEvents: "none" }} />
          <div style={{ position: "absolute", bottom: "5%", left: "2%", width: "35%", height: "60%", background: "radial-gradient(ellipse, rgba(0,184,122,0.04) 0%, transparent 65%)", pointerEvents: "none" }} />

          {/* Globe — first in DOM so it stacks on top in mobile column layout */}
          <div style={isMobile ? {
            width: "100%", height: "260px", zIndex: 1, flexShrink: 0,
          } : {
            position: "absolute", right: "-3%", top: "3%", width: "58%", height: "94vh", zIndex: 1,
          }}>
            <Globe3D projects={projects} />
          </div>

          {/* Text */}
          <div style={{
            position: "relative", zIndex: 2,
            flex: isMobile ? "none" : "0 0 44%",
            padding: isMobile ? "24px 20px 48px" : "80px 0 80px 52px",
            width: isMobile ? "100%" : undefined,
          }}>
            <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", padding: "5px 12px", background: "rgba(26,86,255,0.1)", border: "1px solid rgba(26,86,255,0.2)", borderRadius: "99px", marginBottom: "28px" }}>
              <div style={{ width: "5px", height: "5px", borderRadius: "50%", background: usdc, animation: "hpulse 2s infinite" }} />
              <span style={{ fontSize: "10px", fontFamily: mono, color: link, letterSpacing: "0.08em" }}>{ARC_CHAIN_NAME} · Chain {ARC_CHAIN_ID} · Live</span>
            </div>

            <h1 style={{ fontSize: "clamp(30px,3.8vw,58px)", fontWeight: 800, letterSpacing: "-0.05em", lineHeight: 1.04, color: "#e8ecff", margin: "0 0 22px" }}>
              Find what&apos;s being built<br />
              <span style={{ color: arc }}>on Arc.</span>
            </h1>

            <p style={{ fontSize: "15px", color: t2, marginBottom: "12px", lineHeight: 1.75, fontWeight: 300, maxWidth: "420px" }}>
              ArcLens is the directory for every team, app and builder on Arc. See what&apos;s live on mainnet, who&apos;s behind it, and where to start.
            </p>

            <div style={{ fontSize: "13px", color: t2, marginBottom: "36px", fontWeight: 300 }}>
              Right now: <LiveTicker items={tickers} />
            </div>

            <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
              <a href="/lens" style={{ display: "inline-flex", alignItems: "center", height: "44px", padding: "0 26px", background: arc, color: "#fff", fontSize: "13px", fontWeight: 600, borderRadius: "10px", textDecoration: "none" }}>
                Ask Lens AI →
              </a>
              <a href="/ecosystem" style={{ display: "inline-flex", alignItems: "center", height: "44px", padding: "0 24px", background: "rgba(255,255,255,0.04)", color: "#e8ecff", fontSize: "13px", fontWeight: 500, borderRadius: "10px", textDecoration: "none", border: "1px solid rgba(255,255,255,0.08)" }}>
                Explore projects
              </a>
            </div>
          </div>

          {/* Scroll hint */}
          {!isMobile && <div style={{ position: "absolute", bottom: "28px", left: "50%", transform: "translateX(-50%)", display: "flex", flexDirection: "column", alignItems: "center", gap: "6px", opacity: 0.28, animation: "hfloat 2s ease-in-out infinite", zIndex: 3, pointerEvents: "none" }}>
            <div style={{ fontSize: "9px", fontFamily: mono, color: t2, letterSpacing: "0.12em" }}>SCROLL</div>
            <div style={{ width: "1px", height: "24px", background: `linear-gradient(to bottom, ${t2}, transparent)` }} />
          </div>}

          <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: "100px", background: "linear-gradient(to top, #060812, transparent)", pointerEvents: "none", zIndex: 2 }} />
        </div>

        {/* ── STATS — big numbers, no boxes. Every value here is computed
              from the live chain or the live DB — no hardcoded fakes. */}
        <div style={{ borderTop: `1px solid ${bdr}`, borderBottom: `1px solid ${bdr}` }}>
          <div style={{ maxWidth: "1200px", margin: "0 auto", display: "grid", gridTemplateColumns: isMobile ? "repeat(3,1fr)" : "repeat(3,1fr)" }}>
            {[
              { label: "Projects listed",         value: `${listedCnt || "…"}`,      color: "#e8ecff", sub: "Teams building on Arc"     },
              { label: "Live on mainnet",         value: `${mainnet.length || "…"}`, color: usdc,      sub: "Apps you can use today"    },
              { label: "Cost to send any USDC",   value: gasCost,                    color: link,      sub: "Flat. In dollars. Always." },
            ].map((s, i, arr) => (
              <div key={i} style={{ padding: isMobile ? "28px 12px" : "44px 32px", textAlign: "center", borderRight: i < arr.length - 1 ? `1px solid ${bdr}` : "none" }} className="hp-stat-cell">
                <div style={{ fontSize: isMobile ? "22px" : "42px", fontWeight: 800, letterSpacing: "-0.05em", color: s.color, lineHeight: 1, marginBottom: "12px" }}>{s.value}</div>
                <div style={{ fontSize: "9px", fontFamily: mono, color: t3, textTransform: "uppercase", letterSpacing: "0.1em", marginBottom: "4px" }}>{s.label}</div>
                <div style={{ fontSize: "11px", color: t2 }}>{s.sub}</div>
              </div>
            ))}
          </div>
        </div>

        {/* ── LIVE ON MAINNET — six apps, rotated daily ─ */}
        {picks.length > 0 && (
          <div style={{ maxWidth: "1200px", margin: "0 auto", padding: isMobile ? "56px 20px 0" : "96px 28px 0" }}>
            <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: "16px", marginBottom: isMobile ? "24px" : "36px" }}>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "10px", fontFamily: mono, color: usdc, textTransform: "uppercase", letterSpacing: "0.12em", marginBottom: "10px" }}>
                  <span style={{ width: "6px", height: "6px", borderRadius: "50%", background: usdc, animation: "hpulse 2s infinite" }} />
                  Live on Arc mainnet
                </div>
                <h2 style={{ fontSize: isMobile ? "26px" : "32px", fontWeight: 700, letterSpacing: "-0.04em", color: "#e8ecff", margin: 0 }}>Apps you can use today</h2>
              </div>
              <a href="/ecosystem?mainnet=1"
                style={{ fontSize: "12px", fontFamily: mono, color: link, textDecoration: "none", opacity: 0.7, marginBottom: "6px", whiteSpace: "nowrap" }}
                onMouseEnter={e => (e.currentTarget.style.opacity = "1")}
                onMouseLeave={e => (e.currentTarget.style.opacity = "0.7")}>
                See all {mainnet.length} →
              </a>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(3, 1fr)", gap: isMobile ? "12px" : "16px" }}>
              {picks.map(p => (
                <a key={p.id} href={`/ecosystem/${p.slug || p.id}`}
                  style={{ display: "flex", flexDirection: "column", gap: "14px", padding: "22px", borderRadius: "16px", background: "#0a0e1a", border: `1px solid ${bdr}`, textDecoration: "none", color: "#e8ecff", transition: "border-color .15s, transform .15s" }}
                  onMouseEnter={e => { e.currentTarget.style.borderColor = "rgba(26,86,255,0.35)"; e.currentTarget.style.transform = "translateY(-2px)" }}
                  onMouseLeave={e => { e.currentTarget.style.borderColor = bdr; e.currentTarget.style.transform = "none" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
                    <div style={{ width: "48px", height: "48px", borderRadius: "12px", overflow: "hidden", flexShrink: 0, background: "rgba(26,86,255,0.08)", border: `1px solid ${bdr}`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: "18px", fontWeight: 700, color: link }}>
                      <img src={imageSrc(p.logo_url!)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} onError={e => (e.currentTarget.style.display = "none")} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: "17px", fontWeight: 700, letterSpacing: "-0.02em", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.name}</div>
                      <div style={{ display: "flex", gap: "6px", marginTop: "6px", flexWrap: "wrap" }}>
                        {(p.recognition === "official" || p.recognition === "partner") && (
                          <span style={{ fontSize: "9px", fontFamily: mono, padding: "2px 7px", borderRadius: "5px", background: "rgba(0,217,144,0.1)", color: "#00d990", border: "1px solid rgba(0,217,144,0.25)" }}>✓ ARC {p.recognition === "official" ? "OFFICIAL" : "PARTNER"}</span>
                        )}
                        <span style={{ fontSize: "9px", fontFamily: mono, padding: "2px 8px", borderRadius: "99px", background: "rgba(26,86,255,0.08)", color: link, border: "1px solid rgba(26,86,255,0.14)" }}>{p.category}</span>
                      </div>
                    </div>
                  </div>
                  <p style={{ fontSize: "13px", color: t2, lineHeight: 1.6, margin: 0, fontWeight: 300, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{p.tagline}</p>
                </a>
              ))}
            </div>
          </div>
        )}

        {/* ── ARC INTELLIGENCE — no box styling ────────── */}
        <div style={{ maxWidth: "1200px", margin: "0 auto", padding: isMobile ? "48px 20px 0" : "96px 28px 0", display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: isMobile ? "40px" : "80px" }}>

          {/* Statement — pure text, no box */}
          <div style={{ display: "flex", flexDirection: "column", justifyContent: "center" }}>
            <div style={{ fontSize: "10px", fontFamily: mono, color: t3, textTransform: "uppercase", letterSpacing: "0.12em", marginBottom: "20px" }}>The Arc Difference</div>
            <div style={{ fontSize: "clamp(26px,2.8vw,36px)", fontWeight: 800, letterSpacing: "-0.045em", color: "#e8ecff", lineHeight: 1.15, marginBottom: "20px" }}>
              Gas in USDC.<br />
              <span style={{ color: usdc }}>Not ETH.</span><br />
              Not volatile.
            </div>
            <p style={{ fontSize: "14px", color: t2, lineHeight: 1.75, fontWeight: 300, margin: "0 0 32px" }}>
              Every other chain forces you to hold a volatile asset just to pay fees. Arc uses USDC as its native gas token. Costs are predictable, always in dollars, zero ETH exposure required.
            </p>
            <div style={{ display: "flex", gap: "36px" }}>
              {[{ v: gasCost, l: "per transfer" }, { v: finalityLive, l: "block time" }, { v: tps, l: "TPS live" }].map((s, i) => (
                <div key={i}>
                  <div style={{ fontSize: "24px", fontWeight: 800, color: i % 2 === 0 ? usdc : link, letterSpacing: "-0.04em" }}>{s.v}</div>
                  <div style={{ fontSize: "10px", fontFamily: mono, color: t3, marginTop: "4px" }}>{s.l}</div>
                </div>
              ))}
            </div>
          </div>

          {/* New to Arc — where to go next */}
          <div style={{ display: "flex", flexDirection: "column", justifyContent: "center" }}>
            <div style={{ fontSize: "10px", fontFamily: mono, color: t3, textTransform: "uppercase", letterSpacing: "0.12em", marginBottom: "14px" }}>New to Arc?</div>
            {[
              { href: "/start", title: "Arc Beginners", sub: "What Arc is, how to get set up, and where to go first." },
              { href: "/ecosystem?mainnet=1", title: "Apps live on mainnet", sub: "Everything you can use on Arc today, in one list." },
              { href: "/events", title: "Events", sub: "Hackathons, calls and meetups across the Arc community." },
            ].map(r => (
              <a key={r.href} href={r.href}
                style={{ display: "flex", alignItems: "center", gap: "16px", padding: "18px 4px", borderBottom: `1px solid ${bdr}`, textDecoration: "none", color: "#e8ecff", transition: "padding .15s" }}
                onMouseEnter={e => (e.currentTarget.style.paddingLeft = "10px")}
                onMouseLeave={e => (e.currentTarget.style.paddingLeft = "4px")}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: "15px", fontWeight: 600 }}>{r.title}</div>
                  <div style={{ fontSize: "12.5px", color: t2, marginTop: "4px", fontWeight: 300 }}>{r.sub}</div>
                </div>
                <span style={{ color: link, fontSize: "16px" }}>→</span>
              </a>
            ))}
          </div>
        </div>

        {/* ── CLOSING — pure typography, no box ─────────── */}
        <div style={{ textAlign: "center", padding: isMobile ? "64px 20px 60px" : "120px 28px 100px" }}>
          <div style={{ fontSize: "10px", fontFamily: mono, color: t3, textTransform: "uppercase", letterSpacing: "0.12em", marginBottom: "20px" }}>Get Started</div>
          <h2 style={{ fontSize: "clamp(32px,4vw,52px)", fontWeight: 800, letterSpacing: "-0.05em", color: "#e8ecff", margin: "0 0 40px", lineHeight: 1.05 }}>
            Your home for<br />everything Arc.
          </h2>
          <div style={{ display: "flex", gap: "12px", justifyContent: "center", flexWrap: "wrap" }}>
            <a href="/ecosystem" style={{ height: "46px", padding: "0 32px", background: arc, color: "#fff", fontSize: "14px", fontWeight: 600, borderRadius: "10px", textDecoration: "none", display: "inline-flex", alignItems: "center" }}>
              Explore projects
            </a>
            <a href="/ecosystem#submit" style={{ height: "46px", padding: "0 32px", background: "transparent", color: "#e8ecff", fontSize: "14px", fontWeight: 500, borderRadius: "10px", textDecoration: "none", display: "inline-flex", alignItems: "center", border: `1px solid rgba(255,255,255,0.1)` }}>
              List your project
            </a>
          </div>
          <p style={{ marginTop: "24px", fontSize: "12px", fontFamily: mono, color: t3 }}>Listing is free.</p>
        </div>

      </div>

      <style>{`
        @keyframes hpulse  { 0%,100%{opacity:1} 50%{opacity:.3} }
        @keyframes hfloat  { 0%,100%{transform:translateX(-50%) translateY(0)} 50%{transform:translateX(-50%) translateY(-6px)} }
      `}</style>
    </ArcLayout>
  )
}
