"use client"
//
// ArcLensAI — pervasive AI surface, mounted once in ArcLayout.
//
// ArcLens-themed throughout: uses the app's CSS theme tokens (--surf, --t1,
// --bdr …) so it adapts to light/dark exactly like every other surface. Arc
// blue (#1a56ff) accent, USDC green (#00b87a) live dot, the Arc·Lens wordmark
// in the header, and a geometric lens-aperture mark (no emoji glyphs).
//
// Trigger:  floating pill, bottom-right — clean, themed, "Ask AI".
// Panel:    slides in from the right. Geist for prose, mono for data/receipts.

import { useCallback, useEffect, useRef, useState } from "react"
import { usePathname } from "next/navigation"
import LensFace, { type LensState } from "@/components/LensFace"
import { imageSrc } from "@/lib/imageSrc"
import { ARC_EXPLORER_URL } from "@/lib/constants"

interface Msg {
  role: "user" | "assistant"
  content: string
}

interface DataCard { tool: string; data: any }

// The agent's payout trace for an answer — who it paid, who it skipped, why.
interface PaidBuilder { name: string; slug: string; logo: string | null; trust: string; amount_e6: number; amountUsd: string; status: "complete" | "pending" | "simulated" | "accrued"; txHash: string | null }
interface PayoutTrace { live: boolean; considered: number; paid: PaidBuilder[]; accrued: PaidBuilder[]; skipped: Array<{ name: string; slug: string; reason: string }>; total_e6: number; totalUsd: string; day_remaining_e6: number }

interface ChatResponse {
  message: Msg
  conversationId: number | string | null
  context?: { role: string; kb_hits: number; has_page_data: boolean; llm: string }
  cards?: DataCard[]
  payout?: PayoutTrace | null
  face?: string | null
}

interface Turn {
  query:   string
  answer:  string | null
  loading: boolean
  ctx?:    ChatResponse["context"]
  cards?:  DataCard[]
  payout?: PayoutTrace | null
  pay?:    { priceUsd: string }   // set when the free tier is spent — pay-per-call to continue
  face?:   string | null          // egg reaction hint for the character
  ms?:     number
  rating?: "up" | "down"
}

// ── theme tokens ───────────────────────────────────────────────────────────
// All sourced from the CSS vars ArcLayout sets on <html>, so the AI tracks the
// active light/dark theme. Fallbacks are the dark values.
// Fixed premium-dark palette — overlay surfaces read as dark glass (Linear /
// Phantom command-palette style) regardless of the page's light/dark theme.
const BG    = "#060810"
const SURF  = "#0b0e16"
const SURF2 = "#0e121d"
const T1    = "#eef1f8"
const T2    = "#8b93a7"
const T3    = "#565e72"
const BDR   = "rgba(255,255,255,0.08)"
const ARC   = "#3b6bff"
const USDC  = "#00c896"
const SANS  = "'Geist', ui-sans-serif, system-ui, sans-serif"
const MONO  = "'DM Mono', ui-monospace, SFMono-Regular, Menlo, monospace"

// Per-device key for persisting the active conversation across close/reload.
// The session resumes within the inactivity window, then auto-resets — so it
// survives a reload but doesn't haunt the user for days (and the replayed
// thread sent to the model never grows unbounded).
const AI_STORE_KEY = "arclens-ai-session-v1"
const AI_SESSION_TTL_MS = 24 * 60 * 60 * 1000 // 24h of inactivity → fresh start

// First-visit invitation: a one-time coach-mark above the trigger that tells a
// newcomer what Lens AI actually is (the payout hook) — the single line that
// converts curiosity into a first message. Shown once per device, re-armed after
// a week, and never shown to someone who already has a live conversation.
const AI_NUDGE_KEY = "arclens-ai-nudge-v1"
const AI_NUDGE_REARM_MS = 7 * 24 * 60 * 60 * 1000

// Stable per-device id so anonymous (signed-out) usage can be rate-limited
// without an account. Signed-in users are limited by wallet server-side; this
// is only the fallback identity for visitors who haven't authenticated.
const AI_DEVICE_KEY = "arclens-device-id"
function deviceId(): string {
  try {
    let id = localStorage.getItem(AI_DEVICE_KEY)
    if (!id) {
      id = (typeof crypto !== "undefined" && crypto.randomUUID)
        ? crypto.randomUUID()
        : Math.random().toString(36).slice(2) + Date.now().toString(36)
      localStorage.setItem(AI_DEVICE_KEY, id)
    }
    return id
  } catch { return "nodev" }
}

// The brand mark — a lens aperture. ArcLens = a lens; this is a meaningful,
// geometric mark, not a generic sparkle. Arc-gradient rounded square with a
// white ring inside.
function LensMark({ size = 28 }: { size?: number }) {
  return (
    <div style={{
      width: size, height: size,
      borderRadius: Math.round(size * 0.29),
      background: `linear-gradient(135deg, ${ARC} 0%, #4a78ff 100%)`,
      boxShadow: "0 4px 14px rgba(26,86,255,0.40), inset 0 1px 0 rgba(255,255,255,0.28)",
      display: "flex", alignItems: "center", justifyContent: "center",
      flexShrink: 0,
    }}>
      <div style={{
        width: Math.round(size * 0.42),
        height: Math.round(size * 0.42),
        borderRadius: "50%",
        border: `${Math.max(1.5, size * 0.07)}px solid rgba(255,255,255,0.92)`,
        boxShadow: "0 0 6px rgba(255,255,255,0.35)",
      }} />
    </div>
  )
}

function Wordmark({ size = 13 }: { size?: number }) {
  return (
    <span style={{ fontFamily: SANS, fontWeight: 700, letterSpacing: "-0.03em", fontSize: size }}>
      <span style={{ color: ARC }}>Lens</span>
      <span style={{ color: T2, fontWeight: 600, letterSpacing: "0", marginLeft: "6px", fontSize: size - 2 }}>AI</span>
    </span>
  )
}

// Answer renderer — Geist prose with **bold**, bullet lines with arc markers.
function renderAnswer(text: string): React.ReactNode {
  const lines = text.split("\n")
  return lines.map((line, i) => {
    const bullet = line.match(/^\s*[•\-]\s+(.*)$/)
    if (bullet) {
      return (
        <div key={i} style={{ display: "flex", gap: "9px", marginBottom: "4px" }}>
          <span style={{ color: ARC, flexShrink: 0, marginTop: "1px" }}>•</span>
          <span style={{ flex: 1 }}>{renderInline(bullet[1])}</span>
        </div>
      )
    }
    if (line.trim() === "") return <div key={i} style={{ height: "7px" }} />
    return <div key={i} style={{ marginBottom: "4px" }}>{renderInline(line)}</div>
  })
}

function renderInline(s: string): React.ReactNode {
  // Tokenize **bold** and [text](url) markdown links.
  const parts = s.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g)
  return parts.map((p, i) => {
    if (p.startsWith("**") && p.endsWith("**")) {
      return <strong key={i} style={{ color: T1, fontWeight: 600 }}>{p.slice(2, -2)}</strong>
    }
    const link = p.match(/^\[([^\]]+)\]\(([^)]+)\)$/)
    if (link) {
      const href = link[2]
      const external = /^https?:\/\//.test(href)
      return (
        <a key={i} href={href} target={external ? "_blank" : undefined} rel={external ? "noopener noreferrer" : undefined}
          style={{ color: ARC, textDecoration: "none", borderBottom: `1px solid ${ARC}66`, fontWeight: 500 }}>
          {link[1]}
        </a>
      )
    }
    return <span key={i}>{p}</span>
  })
}

// ── Live-data cards — rendered from the AI's tool calls (real DB values) ─────
function metricLabel(m: string) { return m === "volume" ? "Volume" : m === "revenue" ? "Revenue" : "TVL" }

