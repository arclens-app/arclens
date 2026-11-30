"use client"
// Header search: instant results for ArcLens projects and builders.
//
// Both lists come from the directory endpoints, which the CDN already caches,
// and are fetched once, on first focus. Typing filters them in the browser,
// so a search costs no server work. Wallet addresses, transaction hashes and
// block numbers still get a link to the Arc explorer.
import { useEffect, useMemo, useRef, useState } from "react"
import { ARC_EXPLORER_URL } from "@/lib/constants"
import { imageSrc, isLockedBlob } from "@/lib/imageSrc"

type Project = {
  id: string | number; name: string; slug?: string | null; tagline?: string | null; category?: string | null
  logo_url?: string | null; tags?: string[]; contract?: string | null
  live_on_mainnet?: boolean; recognition?: string | null
}
type Builder = { address: string; display_name: string; avatar_url?: string | null; project_count?: number; verified?: boolean }
type Data = { projects: Project[]; trending: Project[]; builders: Builder[] }

type Item =
  | { kind: "project"; key: string; href: string; p: Project }
  | { kind: "builder"; key: string; href: string; b: Builder }
  | { kind: "explorer"; key: string; href: string; label: string; value: string }
  | { kind: "all"; key: string; href: string; label: string }

let cache: Promise<Data> | null = null
function loadData(): Promise<Data> {
  if (!cache) {
    cache = Promise.all([
      fetch("/api/ecosystem").then(r => r.json()).catch(() => ({})),
      fetch("/api/builders").then(r => r.json()).catch(() => ({})),
    ]).then(([e, b]) => ({ projects: e.projects || [], trending: e.trending || [], builders: b.builders || [] }))
    cache.then(d => { if (!d.projects.length) cache = null })   // retry next time if the fetch failed
  }
  return cache
}

const norm = (s: unknown) => String(s ?? "").toLowerCase()

// Higher is better; 0 means no match.
function scoreProject(p: Project, q: string): number {
  const name = norm(p.name)
  let s = 0
  if (name === q) s = 100
  else if (name.startsWith(q)) s = 80
  else if (name.split(/[\s.\-_]+/).some(w => w.startsWith(q))) s = 65
  else if (name.includes(q)) s = 50
  else if (norm(p.category) === q || norm(p.category).startsWith(q)) s = 35
  else if ((p.tags || []).some(t => norm(t).startsWith(q))) s = 28
  else if (norm(p.tagline).includes(q)) s = 20
  else if (q.startsWith("0x") && q.length >= 6 && norm(p.contract).startsWith(q)) s = 90
  if (!s) return 0
  if (p.recognition === "official" || p.recognition === "partner") s += 4
  if (p.live_on_mainnet) s += 2
  return s
}

function scoreBuilder(b: Builder, q: string): number {
  const name = norm(b.display_name)
  if (name === q) return 95
  if (name.startsWith(q)) return 75
  if (name.split(/[\s.\-_]+/).some(w => w.startsWith(q))) return 60
  if (name.includes(q)) return 45
  if (q.startsWith("0x") && q.length >= 6 && norm(b.address).startsWith(q)) return 90
  return 0
}

function explorerItem(raw: string): Item | null {
  const q = raw.replace(/\s/g, "")
  if (/^0x[0-9a-f]{40}$/i.test(q)) return { kind: "explorer", key: "x", href: `${ARC_EXPLORER_URL}/address/${q}`, label: "Open address in Arc explorer", value: q }
  if (/^0x[0-9a-f]{64}$/i.test(q)) return { kind: "explorer", key: "x", href: `${ARC_EXPLORER_URL}/tx/${q}`, label: "Open transaction in Arc explorer", value: q }
  if (/^\d{3,}$/.test(q)) return { kind: "explorer", key: "x", href: `${ARC_EXPLORER_URL}/block/${q}`, label: "Open block in Arc explorer", value: "#" + q }
  return null
}