function CardShell({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <div style={{ marginTop: "12px", background: SURF2, border: `1px solid ${BDR}`, borderRadius: "14px", overflow: "hidden" }}>
      {title && <div style={{ padding: "10px 14px", fontFamily: MONO, fontSize: "9.5px", letterSpacing: "0.1em", textTransform: "uppercase", color: T3, borderBottom: `1px solid ${BDR}` }}>{title}</div>}
      {children}
    </div>
  )
}
function TokenAvatar({ name, logo }: { name: string; logo?: string | null }) {
  const palette = ["#3b6bff", "#00b87a", "#a855f7", "#e0883b", "#2775ca", "#e0506e"]
  const c = palette[(name?.charCodeAt(0) || 0) % palette.length]
  const [imgOk, setImgOk] = useState(true)
  if (logo && imgOk) {
    return <img src={imageSrc(logo)} alt="" onError={() => setImgOk(false)}
      style={{ width: 26, height: 26, borderRadius: "50%", flexShrink: 0, objectFit: "cover", background: SURF2, border: `1px solid ${BDR}` }} />
  }
  return <span style={{ width: 26, height: 26, borderRadius: "50%", flexShrink: 0, background: `linear-gradient(135deg, ${c}, ${c}aa)`, display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontSize: 11, fontWeight: 700 }}>{(name || "?")[0].toUpperCase()}</span>
}
// Small rectangular event poster thumbnail (banners look wrong as round avatars).
function EventThumb({ image, title }: { image?: string | null; title: string }) {
  const [ok, setOk] = useState(true)
  if (image && ok) {
    return <img src={imageSrc(image)} alt="" onError={() => setOk(false)}
      style={{ width: 48, height: 30, borderRadius: 6, flexShrink: 0, objectFit: "cover", background: SURF2, border: `1px solid ${BDR}` }} />
  }
  return <span style={{ width: 48, height: 30, borderRadius: 6, flexShrink: 0, background: `linear-gradient(135deg, ${ARC}33, ${ARC}11)`, border: `1px solid ${BDR}`, display: "flex", alignItems: "center", justifyContent: "center", color: T2, fontSize: 13, fontWeight: 700 }}>{(title || "?")[0].toUpperCase()}</span>
}
function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ fontFamily: MONO, fontSize: "9px", color: T3, textTransform: "uppercase", letterSpacing: "0.07em" }}>{label}</div>
      <div style={{ fontFamily: MONO, fontSize: "14px", fontWeight: 600, color: T1, marginTop: "2px" }}>{value || "—"}</div>
    </div>
  )
}
function CardRow({ href, children, first }: { href: string; children: React.ReactNode; first?: boolean }) {
  return (
    <a href={href} style={{ display: "flex", alignItems: "center", gap: "11px", padding: "11px 14px", textDecoration: "none", color: T1, borderTop: first ? "none" : `1px solid ${BDR}` }}>{children}</a>
  )
}

// Small trust chip rendered on project cards from the tool's `trust` signal.
function trustTone(t?: string): { fg: string; bg: string } | null {
  if (!t) return null
  if (/risk/i.test(t)) return { fg: "#ff5a6e", bg: "rgba(224,51,72,0.12)" }
  if (/Verified|Arc Partner|Arc Official/.test(t)) return { fg: USDC, bg: "rgba(0,200,150,0.12)" }
  if (/Established/.test(t)) return { fg: "#5b8cff", bg: "rgba(91,140,255,0.13)" }
  return null // Claimed / Listed → no chip (keeps cards calm, matches the site)
}
function TrustChip({ t }: { t?: string }) {
  const tone = trustTone(t)
  if (!tone) return null
  return (
    <span style={{ fontFamily: MONO, fontSize: "8.5px", fontWeight: 700, padding: "1px 5px", borderRadius: "4px", color: tone.fg, background: tone.bg, textTransform: "uppercase", letterSpacing: "0.04em", whiteSpace: "nowrap", flexShrink: 0 }}>{t}</span>
  )
}

function renderCards(cards: DataCard[]): React.ReactNode {
  return cards.map((c, i) => {
    const d = c.data || {}
    if (c.tool === "list_top_projects") {
      const rows: any[] = d.projects || []
      if (!rows.length) return <CardShell key={i}><div style={{ padding: "13px 14px", fontSize: "12.5px", color: T2, lineHeight: 1.5 }}>{d.note || "Nothing reporting yet."}</div></CardShell>
      const mk = d.metric === "volume" ? "volume" : d.metric === "revenue" ? "revenue" : "tvl"
      return (
        <CardShell key={i} title={`Top Arc projects by ${metricLabel(d.metric)}`}>
          {rows.map((p, r) => (
            <CardRow key={r} href={`/ecosystem/${p.slug}`} first={r === 0}>
              <span style={{ fontFamily: MONO, fontSize: "11px", color: T3, width: 14 }}>{p.rank}</span>
              <TokenAvatar name={p.name} logo={p.logo} />
              <span style={{ flex: 1, fontSize: "13px", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.name}</span>
              <span style={{ fontFamily: MONO, fontSize: "14px", fontWeight: 700, color: ARC }}>{p[mk]}</span>
            </CardRow>
          ))}
        </CardShell>
      )
    }
    if (c.tool === "get_project_metrics") {
      if (d.found === false) return <CardShell key={i}><div style={{ padding: "13px 14px", fontSize: "12.5px", color: T2 }}>{d.note || "Project not found."}</div></CardShell>
      return (
        <CardShell key={i}>
          <CardRow href={`/ecosystem/${d.slug}`} first>
            <TokenAvatar name={d.name} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: "14px", fontWeight: 700 }}>{d.name}</div>
              {d.category && <div style={{ fontSize: "10.5px", color: T3 }}>{d.category}</div>}
            </div>
          </CardRow>
          <div style={{ display: "flex", gap: "10px", padding: "2px 14px 14px" }}>
            <Stat label="TVL" value={d.tvl} /><Stat label="Volume" value={d.volume} /><Stat label="Revenue" value={d.revenue} />
          </div>
          {d.reported_by_protocol && (d.reported_by_protocol.tvl || d.reported_by_protocol.volume) && (
            <div style={{ padding: "0 14px 13px" }}>
              <div style={{ fontSize: "8.5px", fontFamily: MONO, color: "#c08828", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: "6px" }}>
                Reported by protocol · via subgraph
              </div>
              <div style={{ display: "flex", gap: "10px" }}>
                {d.reported_by_protocol.tvl && <Stat label="TVL" value={d.reported_by_protocol.tvl} />}
                {d.reported_by_protocol.volume && <Stat label="Volume" value={d.reported_by_protocol.volume} />}
              </div>
              <div style={{ fontSize: "9px", color: T3, marginTop: "6px", lineHeight: 1.4 }}>Self-reported by the project, not on-chain-verified by ArcLens.</div>
            </div>
          )}
        </CardShell>
      )
    }
    if (c.tool === "compare_projects") {
      const found: any[] = d.found || []
      if (!found.length) return null
      return (
        <CardShell key={i} title="Comparison">
          <div style={{ display: "flex" }}>
            {found.map((p, ci) => (
              <div key={ci} style={{ flex: 1, padding: "13px 14px", borderLeft: ci ? `1px solid ${BDR}` : "none", minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "12px" }}><TokenAvatar name={p.name} logo={p.logo} /><span style={{ fontSize: "13px", fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.name}</span></div>
                <div style={{ display: "flex", flexDirection: "column", gap: "9px" }}>
                  <Stat label="TVL" value={p.tvl} /><Stat label="Volume" value={p.volume} /><Stat label="Revenue" value={p.revenue} />
                </div>
              </div>
            ))}
          </div>
        </CardShell>
      )
    }
    if (c.tool === "search_ecosystem") {
      const rows: any[] = d.projects || []
      if (!rows.length) return null
      return (
        <CardShell key={i} title={`${d.count} project${d.count === 1 ? "" : "s"}`}>
          {rows.map((p, r) => (
            <CardRow key={r} href={`/ecosystem/${p.slug}`} first={r === 0}>
              <TokenAvatar name={p.name} logo={p.logo} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: "13px", fontWeight: 600 }}>{p.name}</div>
                {p.tagline && <div style={{ fontSize: "10.5px", color: T3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.tagline}</div>}
              </div>
              {p.tvl && <span style={{ fontFamily: MONO, fontSize: "12px", color: T2, flexShrink: 0 }}>{p.tvl}</span>}
            </CardRow>
          ))}
        </CardShell>
      )
    }
    if (c.tool === "get_top_movers") {
      const rows: any[] = d.projects || []
      if (!rows.length) return <CardShell key={i}><div style={{ padding: "13px 14px", fontSize: "12.5px", color: T2, lineHeight: 1.5 }}>{d.note || "No movement yet."}</div></CardShell>
      return (
        <CardShell key={i} title={`${metricLabel(d.metric)} movers · last ${d.period_days}d`}>
          {rows.map((p, r) => {
            const up = !p.change_pct || p.change_pct.startsWith("+")
            return (
              <CardRow key={r} href={`/ecosystem/${p.slug}`} first={r === 0}>
                <span style={{ fontFamily: MONO, fontSize: "11px", color: T3, width: 14 }}>{p.rank}</span>
                <TokenAvatar name={p.name} logo={p.logo} />
                <span style={{ flex: 1, fontSize: "13px", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.name}</span>
                <span style={{ fontFamily: MONO, fontSize: "13px", fontWeight: 700, color: T1 }}>{p.value || p.current}</span>
                {p.change_pct && <span style={{ fontFamily: MONO, fontSize: "11px", fontWeight: 600, color: up ? USDC : "#ff5a6e", minWidth: 44, textAlign: "right" }}>{p.change_pct}</span>}
              </CardRow>
            )
          })}
        </CardShell>
      )
    }
    if (c.tool === "get_ecosystem_stats") {
      return (
        <CardShell key={i} title="Arc ecosystem">
          <div style={{ display: "flex", flexWrap: "wrap", gap: "18px", padding: "16px" }}>
            <Stat label="Projects" value={String(d.projects ?? "—")} />
            <Stat label="Total TVL" value={d.total_tvl} />
            <Stat label="Total Volume" value={d.total_volume} />
            <Stat label="Builders" value={String(d.builder_profiles ?? "—")} />
          </div>
        </CardShell>
      )
    }
    if (c.tool === "list_open_trials") {
      const rows: any[] = d.trials || []
      if (!rows.length) return <CardShell key={i}><div style={{ padding: "13px 14px", fontSize: "12.5px", color: T2, lineHeight: 1.5 }}>{d.note || "No open trials right now."}</div></CardShell>
      const openN: number = d.open_count ?? rows.filter((t: any) => t.state === "open").length
      return (
        <CardShell key={i} title={openN > 0 ? `${openN} open trial${openN === 1 ? "" : "s"}` : "Recent trials"}>
          {rows.map((t, r) => {
            const ended = t.state === "ended"
            return (
            <CardRow key={r} href={`/trials/${t.slug}`} first={r === 0}>
              <TokenAvatar name={t.project || t.title} logo={t.logo} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: "13px", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.title}</div>
                <div style={{ fontSize: "10.5px", color: T3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.reward ? `Reward: ${t.reward}` : (t.project || "")}</div>
              </div>
              {ended
                ? <span style={{ fontFamily: MONO, fontSize: "8.5px", fontWeight: 700, padding: "1px 5px", borderRadius: "4px", color: T3, background: "rgba(127,127,127,0.12)", textTransform: "uppercase", flexShrink: 0 }}>ended</span>
                : (t.slots && <span style={{ fontFamily: MONO, fontSize: "10.5px", color: T2, flexShrink: 0 }}>{t.slots}</span>)}
            </CardRow>
          )})}
        </CardShell>
      )
    }
    if (c.tool === "list_projects") {
      const rows: any[] = d.projects || []
      if (!rows.length) return <CardShell key={i}><div style={{ padding: "13px 14px", fontSize: "12.5px", color: T2, lineHeight: 1.5 }}>{d.note || "No projects match."}</div></CardShell>
      return (
        <CardShell key={i} title={`${d.count} project${d.count === 1 ? "" : "s"}`}>
          {rows.map((p, r) => (
            <CardRow key={r} href={`/ecosystem/${p.slug}`} first={r === 0}>
              <TokenAvatar name={p.name} logo={p.logo} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: "13px", fontWeight: 600, display: "flex", alignItems: "center", gap: "6px" }}>
                  <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.name}</span>
                  {p.builder_verified && <span style={{ color: USDC, fontSize: "10px" }}>✓</span>}
                  <TrustChip t={p.trust} />
                </div>
                <div style={{ fontSize: "10.5px", color: T3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.builder ? `by ${p.builder}` : (p.tagline || p.category || "")}</div>
              </div>
              {p.tvl && <span style={{ fontFamily: MONO, fontSize: "12px", color: T2, flexShrink: 0 }}>{p.tvl}</span>}
            </CardRow>
          ))}
        </CardShell>
      )
    }
    if (c.tool === "get_project_builder") {
      const b = d.builder
      const pl = d.project_links || {}
      const hasProj = pl.twitter || pl.website || pl.discord || pl.github
      if (d.found === false || (!b && !hasProj)) return <CardShell key={i}><div style={{ padding: "13px 14px", fontSize: "12.5px", color: T2, lineHeight: 1.5 }}>{d.note || "No builder or links on record yet."}</div></CardShell>
      const socialHref = (kind: string, v: any): string | null => {
        if (!v) return null
        const s = String(v).trim()
        if (/^https?:\/\//i.test(s)) return s
        const h = s.replace(/^@/, "")
        if (kind === "twitter") return `https://x.com/${h}`
        if (kind === "github") return `https://github.com/${h}`
        if (kind === "telegram") return `https://t.me/${h.replace(/^t\.me\//i, "")}`
        return `https://${h}`
      }
      const chips = (obj: any, labels: Record<string, string>) => {
        const items = Object.entries(labels).map(([k, label]) => { const href = socialHref(k, obj?.[k]); return href ? { label, href } : null }).filter(Boolean) as { label: string; href: string }[]
        if (!items.length) return null
        return <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "7px" }}>
          {items.map((it, j) => <a key={j} href={it.href} target="_blank" rel="nofollow ugc noopener noreferrer" style={{ fontFamily: MONO, fontSize: "10.5px", color: ARC, textDecoration: "none", padding: "2px 9px", borderRadius: "5px", background: "rgba(59,107,255,0.1)", border: "1px solid rgba(59,107,255,0.2)" }}>{it.label} ↗</a>)}
        </div>
      }
      return (
        <CardShell key={i} title={`Builder of ${d.project}`}>
          <div style={{ padding: "12px 14px" }}>
            {b ? (
              <>
                <div style={{ display: "flex", alignItems: "center", gap: "9px" }}>
                  <TokenAvatar name={d.project || b.name} logo={b.avatar || d.logo} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: "13px", fontWeight: 600, display: "flex", alignItems: "center", gap: "6px" }}>{b.name}{b.verified && <span style={{ color: USDC, fontSize: "11px" }}>✓</span>}</div>
                    {b.bio && <div style={{ fontSize: "11px", color: T3, marginTop: "2px", lineHeight: 1.4 }}>{b.bio}</div>}
                  </div>
                </div>
                {chips(b.socials, { twitter: "X", github: "GitHub", telegram: "Telegram", website: "Website" })}
              </>
            ) : (
              <div style={{ fontSize: "12.5px", color: T2 }}>Not claimed by a builder yet.</div>
            )}
            {hasProj && (
              <div style={{ marginTop: b ? "11px" : "0" }}>
                <div style={{ fontSize: "9.5px", fontFamily: MONO, color: T3, textTransform: "uppercase", letterSpacing: "0.06em" }}>Project links</div>
                {chips(pl, { twitter: "X", website: "Website", discord: "Discord", github: "GitHub" })}
              </div>
            )}
          </div>
        </CardShell>
      )
    }
    if (c.tool === "get_chain_stats") {
      const stats = [
        { label: "Cost to send", value: d.cost_to_send_usdc, color: USDC },
        { label: "Block time",   value: d.block_time,        color: "#8aaeff" },
        { label: "TPS",          value: d.tps,               color: T1 },
        { label: "Latest block", value: d.latest_block,      color: T1 },
      ].filter(s => s.value)
      if (!stats.length) return <CardShell key={i}><div style={{ padding: "13px 14px", fontSize: "12.5px", color: T2 }}>{d.note || "Chain data unavailable right now."}</div></CardShell>
      return (
        <CardShell key={i} title="Arc · live from the chain">
          <div style={{ display: "flex", flexWrap: "wrap", gap: "20px", padding: "16px" }}>
            {stats.map((s, r) => (
              <div key={r} style={{ minWidth: 0 }}>
                <div style={{ fontFamily: MONO, fontSize: "9px", color: T3, textTransform: "uppercase", letterSpacing: "0.08em" }}>{s.label}</div>
                <div style={{ fontFamily: MONO, fontSize: "18px", fontWeight: 700, color: s.color, marginTop: "3px", letterSpacing: "-0.01em" }}>{s.value}</div>
              </div>
            ))}
          </div>
          <div style={{ padding: "0 16px 13px", fontFamily: MONO, fontSize: "9.5px", color: T3, letterSpacing: "0.03em" }}>gas paid in USDC · not ETH</div>
        </CardShell>
      )
    }
    if (c.tool === "get_transaction") {
      if (d.found === false) return <CardShell key={i}><div style={{ padding: "13px 14px", fontSize: "12.5px", color: T2 }}>{d.note || "Transaction not found."}</div></CardShell>
      const ok = d.status === "success", failed = d.status === "failed"
      const sc = ok ? USDC : failed ? "#ff5a6e" : T2
      const sbg = ok ? "rgba(0,200,150,0.12)" : failed ? "rgba(224,51,72,0.12)" : "rgba(127,127,127,0.12)"
      const cut = (s: string | null | undefined) => (s ? `${s.slice(0, 6)}…${s.slice(-4)}` : "—")
      return (
        <CardShell key={i} title="Transaction">
          <div style={{ padding: "14px", display: "flex", flexDirection: "column", gap: "12px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "9px" }}>
              <span style={{ fontFamily: MONO, fontSize: "8.5px", fontWeight: 700, padding: "2px 7px", borderRadius: "4px", color: sc, background: sbg, textTransform: "uppercase", letterSpacing: "0.04em" }}>{d.status}</span>
              <span style={{ fontFamily: MONO, fontSize: "17px", fontWeight: 700, color: T1 }}>{d.value_usdc}</span>
            </div>
            <div style={{ display: "flex", gap: "16px", flexWrap: "wrap" }}>
              <Stat label="From" value={cut(d.from)} />
              <Stat label="To" value={cut(d.to)} />
              {d.block && <Stat label="Block" value={d.block} />}
            </div>
          </div>
          {d.link && <a href={d.link} target="_blank" rel="noopener noreferrer" style={{ display: "block", padding: "10px 14px", borderTop: `1px solid ${BDR}`, fontFamily: MONO, fontSize: "11px", color: ARC, textDecoration: "none" }}>View on explorer →</a>}
        </CardShell>
      )
    }
    if (c.tool === "get_address") {
      if (d.found === false) return <CardShell key={i}><div style={{ padding: "13px 14px", fontSize: "12.5px", color: T2 }}>{d.note || "Address not found."}</div></CardShell>
      const cut = (s: string | null | undefined) => (s ? `${s.slice(0, 6)}…${s.slice(-4)}` : "—")
      return (
        <CardShell key={i} title="Address">
          <div style={{ padding: "14px" }}>
            <div style={{ fontFamily: MONO, fontSize: "12.5px", color: T2, marginBottom: "13px" }}>{cut(d.address)}</div>
            <div style={{ display: "flex", gap: "20px" }}>
              <Stat label="USDC balance" value={d.usdc_balance} />
              <Stat label="Transactions" value={String(d.tx_count ?? "—")} />
            </div>
          </div>
          {d.link && <a href={d.link} target="_blank" rel="noopener noreferrer" style={{ display: "block", padding: "10px 14px", borderTop: `1px solid ${BDR}`, fontFamily: MONO, fontSize: "11px", color: ARC, textDecoration: "none" }}>View on explorer →</a>}
        </CardShell>
      )
    }
    if (c.tool === "get_lens_activity") {
      const rows: any[] = d.top_builders || []
      return (
        <CardShell key={i} title="Lens AI · paid to builders">
          <div style={{ display: "flex", gap: "20px", padding: "16px 16px 8px" }}>
            <Stat label="Total paid" value={d.total_paid || "$0"} />
            <Stat label="Payouts" value={String(d.payouts ?? 0)} />
            <Stat label="Builders" value={String(d.builders_paid ?? 0)} />
          </div>
          {rows.map((b, r) => (
            <CardRow key={r} href={`/ecosystem/${b.slug}`}>
              <span style={{ fontFamily: MONO, fontSize: "11px", color: T3, width: 14 }}>{b.rank}</span>
              <TokenAvatar name={b.name} logo={b.logo} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: "13px", fontWeight: 600, display: "flex", alignItems: "center", gap: "6px" }}>
                  <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{b.name}</span>
                  <TrustChip t={b.trust} />
                </div>
                <div style={{ fontSize: "10.5px", color: T3 }}>{b.cites} citation{b.cites === 1 ? "" : "s"}</div>
              </div>
              <span style={{ fontFamily: MONO, fontSize: "13px", fontWeight: 700, color: USDC }}>{b.earned}</span>
            </CardRow>
          ))}
        </CardShell>
      )
    }
    if (c.tool === "list_events") {
      const rows: any[] = d.events || []
      if (!rows.length) return <CardShell key={i}><div style={{ padding: "13px 14px", fontSize: "12.5px", color: T2, lineHeight: 1.5 }}>{d.note || "No events right now."}</div></CardShell>
      return (
        <CardShell key={i} title={`${d.count} event${d.count === 1 ? "" : "s"} on Arc`}>
          {rows.map((e, r) => (
            <a key={r} href={e.link || "#"} {...(e.link ? { target: "_blank", rel: "nofollow ugc noopener noreferrer" } : {})}
               style={{ display: "flex", alignItems: "center", gap: "11px", padding: "11px 14px", textDecoration: "none", color: T1, borderTop: r === 0 ? "none" : `1px solid ${BDR}` }}>
              <EventThumb image={e.image} title={e.title} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
                  <span style={{ fontSize: "13px", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{e.title}</span>
                  {e.official && <span style={{ flexShrink: 0, fontFamily: MONO, fontSize: "8px", fontWeight: 700, padding: "1px 5px", borderRadius: "4px", color: "#8aaeff", background: "rgba(26,86,255,0.12)", border: "1px solid rgba(26,86,255,0.25)", textTransform: "uppercase", letterSpacing: "0.04em" }}>Arc House</span>}
                </div>
                <div style={{ fontSize: "10.5px", color: T3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{[e.ends && e.ends !== e.when ? `${e.when} → ${e.ends}` : (e.time ? `${e.when} · ${e.time}` : e.when), e.where, e.type].filter(Boolean).join(" · ") || (e.tagline || "")}</div>
              </div>
              {e.link && <span style={{ color: ARC, flexShrink: 0 }}>↗</span>}
            </a>
          ))}
        </CardShell>
      )
    }
    if (c.tool === "list_builders") {
      const rows: any[] = d.builders || []
      if (!rows.length) return <CardShell key={i}><div style={{ padding: "13px 14px", fontSize: "12.5px", color: T2, lineHeight: 1.5 }}>{d.note || "No builders yet."}</div></CardShell>
      return (
        <CardShell key={i} title={`${d.count} builder${d.count === 1 ? "" : "s"} on Arc`}>
          {rows.map((b, r) => (
            <CardRow key={r} href={b.profile} first={r === 0}>
              <span style={{ fontFamily: MONO, fontSize: "11px", color: T3, width: 14 }}>{b.rank}</span>
              <TokenAvatar name={b.name} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: "13px", fontWeight: 600, display: "flex", alignItems: "center", gap: "6px" }}>
                  <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{b.name}</span>
                  {b.verified && <span style={{ color: USDC, fontSize: "10px" }}>✓</span>}
                </div>
                <div style={{ fontSize: "10.5px", color: T3 }}>{b.projects} project{b.projects === 1 ? "" : "s"}</div>
              </div>
              <span style={{ fontFamily: MONO, fontSize: "11px", color: ARC, flexShrink: 0 }}>View →</span>
            </CardRow>
          ))}
        </CardShell>
      )
    }
    return null
  })
}