function Highlight({ text, q }: { text: string; q: string }) {
  const i = q ? text.toLowerCase().indexOf(q) : -1
  if (i < 0) return <>{text}</>
  return <>{text.slice(0, i)}<mark style={{ background: "rgba(26,86,255,0.18)", color: "inherit", borderRadius: 3, padding: "0 1px" }}>{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>
}

function Logo({ url, name, round }: { url?: string | null; name: string; round?: boolean }) {
  const [err, setErr] = useState(false)
  const src = url && !isLockedBlob(url) ? imageSrc(url) : ""
  const r = round ? "50%" : "8px"
  if (src && !err) return <img src={src} alt="" onError={() => setErr(true)} style={{ width: 30, height: 30, borderRadius: r, objectFit: "cover", flexShrink: 0, background: "var(--surf2, #0e1224)" }} />
  return <span style={{ width: 30, height: 30, borderRadius: r, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(26,86,255,0.12)", color: "#8aaeff", fontSize: 13, fontWeight: 700 }}>{(name || "?")[0].toUpperCase()}</span>
}

const mono = "'DM Mono', monospace"
const chip = (bg: string, fg: string): React.CSSProperties => ({ fontSize: 9.5, fontFamily: mono, letterSpacing: "0.04em", padding: "2px 7px", borderRadius: 999, background: bg, color: fg, whiteSpace: "nowrap", flexShrink: 0 })

export default function HeaderSearch() {
  const [q, setQ] = useState("")
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<Data | null>(null)
  const [loading, setLoading] = useState(false)
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  function ensureData() {
    if (data || loading) return
    setLoading(true)
    loadData().then(d => setData(d)).finally(() => setLoading(false))
  }

  // "/" focuses the search from anywhere, unless the person is typing somewhere.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return
      e.preventDefault()
      inputRef.current?.focus()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener("mousedown", onDown)
    return () => document.removeEventListener("mousedown", onDown)
  }, [open])

  const query = q.trim().toLowerCase()
  const { sections, items } = useMemo(() => {
    const sections: { label: string; items: Item[] }[] = []
    const x = explorerItem(q)
    if (!data) {
      if (x) sections.push({ label: "Arc explorer", items: [x] })
    } else if (!query) {
      sections.push({ label: "Trending", items: data.trending.slice(0, 5).map(p => ({ kind: "project", key: "t" + p.id, href: `/ecosystem/${p.slug || p.id}`, p })) })
    } else {
      const projects = data.projects.map(p => ({ p, s: scoreProject(p, query) })).filter(r => r.s > 0)
        .sort((a, b) => b.s - a.s || norm(a.p.name).localeCompare(norm(b.p.name))).slice(0, 6)
      const builders = data.builders.map(b => ({ b, s: scoreBuilder(b, query) })).filter(r => r.s > 0)
        .sort((a, b) => b.s - a.s).slice(0, 3)
      if (projects.length) sections.push({ label: "Projects", items: projects.map(({ p }) => ({ kind: "project", key: "p" + p.id, href: `/ecosystem/${p.slug || p.id}`, p })) })
      if (builders.length) sections.push({ label: "Builders", items: builders.map(({ b }) => ({ kind: "builder", key: "b" + b.address, href: `/builder/${b.address}`, b })) })
      if (x) sections.push({ label: "Arc explorer", items: [x] })
    }
    sections.push({ label: "", items: [{ kind: "all", key: "all", href: "/ecosystem", label: "Browse all projects" }] })
    return { sections, items: sections.flatMap(s => s.items) }
  }, [data, q, query])

  useEffect(() => { setActive(0) }, [q])
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" })
  }, [active])

  function go(item: Item | undefined) {
    if (!item) return
    setOpen(false); setQ(""); inputRef.current?.blur()
    if (item.kind === "explorer") window.open(item.href, "_blank", "noopener,noreferrer")
    else window.location.href = item.href
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive(a => Math.min(items.length - 1, a + 1)) }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(0, a - 1)) }
    else if (e.key === "Enter") { e.preventDefault(); go(items[active]) }
    else if (e.key === "Escape") { setOpen(false); inputRef.current?.blur() }
  }

  const noMatches = !!data && !!query && !items.some(i => i.kind === "project" || i.kind === "builder" || i.kind === "explorer")
  let idx = -1

  return (
    <div ref={boxRef} className="hide-sm" style={{ flex: 1, maxWidth: "560px", position: "relative" }}>
      <input
        ref={inputRef}
        value={q}
        onChange={e => { setQ(e.target.value); setOpen(true) }}
        onFocus={e => { ensureData(); setOpen(true); e.currentTarget.style.borderColor = "rgba(26,86,255,0.4)" }}
        onBlur={e => (e.currentTarget.style.borderColor = "var(--bdr, rgba(255,255,255,0.06))")}
        onKeyDown={onKeyDown}
        placeholder="Search projects and builders…"
        role="combobox"
        aria-expanded={open}
        aria-controls="header-search-list"
        aria-activedescendant={open ? `hs-${active}` : undefined}
        aria-label="Search ArcLens projects and builders"
        autoComplete="off"
        spellCheck={false}
        style={{ width: "100%", height: "34px", background: "var(--surf2, #0e1224)", border: "1px solid var(--bdr, rgba(255,255,255,0.06))", borderRadius: "8px", padding: "0 34px 0 34px", fontSize: "12px", fontFamily: mono, color: "var(--t1, #e8ecff)", outline: "none", transition: "border-color .12s" }}
      />
      <svg style={{ position: "absolute", left: "10px", top: "50%", transform: "translateY(-50%)", opacity: .35, pointerEvents: "none" }} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--t1, #e8ecff)" strokeWidth="2">
        <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
      </svg>
      {!open && <span style={{ position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", fontSize: 10, fontFamily: mono, color: "var(--t2, #6b7da8)", border: "1px solid var(--bdr, rgba(255,255,255,0.06))", borderRadius: 5, padding: "1px 6px", pointerEvents: "none" }}>/</span>}

      {open && (
        <div style={{ position: "absolute", top: "calc(100% + 8px)", left: 0, width: "max(100%, 460px)", zIndex: 1000, background: "var(--surf, #0a0e1a)", border: "1px solid var(--bdr, rgba(255,255,255,0.06))", borderRadius: 14, boxShadow: "0 24px 60px -12px rgba(0,0,0,0.55), 0 0 0 1px rgba(26,86,255,0.08)", overflow: "hidden", animation: "hsIn .14s ease-out" }}>
          <style>{`@keyframes hsIn{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}`}</style>
          <div ref={listRef} id="header-search-list" role="listbox" style={{ maxHeight: 420, overflowY: "auto", padding: 6 }}>
            {loading && !data && <div style={{ padding: "14px 12px", fontSize: 12, fontFamily: mono, color: "var(--t2, #6b7da8)" }}>Loading the directory…</div>}
            {noMatches && <div style={{ padding: "14px 12px", fontSize: 12.5, color: "var(--t2, #6b7da8)" }}>No projects or builders match “{q.trim()}”.</div>}
            {sections.map(sec => (
              <div key={sec.label || "footer"}>
                {sec.label && <div style={{ padding: "10px 12px 6px", fontSize: 9.5, fontFamily: mono, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--t2, #6b7da8)" }}>{sec.label}</div>}
                {!sec.label && <div style={{ height: 1, margin: "6px 6px", background: "var(--bdr, rgba(255,255,255,0.06))" }} />}
                {sec.items.map(item => {
                  idx++
                  const i = idx
                  const on = i === active
                  return (
                    <a key={item.key} id={`hs-${i}`} data-i={i} role="option" aria-selected={on} href={item.href}
                      target={item.kind === "explorer" ? "_blank" : undefined} rel={item.kind === "explorer" ? "noopener noreferrer" : undefined}
                      onMouseEnter={() => setActive(i)}
                      onClick={e => { e.preventDefault(); go(item) }}
                      style={{ display: "flex", alignItems: "center", gap: 11, padding: "8px 10px", borderRadius: 9, textDecoration: "none", color: "var(--t1, #e8ecff)", background: on ? "rgba(26,86,255,0.10)" : "transparent", transition: "background .08s" }}>
                      {item.kind === "project" && <>
                        <Logo url={item.p.logo_url} name={item.p.name} />
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span style={{ display: "block", fontSize: 13, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}><Highlight text={item.p.name} q={query} /></span>
                          {item.p.tagline && <span style={{ display: "block", marginTop: 1, fontSize: 11.5, color: "var(--t2, #6b7da8)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{item.p.tagline}</span>}
                        </span>
                        {item.p.recognition === "official" && <span style={chip("rgba(0,217,144,0.10)", "#00d990")}>✓ ARC OFFICIAL</span>}
                        {item.p.recognition === "partner" && <span style={chip("rgba(0,217,144,0.10)", "#00d990")}>✓ ARC PARTNER</span>}
                        {item.p.live_on_mainnet && !item.p.recognition && <span style={chip("rgba(0,217,144,0.08)", "#00d990")}>● Mainnet</span>}
                        {item.p.category && <span style={chip("rgba(26,86,255,0.10)", "#8aaeff")}>{item.p.category}</span>}
                      </>}
                      {item.kind === "builder" && <>
                        <Logo url={item.b.avatar_url} name={item.b.display_name} round />
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span style={{ display: "block", fontSize: 13, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}><Highlight text={item.b.display_name} q={query} /></span>
                          <span style={{ display: "block", marginTop: 1, fontSize: 11, fontFamily: mono, color: "var(--t2, #6b7da8)" }}>{item.b.address.slice(0, 6)}…{item.b.address.slice(-4)}{item.b.project_count ? ` · ${item.b.project_count} project${item.b.project_count === 1 ? "" : "s"}` : ""}</span>
                        </span>
                        <span style={chip("rgba(26,86,255,0.10)", "#8aaeff")}>Builder</span>
                      </>}
                      {item.kind === "explorer" && <>
                        <span style={{ width: 30, height: 30, borderRadius: 8, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(26,86,255,0.12)", color: "#8aaeff", fontSize: 14 }}>↗</span>
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span style={{ display: "block", fontSize: 13, fontWeight: 600 }}>{item.label}</span>
                          <span style={{ display: "block", marginTop: 1, fontSize: 11, fontFamily: mono, color: "var(--t2, #6b7da8)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{item.value}</span>
                        </span>
                      </>}
                      {item.kind === "all" && <>
                        <span style={{ flex: 1, fontSize: 12.5, fontWeight: 600, color: "#8aaeff" }}>{item.label}</span>
                        <span style={{ fontSize: 12, color: "#8aaeff" }}>→</span>
                      </>}
                    </a>
                  )
                })}
              </div>
            ))}
          </div>
          <div style={{ display: "flex", gap: 14, padding: "8px 14px", borderTop: "1px solid var(--bdr, rgba(255,255,255,0.06))", fontSize: 10, fontFamily: mono, color: "var(--t2, #6b7da8)" }}>
            <span>↑↓ navigate</span><span>↵ open</span><span>esc close</span>
          </div>
        </div>
      )}
    </div>
  )
}