// Lens AI's decision, as a SLIM line under the project cards (not a duplicate
// card): who it paid for this answer + on-chain link, the trust tier it staked
// on, and the judgment calls it skipped (infra / own project / risk) — never the
// internal plumbing (budget, dedup, retries). The agency, without the clutter.
function renderPayout(p: PayoutTrace): React.ReactNode {
  const rows = [...p.paid, ...p.accrued]
  const judged = p.skipped.filter(s => /claimed a wallet|risk|own project|the chain/i.test(s.reason)).slice(0, 2)
  if (rows.length === 0 && judged.length === 0) return null
  return (
    <div style={{ marginTop: "10px", padding: "8px 12px", borderRadius: "10px", background: "rgba(0,184,122,0.05)", border: "1px solid rgba(0,184,122,0.16)" }}>
      {rows.map((b, i) => {
        const accruedRow = b.status === "accrued"
        return (
          <a key={`p${i}`} href={b.txHash ? `${ARC_EXPLORER_URL}/tx/${b.txHash}` : `/ecosystem/${b.slug}`} {...(b.txHash ? { target: "_blank", rel: "noopener noreferrer" } : {})}
             style={{ display: "flex", alignItems: "center", gap: "7px", textDecoration: "none", color: T1, padding: "3px 0", fontSize: "12px" }}>
            <span style={{ flexShrink: 0 }}>🪙</span>
            <span style={{ flex: 1, minWidth: 0, color: T2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              Lens AI {accruedRow ? "credited" : "paid"} <b style={{ color: T1 }}>{b.name}</b> for this
            </span>
            <TrustChip t={b.trust} />
            <span style={{ fontFamily: MONO, fontWeight: 700, color: accruedRow ? "#7aa0ff" : USDC, flexShrink: 0 }}>{b.amountUsd}</span>
            {b.txHash && <span style={{ color: ARC, flexShrink: 0 }}>↗</span>}
          </a>
        )
      })}
      {judged.map((s, i) => (
        <div key={`s${i}`} style={{ display: "flex", gap: "7px", padding: "3px 0", fontSize: "11.5px", color: T3, alignItems: "baseline" }}>
          <span style={{ opacity: 0.5, flexShrink: 0 }}>—</span>
          <span style={{ flex: 1, minWidth: 0 }}>skipped <b style={{ color: T2, fontWeight: 600 }}>{s.name}</b> · {s.reason}</span>
        </div>
      ))}
      <div style={{ fontFamily: MONO, fontSize: "9px", color: T3, marginTop: "4px", letterSpacing: "0.03em" }}>
        weighed {p.considered} source{p.considered === 1 ? "" : "s"} · staked by trust × contribution · {p.live ? "USDC on Arc mainnet, verifiable on-chain" : "simulation"}
      </div>
    </div>
  )
}

// Thumbs icon (rotated 180° for "down") + button style for answer ratings.
function ThumbIcon({ dir }: { dir: "up" | "down" }) {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: dir === "down" ? "rotate(180deg)" : undefined }}>
      <path d="M7 10v12" />
      <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" />
    </svg>
  )
}
const thumbBtn: React.CSSProperties = {
  background: "transparent", border: "none", color: T3, cursor: "pointer",
  padding: "2px 4px", display: "flex", alignItems: "center", borderRadius: "5px", transition: "color 0.12s",
}

// Route-aware suggestions.
function suggestions(pathname: string): string[] {
  if (pathname.startsWith("/dashboard/")) return [
    "How is my project doing this week?",
    "Draft an announcement for my latest milestone",
    "Walk me through onboarding my contract",
    "What should I do next to grow?",
  ]
  if (pathname.startsWith("/ecosystem/")) return [
    "Give me the elevator pitch for this project",
    "Is this project growing or shrinking?",
    "Show me chain proof of these numbers",
    "Who builds this and what have they shipped?",
  ]
  if (pathname.startsWith("/ecosystem")) return [
    "Top TVL on Arc right now",
    "Stablecoin DEXs ranked by volume",
    "Compare the top three protocols",
    "Who's growing fastest this week?",
  ]
  if (pathname.startsWith("/trials")) return [
    "Best trials I can finish today",
    "Highest USDC reward I qualify for",
    "How do I climb to Trusted rank?",
    "Trials from top-rated projects",
  ]
  if (pathname.startsWith("/admin")) return [
    "Which projects deserve to be featured this week?",
    "Who's the most promising new builder?",
    "Where is momentum on the platform right now?",
    "Draft outreach to a top new founder",
  ]
  return [
    "What's worth looking at on Arc right now?",
    "Show me the strongest stablecoin protocols",
    "Who's gained the most TVL this week?",
    "I'm new to Arc — where do I start?",
  ]
}

export default function ArcLensAI() {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [nudge, setNudge] = useState(false)
  const [compactViewport, setCompactViewport] = useState(false)
  const [turns, setTurns] = useState<Turn[]>([])
  const [input, setInput] = useState("")
  const [convId, setConvId] = useState<number | string | null>(null)
  const [face, setFace] = useState<LensState>("idle")
  const inputRef  = useRef<HTMLTextAreaElement>(null)
  const streamRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const media = window.matchMedia("(max-width: 600px)")
    const sync = () => setCompactViewport(media.matches)
    sync()
    media.addEventListener("change", sync)
    return () => media.removeEventListener("change", sync)
  }, [])

  // Drive the character off the live chat state: thinking while it works, a
  // green-eyed "paying" beat when it pays a builder, then back to calm.
  useEffect(() => {
    const last = turns[turns.length - 1]
    if (!last) { setFace("idle"); return }
    if (last.loading) { setFace("thinking"); return }
    if (last.face) {
      // Easter-egg reaction (spin, smug, …) — play it, then settle back.
      setFace(last.face as LensState)
      const id = setTimeout(() => setFace("idle"), 3200)
      return () => clearTimeout(id)
    }
    if (last.payout && last.payout.paid.length > 0) {
      setFace("paying")
      const id = setTimeout(() => setFace("idle"), 2800)
      return () => clearTimeout(id)
    }
    setFace("idle")
  }, [turns])

  // Persist the session so the conversation survives closing the panel,
  // navigating between pages, and full reloads — a real assistant remembers.
  // localStorage keeps it instant + private to the device; the server-side
  // conversationId is kept too so we can rehydrate from the DB later if needed.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(AI_STORE_KEY) || "null")
      // Expired by inactivity → discard and start fresh.
      if (saved && Date.now() - (saved.savedAt || 0) > AI_SESSION_TTL_MS) {
        localStorage.removeItem(AI_STORE_KEY); return
      }
      if (Array.isArray(saved?.turns)) {
        setTurns(saved.turns.filter((t: Turn) => t && t.answer != null).map((t: Turn) => ({ ...t, loading: false })))
      }
      if (saved?.convId != null) setConvId(saved.convId)
    } catch {}
  }, [])

  useEffect(() => {
    try {
      const settled = turns.filter(t => t.answer != null && !t.loading)
      if (settled.length === 0 && convId == null) { localStorage.removeItem(AI_STORE_KEY); return }
      localStorage.setItem(AI_STORE_KEY, JSON.stringify({ turns: settled, convId, savedAt: Date.now() }))
    } catch {}
  }, [turns, convId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setOpen(v => !v)
      }
      if (e.key === "Escape" && open) setOpen(false)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open])

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 80)
  }, [open])

  // Invitation — appears shortly after load, once per visit, until the person
  // closes it or opens Lens AI (then it rests for a week).
  useEffect(() => {
    try {
      if (sessionStorage.getItem(AI_NUDGE_KEY)) return // already shown this visit
      if (localStorage.getItem(AI_STORE_KEY)) return // returning, active user → no nag
      const seen = JSON.parse(localStorage.getItem(AI_NUDGE_KEY) || "null")
      if (seen && Date.now() - (seen.at || 0) < AI_NUDGE_REARM_MS) return
    } catch {}
    const t = setTimeout(() => setNudge(true), 1600)
    return () => clearTimeout(t)
  }, [])

  // Auto-retire the invitation if ignored. It comes back on the next visit;
  // only closing it or opening Lens AI rests it for a week.
  useEffect(() => {
    if (!nudge) return
    const t = setTimeout(() => {
      setNudge(false)
      try { sessionStorage.setItem(AI_NUDGE_KEY, "1") } catch {}
    }, 15000)
    return () => clearTimeout(t)
  }, [nudge])

  useEffect(() => {
    if (!streamRef.current) return
    streamRef.current.scrollTop = streamRef.current.scrollHeight
  }, [turns])

  const send = useCallback(async (text: string, opts?: { pay?: boolean }) => {
    const trimmed = text.trim()
    if (!trimmed) return
    const t0 = Date.now()
    setTurns(prev => [...prev, { query: trimmed, answer: null, loading: true }])
    setInput("")
    try {
      const thread: Msg[] = turns.flatMap(t => {
        const ms: Msg[] = [{ role: "user", content: t.query }]
        if (t.answer) ms.push({ role: "assistant", content: t.answer })
        return ms
      })
      thread.push({ role: "user", content: trimmed })
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        // After the free tier, a paid call carries an x402 payment proof. (Real
        // proof when Gateway is wired; "sim" exercises the flow today.)
        headers: { "Content-Type": "application/json", "x-arclens-device": deviceId(), ...(opts?.pay ? { "x-lens-pay": "sim" } : {}) },
        body: JSON.stringify({ messages: thread, route: pathname, conversationId: convId }),
      })
      // Non-OK → show the message. A 402 means "free tier spent" — surface a
      // one-tap pay-per-call to continue rather than a dead end.
      if (!res.ok) {
        const d = await res.json().catch(() => ({} as any))
        const msg = d?.error || (res.status === 429
          ? "You've reached today's free limit on Lens AI."
          : "Something went wrong — try again.")
        const pay = d?.code === "payment_required" ? { priceUsd: d.priceUsd || "$0.001" } : undefined
        setTurns(prev => prev.map((t, i) => i === prev.length - 1 ? { ...t, answer: msg, loading: false, ms: Date.now() - t0, pay } : t))
        return
      }
      if (!res.body) throw new Error("no stream")
      // Stream protocol: answer text, then \x1e + JSON trailer (id + context).
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buf = ""
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        const sep = buf.indexOf("\x1e")
        const soFar = sep >= 0 ? buf.slice(0, sep) : buf
        setTurns(prev => prev.map((t, i) => i === prev.length - 1 ? { ...t, answer: soFar, loading: soFar.length === 0 } : t))
      }
      const ms = Date.now() - t0
      const sep = buf.indexOf("\x1e")
      const answer = (sep >= 0 ? buf.slice(0, sep) : buf) || "Something went wrong — try again."
      let meta: ChatResponse | null = null
      if (sep >= 0) { try { meta = JSON.parse(buf.slice(sep + 1)) } catch {} }
      setTurns(prev => prev.map((t, i) => i === prev.length - 1 ? { ...t, answer, loading: false, ctx: meta?.context, cards: meta?.cards, payout: meta?.payout, face: meta?.face, ms } : t))
      if (meta?.conversationId != null) setConvId(meta.conversationId)
    } catch {
      setTurns(prev => prev.map((t, i) => i === prev.length - 1 ? { ...t, answer: "Network error — try again.", loading: false, ms: Date.now() - t0 } : t))
    }
  }, [turns, convId, pathname])

  // Global hook — any surface on the site can open Lens AI with context:
  //   window.dispatchEvent(new CustomEvent("arclens:ask", { detail: { prompt, send } }))
  // This is what lets Lens AI power the whole product: every page can hand it a
  // question. `send: true` asks immediately; otherwise it just pre-fills the box.
  useEffect(() => {
    const onAsk = (e: Event) => {
      const detail = (e as CustomEvent).detail || {}
      setOpen(true)
      setNudge(false)
      try { localStorage.setItem(AI_NUDGE_KEY, JSON.stringify({ at: Date.now() })) } catch {}
      if (detail.prompt) {
        if (detail.send) send(String(detail.prompt))
        else { setInput(String(detail.prompt)); setTimeout(() => inputRef.current?.focus(), 120) }
      }
    }
    window.addEventListener("arclens:ask", onAsk as EventListener)
    return () => window.removeEventListener("arclens:ask", onAsk as EventListener)
  }, [send])

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      send(input)
    }
  }

  function clearSession() {
    setTurns([])
    setConvId(null)
    try { localStorage.removeItem(AI_STORE_KEY) } catch {}
  }

  function markNudgeSeen() {
    try { localStorage.setItem(AI_NUDGE_KEY, JSON.stringify({ at: Date.now() })) } catch {}
  }
  function openPanel() {
    setOpen(true)
    setNudge(false)
    markNudgeSeen()
  }

  const rate = useCallback(async (idx: number, rating: "up" | "down", turn: Turn) => {
    setTurns(prev => prev.map((t, i) => i === idx ? { ...t, rating } : t))
    try {
      await fetch("/api/ai/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: convId, rating, question: turn.query, answer: turn.answer ?? "", route: pathname }),
      })
    } catch {}
  }, [convId, pathname])

  return (
    <>
      {/* ── FLOATING TRIGGER — themed pill, bottom-right ───────────────── */}
      {!open && (
        <button
          onClick={openPanel}
          aria-label="Open Lens AI"
          title="Ask Lens AI (⌘K)"
          style={{
            position: "fixed",
            right: compactViewport ? "12px" : "20px", bottom: compactViewport ? "12px" : "20px",
            zIndex: 45,
            height: "46px",
            width: compactViewport ? "46px" : undefined,
            padding: compactViewport ? "0" : "0 15px 0 8px",
            display: "flex", alignItems: "center", justifyContent: compactViewport ? "center" : undefined, gap: compactViewport ? 0 : "10px",
            background: SURF2,
            color: T1,
            border: `1px solid ${BDR}`,
            borderRadius: "999px",
            cursor: "pointer",
            fontFamily: SANS,
            fontSize: "13px", fontWeight: 600, letterSpacing: "-0.01em",
            boxShadow: "0 10px 28px rgba(0,0,0,0.32), 0 0 24px rgba(26,86,255,0.18)",
            transition: "transform 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease",
            animation: "alFadeUp 360ms cubic-bezier(0.22, 1, 0.36, 1)",
          }}
          onMouseEnter={e => {
            e.currentTarget.style.transform = "translateY(-2px)"
            e.currentTarget.style.borderColor = "rgba(26,86,255,0.45)"
            e.currentTarget.style.boxShadow = "0 14px 34px rgba(0,0,0,0.4), 0 0 30px rgba(26,86,255,0.30)"
          }}
          onMouseLeave={e => {
            e.currentTarget.style.transform = "none"
            e.currentTarget.style.borderColor = BDR
            e.currentTarget.style.boxShadow = "0 10px 28px rgba(0,0,0,0.32), 0 0 24px rgba(26,86,255,0.18)"
          }}>
          <span style={{ position: "relative", display: "flex", animation: "alAttn 9s 2.4s ease-in-out infinite" }}>
            <span style={{
              position: "absolute", inset: "-5px", borderRadius: "50%",
              background: "radial-gradient(circle, rgba(26,86,255,0.4) 0%, rgba(26,86,255,0) 70%)",
              animation: "alBreathe 3.4s ease-in-out infinite",
            }} />
            <LensFace state="idle" size={30} />
          </span>
          {!compactViewport && <span>Ask Lens AI</span>}
          {!compactViewport && <span style={{
            display: "inline-flex", alignItems: "center", justifyContent: "center",
            minWidth: "22px", height: "18px", padding: "0 5px",
            background: "rgba(127,127,127,0.12)",
            border: `1px solid ${BDR}`,
            borderRadius: "4px",
            fontSize: "10px", color: T2, fontFamily: MONO,
          }}>⌘K</span>}
        </button>
      )}

      {/* ── FIRST-VISIT INVITATION — coach-mark above the trigger ───────── */}
      {nudge && !open && !compactViewport && (
        <div
          onClick={openPanel}
          style={{
            position: "fixed", right: "20px", bottom: "78px", zIndex: 46,
            width: "272px", padding: "13px 14px",
            background: `radial-gradient(130% 100% at 100% 0%, rgba(59,107,255,0.18), transparent 62%), ${SURF2}`,
            border: "1px solid rgba(26,86,255,0.38)",
            borderRadius: "16px",
            boxShadow: "0 20px 48px rgba(0,0,0,0.5), 0 0 34px rgba(26,86,255,0.24)",
            cursor: "pointer", fontFamily: SANS,
            animation: "alNudgeIn 460ms cubic-bezier(0.22, 1, 0.36, 1)",
          }}>
          <button
            onClick={e => { e.stopPropagation(); setNudge(false); markNudgeSeen() }}
            aria-label="Dismiss"
            style={{
              position: "absolute", top: "7px", right: "8px",
              width: "18px", height: "18px",
              background: "transparent", border: "none", color: T3,
              fontSize: "12px", cursor: "pointer", lineHeight: 1,
              display: "flex", alignItems: "center", justifyContent: "center",
            }}>✕</button>
          <div style={{ display: "flex", gap: "11px", alignItems: "flex-start" }}>
            <span style={{ flexShrink: 0, marginTop: "1px" }}><LensFace state="idle" size={28} /></span>
            <div style={{ flex: 1, minWidth: 0, paddingRight: "6px" }}>
              <div style={{ fontSize: "13.5px", fontWeight: 700, color: T1, letterSpacing: "-0.01em" }}>Meet Lens AI</div>
              <div style={{ fontSize: "12px", color: T2, lineHeight: 1.5, marginTop: "3px" }}>
                Ask me anything about Arc — and I&apos;ll <span style={{ color: USDC, fontWeight: 600 }}>pay the builder</span> whose work answers you.
              </div>
              <div style={{ fontFamily: MONO, fontSize: "10px", color: ARC, fontWeight: 600, marginTop: "9px", letterSpacing: "0.02em" }}>Try it →</div>
            </div>
          </div>
          <span style={{
            position: "absolute", right: "30px", bottom: "-6px",
            width: "12px", height: "12px", background: SURF2,
            borderRight: "1px solid rgba(26,86,255,0.38)",
            borderBottom: "1px solid rgba(26,86,255,0.38)",
            transform: "rotate(45deg)",
          }} />
        </div>
      )}

      {/* ── BACKDROP ───────────────────────────────────────────────────── */}
      {open && (
        <div
          onClick={() => setOpen(false)}
          style={{
            position: "fixed", inset: 0, zIndex: 49,
            background: "rgba(4,6,13,0.55)",
            backdropFilter: "blur(7px)",
            animation: "alFadeIn 200ms ease",
          }}
        />
      )}

      {/* ── PANEL — slide-in from right ────────────────────────────────── */}
      {open && (
        <div style={{
          position: "fixed", zIndex: 50,
          right: "16px", top: "16px", bottom: "16px",
          width: "min(460px, calc(100vw - 32px))",
          background: `radial-gradient(130% 45% at 100% 0%, rgba(59,107,255,0.13), transparent 60%), ${SURF}`,
          border: `1px solid ${BDR}`, borderRadius: "24px",
          display: "flex", flexDirection: "column", overflow: "hidden",
          boxShadow: "0 32px 80px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.06)",
          fontFamily: SANS,
          color: T1,
          animation: "alPanelIn 320ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}>

          {/* HEADER — Arc·Lens wordmark + live dot */}
          <div style={{
            padding: "14px 18px",
            borderBottom: `1px solid ${BDR}`,
            display: "flex", alignItems: "center", gap: "12px",
          }}>
            <LensFace state={face} size={34} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <Wordmark size={14} />
                <span style={{
                  width: "6px", height: "6px", borderRadius: "50%",
                  background: USDC,
                  boxShadow: `0 0 6px rgba(0,184,122,0.7)`,
                  animation: "alLive 2.2s ease-in-out infinite",
                }} />
              </div>
              <div style={{ fontFamily: MONO, fontSize: "10px", color: T3, marginTop: "3px", letterSpacing: "0.02em" }}>
                live from the chain · {pathname}
              </div>
            </div>
            {turns.length > 0 && (
              <button onClick={clearSession} title="New conversation"
                style={{
                  height: "26px", padding: "0 10px",
                  background: "transparent", border: `1px solid ${BDR}`, borderRadius: "6px",
                  color: T2, fontFamily: MONO, fontSize: "10px", cursor: "pointer",
                }}>
                New
              </button>
            )}
            <button onClick={() => setOpen(false)} title="Close (Esc)"
              style={{
                height: "26px", width: "26px",
                background: "transparent", border: `1px solid ${BDR}`, borderRadius: "6px",
                color: T2, fontSize: "12px", cursor: "pointer",
                display: "flex", alignItems: "center", justifyContent: "center",
              }}>
              ✕
            </button>
          </div>

          {/* BODY */}
          <div ref={streamRef} style={{
            flex: 1, overflowY: "auto",
            padding: "18px 20px",
            display: "flex", flexDirection: "column", gap: "18px",
          }}>
            {turns.length === 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                <div style={{ fontSize: "18px", fontWeight: 700, color: T1, letterSpacing: "-0.02em", lineHeight: 1.3 }}>
                  What&apos;s moving on Arc today?
                </div>
                <div style={{ fontSize: "13px", color: T2, lineHeight: 1.65 }}>
                  I read the chain. I know every project on Arc — what they hold,
                  what they earn, who built them. Every number is fetched live;
                  I&apos;ll say &quot;I don&apos;t know&quot; before I&apos;d ever guess.
                </div>

                <div style={{ fontFamily: MONO, fontSize: "10px", color: T3, letterSpacing: "0.12em", textTransform: "uppercase", marginTop: "8px" }}>
                  Try asking
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  {suggestions(pathname || "/").map((q, i) => (
                    <button key={i} onClick={() => send(q)}
                      style={{
                        display: "flex", alignItems: "center", gap: "10px",
                        textAlign: "left",
                        padding: "11px 13px",
                        background: SURF2,
                        border: `1px solid ${BDR}`,
                        borderRadius: "10px",
                        color: T1,
                        fontFamily: SANS, fontSize: "13px",
                        cursor: "pointer",
                        transition: "border-color 0.14s, transform 0.14s, background 0.14s",
                        animation: `alPromptIn 320ms ${i * 55}ms backwards cubic-bezier(0.22, 1, 0.36, 1)`,
                      }}
                      onMouseEnter={e => {
                        e.currentTarget.style.borderColor = "rgba(26,86,255,0.45)"
                        e.currentTarget.style.transform = "translateX(2px)"
                      }}
                      onMouseLeave={e => {
                        e.currentTarget.style.borderColor = BDR
                        e.currentTarget.style.transform = "none"
                      }}>
                      <span style={{ color: ARC, fontWeight: 700, flexShrink: 0 }}>›</span>
                      <span style={{ flex: 1 }}>{q}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {turns.map((t, i) => (
                  <div key={i} style={{ animation: "alTurnIn 280ms cubic-bezier(0.22, 1, 0.36, 1)" }}>
                    {/* Query bubble — arc-tinted, right-aligned */}
                    <div style={{
                      alignSelf: "flex-end",
                      marginLeft: "auto",
                      maxWidth: "88%",
                      width: "fit-content",
                      padding: "9px 13px",
                      background: "rgba(26,86,255,0.12)",
                      border: "1px solid rgba(26,86,255,0.28)",
                      borderRadius: "12px 12px 4px 12px",
                      fontSize: "13px", color: T1, lineHeight: 1.5,
                      whiteSpace: "pre-wrap",
                      marginBottom: "12px",
                    }}>
                      {t.query}
                    </div>
                    {/* Answer */}
                    <div style={{ display: "flex", gap: "10px" }}>
                      <LensFace state="idle" size={26} />
                      <div style={{ flex: 1, minWidth: 0, fontSize: "13px", lineHeight: 1.65, color: T1, paddingTop: "1px" }}>
                        {t.loading ? (
                          <div style={{ display: "flex", gap: "5px", padding: "6px 0" }}>
                            {[0, 1, 2].map(d => (
                              <span key={d} style={{
                                width: "6px", height: "6px", borderRadius: "50%",
                                background: ARC,
                                animation: `alDot 1.3s ease-in-out infinite`,
                                animationDelay: `${d * 0.15}s`,
                              }} />
                            ))}
                          </div>
                        ) : t.answer ? (
                          <>
                            {renderAnswer(t.answer)}
                            {t.cards && t.cards.length > 0 && renderCards(t.cards)}
                            {t.payout && (t.payout.paid.length > 0 || t.payout.accrued.length > 0) && renderPayout(t.payout)}
                            {t.pay && (
                              <div style={{ marginTop: "12px", display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                                <button onClick={() => send(t.query, { pay: true })}
                                  style={{ display: "inline-flex", alignItems: "center", gap: "7px", background: `linear-gradient(135deg, ${ARC}, #4a78ff)`, color: "#fff", border: "none", borderRadius: "999px", padding: "9px 16px", fontFamily: SANS, fontSize: "12.5px", fontWeight: 700, cursor: "pointer", boxShadow: "0 6px 18px rgba(26,86,255,0.4)" }}>
                                  Continue — pay {t.pay.priceUsd}
                                </button>
                                <span style={{ fontFamily: MONO, fontSize: "9.5px", color: T3 }}>per question · funds the builders</span>
                              </div>
                            )}
                            <div style={{ marginTop: "10px", display: "flex", alignItems: "center", gap: "10px" }}>
                              {t.ctx?.llm && t.ctx.llm !== "stub" && (
                                <span style={{ fontFamily: MONO, fontSize: "9.5px", color: T3, letterSpacing: "0.04em", display: "flex", alignItems: "center", gap: "6px" }}>
                                  <span style={{ width: 5, height: 5, borderRadius: "50%", background: USDC, boxShadow: `0 0 5px ${USDC}` }} />
                                  grounded in live Arc data
                                </span>
                              )}
                              <span style={{ flex: 1 }} />
                              {t.rating ? (
                                <span style={{ fontFamily: MONO, fontSize: "9.5px", color: T3 }}>thanks ✓</span>
                              ) : (
                                <>
                                  <button onClick={() => rate(i, "up", t)} title="Helpful"
                                    style={thumbBtn}
                                    onMouseEnter={e => (e.currentTarget.style.color = USDC)}
                                    onMouseLeave={e => (e.currentTarget.style.color = T3)}>
                                    <ThumbIcon dir="up" />
                                  </button>
                                  <button onClick={() => rate(i, "down", t)} title="Not helpful"
                                    style={thumbBtn}
                                    onMouseEnter={e => (e.currentTarget.style.color = "#ff5a6e")}
                                    onMouseLeave={e => (e.currentTarget.style.color = T3)}>
                                    <ThumbIcon dir="down" />
                                  </button>
                                </>
                              )}
                            </div>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>

          {/* INPUT */}
          <div style={{ padding: "12px 16px 14px", borderTop: `1px solid ${BDR}` }}>
            <div style={{
              display: "flex", alignItems: "flex-end", gap: "8px",
              background: SURF2,
              border: `1px solid ${BDR}`,
              borderRadius: "12px",
              padding: "8px 10px 8px 12px",
            }}>
              <textarea
                ref={inputRef}
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder="Ask about Arc, USDC, any project…"
                rows={1}
                style={{
                  flex: 1, resize: "none",
                  background: "transparent", border: "none", outline: "none",
                  color: T1, fontSize: "13px", fontFamily: SANS, lineHeight: 1.6,
                  padding: "3px 0", maxHeight: "140px", caretColor: ARC,
                }}
              />
              <button onClick={() => send(input)} disabled={!input.trim()}
                style={{
                  height: "30px", padding: "0 14px",
                  background: input.trim()
                    ? `linear-gradient(135deg, ${ARC} 0%, #4a78ff 100%)`
                    : "rgba(26,86,255,0.2)",
                  color: "#fff", border: "none", borderRadius: "8px",
                  fontFamily: SANS, fontSize: "12px", fontWeight: 600,
                  cursor: input.trim() ? "pointer" : "not-allowed",
                  flexShrink: 0,
                  boxShadow: input.trim() ? "0 3px 10px rgba(26,86,255,0.35)" : "none",
                  transition: "box-shadow 0.15s, transform 0.15s",
                }}
                onMouseEnter={e => { if (input.trim()) e.currentTarget.style.transform = "translateY(-1px)" }}
                onMouseLeave={e => { e.currentTarget.style.transform = "none" }}>
                Send
              </button>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: "7px", fontFamily: MONO, fontSize: "9.5px", color: T3, letterSpacing: "0.03em" }}>
              <span>Enter to send · Shift+Enter for newline</span>
              <span>⌘K to toggle</span>
            </div>
          </div>
        </div>
      )}

      <style>{`
        @keyframes alFadeUp  { 0% { opacity: 0; transform: translateY(8px); } 100% { opacity: 1; transform: translateY(0); } }
        @keyframes alFadeIn  { 0% { opacity: 0; } 100% { opacity: 1; } }
        @keyframes alBreathe { 0%, 100% { opacity: 0.4; transform: scale(1); } 50% { opacity: 0.85; transform: scale(1.18); } }
        @keyframes alLive    { 0%, 100% { opacity: 0.6; } 50% { opacity: 1; } }
        @keyframes alPanelIn { 0% { transform: translateX(28px) scale(0.98); opacity: 0; } 100% { transform: translateX(0) scale(1); opacity: 1; } }
        @keyframes alPromptIn{ 0% { opacity: 0; transform: translateX(6px); } 100% { opacity: 1; transform: translateX(0); } }
        @keyframes alTurnIn  { 0% { opacity: 0; transform: translateY(4px); } 100% { opacity: 1; transform: translateY(0); } }
        @keyframes alDot     { 0%, 80%, 100% { opacity: 0.25; transform: translateY(0); } 40% { opacity: 1; transform: translateY(-2px); } }
        @keyframes alNudgeIn { 0% { opacity: 0; transform: translateY(10px) scale(0.96); } 100% { opacity: 1; transform: translateY(0) scale(1); } }
        @keyframes alAttn    { 0%, 86%, 100% { transform: translateY(0) rotate(0deg); } 90% { transform: translateY(-3px) rotate(-2deg); } 95% { transform: translateY(0) rotate(1.5deg); } }
        @media (prefers-reduced-motion: reduce) {
          [style*="alAttn"], [style*="alBreathe"] { animation: none !important; }
        }
      `}</style>
    </>
  )
}
