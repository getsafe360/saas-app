"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft, Loader2, AlertTriangle, AlertCircle, Info,
  Sparkles, ChevronDown, ChevronUp, FileText, CheckCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { TokenUsageBar } from "@/components/ui/TokenUsageBar";
import { SeoGeoChecks } from "./SeoGeoChecks";
import { SharePreview } from "./SharePreview";
import { MetaDrafts } from "./MetaDrafts";
import { CoverageAudit } from "./CoverageAudit";
import { PageJsonldCard } from "./PageJsonldCard";
import { ImageAltCard } from "./ImageAltCard";
import { LinkCheckCard } from "./LinkCheckCard";
import { OrphanPagesCard } from "./OrphanPagesCard";
import { SearchVisibilityCard } from "./SearchVisibilityCard";
import { AttachmentPagesCard } from "./AttachmentPagesCard";
import { ArchiveNoindexCard } from "./ArchiveNoindexCard";
import { IndexNowCard } from "./IndexNowCard";
import { PageCardsCard } from "./PageCardsCard";
import { ThinTermsCard } from "./ThinTermsCard";
import { BrandProfilesCard } from "./BrandProfilesCard";
import { AiVisibilityPanel } from "./AiVisibilityPanel";
import { SEOFixerPanel } from "./SEOFixerPanel";
import { AGENT_NAME } from "@/lib/ai/constants";
import { AnalysisWaitingRotator } from "@/components/ui/AnalysisWaitingRotator";
import type { SeoFinding, SeoMasterScore, SeoSection } from "@/lib/db/schema/ai/analysis";
import type { ConnectionStatus } from "@/components/site-cockpit/cards/wordpress/types";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface StreamEvent { type: string; [key: string]: unknown; }
interface JobStarted {
  type: "job_started"; jobId: string; siteUrl: string;
  userName?: string; tier: string; modelLabel: string; estimatedTokenCost: number;
}
interface DoneEvent {
  type: "done"; jobId: string; totalFindings: number;
  totalTokensUsed: number; tokensRemaining: number;
}

export interface SEOAnalysisPageProps {
  siteId: string;
  siteUrl: string;
  locale: string;
  autoStart?: boolean;
  tokensIncluded?: number;
  tokensUsedThisMonth?: number;
  /** Controlled by plan: agent/agency/business users see only a minimal bar, no raw counts */
  showTokenCost?: boolean;
  connectionStatus?: ConnectionStatus;
  cmsType?: string;
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const SECTIONS: Record<SeoSection, { label: string; description: string; maxScore: number }> = {
  "technical-seo": { label: "Technical SEO", description: "Indexability, canonicals, HTTPS, sitemap, URL structure, on-page signals, mobile & Core Web Vitals", maxScore: 100 },
  "content-eeat": { label: "Content & E-E-A-T", description: "Content quality, E-E-A-T signals, structured data (Organization, FAQ, Product, Article…)", maxScore: 25 },
  "ai-seo": { label: "AI SEO", description: "AI-readable structure, summarizability, entity density, fact consistency", maxScore: 30 },
  geo: { label: "GEO", description: "Generative Engine Optimization — visibility in Gemini, ChatGPT, Perplexity, Claude", maxScore: 30 },
  aeo: { label: "AEO", description: "Answer Engine Optimization — Q&A depth, conversational queries, voice-friendly content", maxScore: 25 },
  "author-seo": { label: "Author SEO", description: "Author identity markup, expertise verification, authority & trust signals", maxScore: 25 },
  "ai-analytics": { label: "AI Analytics & Citations", description: "Measured separately: see AI visibility above, where Claude is asked your customers' questions", maxScore: 25 },
  "llms-txt": { label: "llms.txt", description: "LLM crawler permissions — presence, model-specific rules, attribution requirements", maxScore: 25 },
};

const CATEGORY_BENEFITS: Record<SeoSection, string> = {
  "technical-seo": "The crawl, speed & mobile foundation that every other ranking signal depends on",
  "content-eeat":  "Prove expertise, authority & trust to algorithms — and to readers",
  "ai-seo":        "Structure content so AI models can read, summarise, and cite it accurately",
  geo:             "Get surfaced in ChatGPT, Gemini & Perplexity where your audience already searches",
  aeo:             "Win the answer box and voice results for your most valuable queries",
  "author-seo":    "Attach verifiable human expertise to your content — a growing ranking signal",
  "ai-analytics":  "Track your brand's mention share and citation frequency across AI search engines",
  "llms-txt":      "Control what LLM crawlers can access, cite, and attribute on your behalf",
};

const TAB_GROUPS = [
  { id: "technical",     label: "Technical & Content", sections: ["technical-seo", "content-eeat"] as SeoSection[] },
  { id: "ai-visibility", label: "AI Visibility",        sections: ["ai-seo", "geo", "aeo"] as SeoSection[] },
  { id: "authority",     label: "Authority",            sections: ["author-seo", "ai-analytics"] as SeoSection[] },
];
const PINNED_SECTION: SeoSection = "llms-txt";

type Severity = "critical" | "high" | "medium" | "low";
const SEVERITY_CONFIG: Record<Severity, { label: string; color: string; bg: string; border: string; icon: typeof AlertCircle }> = {
  critical: { label: "Critical", color: "text-red-400",    bg: "bg-red-400/10",    border: "border-red-400/30",    icon: AlertCircle },
  high:     { label: "High",     color: "text-orange-400", bg: "bg-orange-400/10", border: "border-orange-400/30", icon: AlertTriangle },
  medium:   { label: "Medium",   color: "text-amber-400",  bg: "bg-amber-400/10",  border: "border-amber-400/30",  icon: AlertTriangle },
  low:      { label: "Low",      color: "text-blue-400",   bg: "bg-blue-400/10",   border: "border-blue-400/30",   icon: Info },
};

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function fmtTokens(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return `${n}`;
}

function SeverityBadge({ severity, passed }: { severity: Severity; passed?: boolean }) {
  if (passed) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold border border-green-500/30 bg-green-500/10 text-green-400">
        ✓ Good
      </span>
    );
  }
  const cfg = SEVERITY_CONFIG[severity] ?? SEVERITY_CONFIG.low;
  const Icon = cfg.icon;
  return (
    <span className={cn("inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold border", cfg.bg, cfg.border, cfg.color)}>
      <Icon className="h-3 w-3" />
      {cfg.label}
    </span>
  );
}

function ScorePips({ score }: { score: number }) {
  return (
    <span className="inline-flex gap-0.5">
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className={cn("h-2 w-2 rounded-full", i <= score ? "bg-[var(--category-seo)]" : "bg-white/10")} />
      ))}
    </span>
  );
}

function CircularScore({ score }: { score: number }) {
  const r = 48;
  const circ = 2 * Math.PI * r;
  const dash = (Math.min(100, Math.max(0, score)) / 100) * circ;
  const color = score >= 80 ? "#4ade80" : score >= 60 ? "#fbbf24" : score >= 40 ? "#f97316" : "#f87171";
  return (
    <svg width="120" height="120" viewBox="0 0 120 120" className="flex-shrink-0">
      <circle cx="60" cy="60" r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="9" />
      <circle cx="60" cy="60" r={r} fill="none" stroke={color} strokeWidth="9"
        strokeDasharray={`${dash} ${circ}`} strokeLinecap="round"
        transform="rotate(-90 60 60)" style={{ transition: "stroke-dasharray 0.8s ease" }} />
      <text x="60" y="60" textAnchor="middle" dy="0.35em" fontSize="26" fontWeight="700" fill="white">{score}</text>
    </svg>
  );
}

function IntroBlock({
  userName,
  domain,
  streaming,
}: {
  userName?: string;
  domain: string;
  streaming: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="text-sm font-semibold text-white">
          {userName ? `${userName},` : streaming ? "Hang tight —" : "Your audit is ready —"}{" "}
          {streaming ? (
            <span className="text-white/60">
              Sparky is auditing <span className="text-white">{domain}</span> across 8 dimensions…
            </span>
          ) : (
            <span className="text-white/60">
              full-spectrum SEO audit for <span className="text-white">{domain}</span> complete.
            </span>
          )}
        </p>
        <p className="text-xs text-white/40 leading-relaxed max-w-2xl">
          {streaming
            ? "Findings are streaming live across Technical SEO, Content & E-E-A-T, AI SEO, GEO, AEO, Author SEO, AI Analytics, and llms.txt. Tick issues as they surface to build your repair queue."
            : "Eight dimensions audited — from crawl fundamentals to AI citation tracking. Tick the issues you want Sparky to fix, then let the AI do the rest."}
        </p>
      </div>

      {!streaming && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {(Object.entries(SECTIONS) as [SeoSection, { label: string }][]).map(([key, { label }]) => (
            <div key={key} className="rounded-lg border border-white/6 bg-white/[0.03] px-3 py-2.5 space-y-0.5">
              <p className="text-[11px] font-semibold text-white/80">{label}</p>
              <p className="text-[10px] text-white/35 leading-snug">{CATEGORY_BENEFITS[key]}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function MasterScoreHero({ score, streaming }: { score: SeoMasterScore | null; streaming: boolean }) {
  const SUB: Array<{ key: keyof SeoMasterScore; label: string; max: number }> = [
    { key: "technicalSeo", label: "Technical SEO", max: 100 },
    { key: "contentEeat",  label: "Content & E-E-A-T", max: 25 },
    { key: "aiSeo",        label: "AI SEO", max: 30 },
    { key: "geo",          label: "GEO", max: 30 },
    { key: "aeo",          label: "AEO", max: 25 },
    { key: "authorSeo",    label: "Author SEO", max: 25 },
    { key: "aiAnalytics",  label: "AI Analytics & Citations", max: 25 },
    { key: "llmsTxt",      label: "llms.txt", max: 25 },
  ];

  return (
    <div className="rounded-2xl border p-5 space-y-4 relative overflow-hidden"
      style={{ borderColor: "oklch(from var(--category-seo) l c h / 0.2)", background: "oklch(from var(--category-seo) l c h / 0.06)" }}>

      {/* Pulsing glow overlay while streaming */}
      {streaming && (
        <div className="absolute inset-0 rounded-2xl animate-pulse pointer-events-none -z-10"
          style={{ background: "oklch(from var(--category-seo) l c h / 0.07)" }} />
      )}

      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-5">
        {score ? <CircularScore score={score.master} /> : (
          <div className="h-[120px] w-[120px] rounded-full bg-white/5 animate-pulse flex-shrink-0" />
        )}
        <div className="flex-1 space-y-1">
          <p className="text-xs uppercase tracking-widest text-white/40">AI-SEO Master Score</p>
          {score ? (
            <>
              <p className="text-3xl font-bold text-white">{score.master}<span className="text-base text-white/40 font-normal"> / 100</span></p>
              <p className="text-xs text-white/40">{fmtTokens(score.totalTokensUsed)} tokens used</p>
            </>
          ) : (
            <div className="space-y-2">
              <div className="h-8 w-28 rounded bg-white/8 animate-pulse" />
              <div className="h-3 w-40 rounded bg-white/5 animate-pulse" />
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-3">
        {SUB.map(({ key, label, max }) => {
          const val = score ? (score[key] as number) : null;
          const pct = val !== null ? (val / max) * 100 : 0;
          return (
            <div key={key} className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-white/50">{label}</span>
                {key === "aiAnalytics" && score
                  ? <span className="text-white/40">not measured yet</span>
                  : val !== null
                  ? <span className="text-white/80 font-medium">{val}/{max}</span>
                  : <span className="w-10 h-3 rounded bg-white/8 animate-pulse inline-block" />}
              </div>
              <div className="h-1 rounded-full bg-white/10 overflow-hidden">
                <div className="h-full rounded-full transition-all duration-700"
                  style={{ width: `${pct}%`, background: "var(--category-seo)" }} />
              </div>
            </div>
          );
        })}
      </div>

      {streaming && (
        <p className="text-xs text-white/30 flex items-center gap-1.5">
          <Loader2 className="h-3 w-3 animate-spin" />
          Score will update when analysis completes —{" "}
          <AnalysisWaitingRotator className="italic" withColor />
        </p>
      )}
    </div>
  );
}

function FindingCard({ finding, checked, onToggle }: { finding: SeoFinding; checked: boolean; onToggle: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const severity = (finding.severity ?? "low") as Severity;
  const isPassed = finding.passed === true;

  return (
    <div className={cn(
      "rounded-xl border p-4 space-y-3 transition-all duration-200",
      isPassed ? "border-green-500/20 bg-green-500/5 opacity-80"
        : checked ? "border-[var(--category-seo)]/50 bg-[var(--category-seo)]/5"
        : "border-white/8 bg-white/3",
    )}>
      <div className="flex items-start gap-3">
        {!isPassed ? (
          <button onClick={onToggle}
            className="mt-0.5 flex-shrink-0 h-4 w-4 rounded border border-white/20 flex items-center justify-center transition-colors"
            style={checked ? { background: "var(--category-seo)", borderColor: "var(--category-seo)" } : {}}
            aria-label={checked ? "Remove from repair queue" : "Add to repair queue"}>
            {checked && <span className="text-[10px] font-bold text-white leading-none">✓</span>}
          </button>
        ) : <div className="mt-0.5 flex-shrink-0 h-4 w-4" />}

        <div className="flex-1 min-w-0 space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            <SeverityBadge severity={severity} passed={isPassed} />
            <ScorePips score={finding.score ?? 0} />
            {finding.basis === "measured" && (
              <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded border border-emerald-400/30 text-emerald-300"
                title="A measured check of your site, not an AI opinion">Measured</span>
            )}
            {finding.basis === "estimated" && (
              <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded border border-sky-400/30 text-sky-300"
                title="Claude's judgement of the page text quoted below">AI estimate</span>
            )}
          </div>
          <p className="text-sm font-semibold text-white leading-snug">{finding.title}</p>
        </div>
      </div>

      <p className="text-xs leading-relaxed text-white/55 pl-7">{finding.impact}</p>
      {finding.automatedFix?.evidence && (
        <p className="text-[11px] leading-relaxed text-white/40 pl-7 break-words">
          Based on {finding.automatedFix.evidence}
        </p>
      )}

      {finding.automatedFix && !isPassed && (
        <div className="pl-7">
          <button className="flex items-center gap-1.5 text-xs text-[var(--category-seo)] hover:opacity-80 transition-opacity"
            onClick={() => setExpanded(v => !v)}>
            {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            {expanded ? "Hide fix" : "Show fix"}
            <span className="text-white/30 capitalize">· {finding.automatedFix.effort} effort</span>
          </button>
          {expanded && (
            <div className="mt-2 space-y-2">
              <p className="text-xs text-white/70">{finding.automatedFix.description}</p>
              {finding.automatedFix.snippet && (
                <pre className="rounded-lg bg-black/40 border border-white/8 p-3 text-xs text-green-300 overflow-x-auto whitespace-pre-wrap leading-relaxed">
                  {finding.automatedFix.snippet}
                </pre>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function BulkSelectBar({ findings, checkedIds, onBulkToggle }: {
  findings: SeoFinding[];
  checkedIds: Set<string>;
  onBulkToggle: (ids: string[], allChecked: boolean) => void;
}) {
  const severities: Severity[] = ["critical", "high", "medium", "low"];
  const hasAny = severities.some(sev => findings.some(f => f.severity === sev && !f.passed));
  if (!hasAny) return null;

  return (
    <div className="flex flex-wrap items-center gap-2 pb-1">
      <span className="text-xs text-white/40">Select:</span>
      {severities.map(sev => {
        const group = findings.filter(f => f.severity === sev && !f.passed);
        if (group.length === 0) return null;
        const allChecked = group.every(f => checkedIds.has(f.id));
        const cfg = SEVERITY_CONFIG[sev];
        return (
          <button key={sev}
            onClick={() => onBulkToggle(group.map(f => f.id), allChecked)}
            className={cn("text-xs px-2.5 py-1 rounded-lg border font-medium transition-opacity hover:opacity-80 cursor-pointer", cfg.bg, cfg.border, cfg.color)}>
            {allChecked ? "− " : "+ "}{cfg.label} ({group.length})
          </button>
        );
      })}
    </div>
  );
}

function SectionGroup({ section, findings, checkedIds, onToggle, loading }: {
  section: SeoSection; findings: SeoFinding[];
  checkedIds: Set<string>; onToggle: (id: string) => void; loading: boolean;
}) {
  const cfg = SECTIONS[section];
  const critCount = findings.filter(f => f.severity === "critical" && !f.passed).length;
  const highCount = findings.filter(f => f.severity === "high" && !f.passed).length;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <div className="h-px flex-1 bg-white/8" />
        <div className="flex items-center gap-2 text-xs text-white/40 font-semibold uppercase tracking-wider whitespace-nowrap">
          {cfg.label}
          {findings.length > 0 && <span className="normal-case font-normal">({findings.length})</span>}
          {critCount > 0 && <span className="text-red-400 normal-case">{critCount} critical</span>}
          {highCount > 0 && <span className="text-orange-400 normal-case">{highCount} high</span>}
        </div>
        <div className="h-px flex-1 bg-white/8" />
      </div>
      {findings.length === 0 && loading && section !== "ai-analytics" ? (
        <div className="space-y-2">
          {[1, 2, 3].map(i => <div key={i} className="h-16 rounded-xl bg-white/4 animate-pulse" />)}
        </div>
      ) : findings.length === 0 && section === "ai-analytics" ? (
        <p className="text-xs text-white/40">{cfg.description}.</p>
      ) : (
        findings.map(f => (
          <FindingCard key={f.id} finding={f} checked={checkedIds.has(f.id)} onToggle={() => onToggle(f.id)} />
        ))
      )}
    </div>
  );
}

function LlmsTxtCard({ findings, checkedIds, onToggle, loading }: {
  findings: SeoFinding[]; checkedIds: Set<string>;
  onToggle: (id: string) => void; loading: boolean;
}) {
  return (
    <div className="rounded-2xl border overflow-hidden"
      style={{ borderColor: "oklch(from var(--category-seo) l c h / 0.15)", background: "oklch(from var(--category-seo) l c h / 0.05)" }}>
      <div className="flex items-center gap-3 px-5 py-4 border-b border-white/8">
        <FileText className="h-4 w-4 flex-shrink-0" style={{ color: "var(--category-seo)" }} />
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-bold text-white">llms.txt</h3>
          <p className="text-xs text-white/40 truncate">{SECTIONS["llms-txt"].description}</p>
        </div>
        <span className="text-xs text-white/30 flex-shrink-0">{findings.length} findings</span>
      </div>
      <div className="px-5 py-4 space-y-3">
        {findings.length === 0 && loading ? (
          <div className="space-y-2">
            {[1, 2, 3].map(i => <div key={i} className="h-16 rounded-xl bg-white/4 animate-pulse" />)}
          </div>
        ) : findings.length === 0 && !loading ? (
          <p className="text-xs text-white/30 py-2">No findings — analysis pending or no data available.</p>
        ) : (
          findings.map(f => (
            <FindingCard key={f.id} finding={f} checked={checkedIds.has(f.id)} onToggle={() => onToggle(f.id)} />
          ))
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function SEOAnalysisPage({
  siteId, siteUrl, locale, autoStart = false,
  tokensIncluded: tokensIncludedProp,
  tokensUsedThisMonth: tokensUsedProp,
  showTokenCost = true,
  connectionStatus,
  cmsType,
}: SEOAnalysisPageProps) {
  const [streaming, setStreaming] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [jobMeta, setJobMeta] = useState<JobStarted | null>(null);
  const [findings, setFindings] = useState<SeoFinding[]>([]);
  const [masterScore, setMasterScore] = useState<SeoMasterScore | null>(null);
  const [doneEvent, setDoneEvent] = useState<DoneEvent | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [queueSaving, setQueueSaving] = useState(false);
  const [fixerOpen, setFixerOpen] = useState(false);
  // Whether the initial "load existing analysis" fetch is still in flight.
  const [loadingExisting, setLoadingExisting] = useState(true);
  // Token balance is always provided by the server page (pre-analysis snapshot),
  // so there is no client-side fetch that could race with the stream.
  const tokenBalance = {
    tokensIncluded: tokensIncludedProp ?? 5000,
    tokensUsedThisMonth: tokensUsedProp ?? 0,
  };

  const abortRef = useRef<AbortController | null>(null);
  const hasStarted = useRef(false);

  // On mount: fetch the latest completed analysis so the user sees persisted
  // results immediately rather than triggering an expensive re-run.
  useEffect(() => {
    async function loadExisting() {
      try {
        const res = await fetch(`/api/sites/${siteId}/seo-analysis/latest`);
        if (!res.ok) return;
        const data = await res.json() as {
          found: boolean;
          jobId?: string;
          siteUrl?: string;
          masterScore?: SeoMasterScore;
          findings?: SeoFinding[];
          totalFindings?: number;
          totalTokensUsed?: number;
          modelLabel?: string;
        };
        if (data.found && data.jobId) {
          setFindings(data.findings ?? []);
          if (data.masterScore) setMasterScore(data.masterScore);
          setJobMeta({
            type: "job_started",
            jobId: data.jobId,
            siteUrl: data.siteUrl ?? siteUrl,
            tier: "saved",
            modelLabel: data.modelLabel ?? "AI",
            estimatedTokenCost: 0,
          });
          setDoneEvent({
            type: "done",
            jobId: data.jobId,
            totalFindings: data.totalFindings ?? 0,
            totalTokensUsed: data.totalTokensUsed ?? 0,
            tokensRemaining: 0,
          });
          setDone(true);
          hasStarted.current = true; // prevent auto-start over saved results
        }
      } catch {
        // silently ignore; the page will fall through to autoStart or start button
      } finally {
        setLoadingExisting(false);
      }
    }
    loadExisting();
  }, [siteId, siteUrl]);

  // Group findings by section
  const findingsBySection: Record<SeoSection, SeoFinding[]> = {
    "technical-seo": [], "content-eeat": [], "ai-seo": [], geo: [],
    aeo: [], "author-seo": [], "ai-analytics": [], "llms-txt": [],
  };
  for (const f of findings) {
    if (f.section && findingsBySection[f.section]) findingsBySection[f.section].push(f);
  }

  const startStream = useCallback(async () => {
    if (hasStarted.current) return;
    hasStarted.current = true;
    setStreaming(true);
    setError(null);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch(`/api/sites/${siteId}/analyze-seo/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ siteId }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error((body as Record<string, string>).error ?? `HTTP ${res.status}`);
      }
      const reader = res.body?.getReader();
      if (!reader) throw new Error("No response body");
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done: streamDone, value } = await reader.read();
        if (streamDone) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const event = JSON.parse(trimmed) as StreamEvent;
            if (event.type === "job_started") setJobMeta(event as unknown as JobStarted);
            else if (event.type === "finding") setFindings(prev => [...prev, event as unknown as SeoFinding]);
            else if (event.type === "master_score") setMasterScore(event as unknown as SeoMasterScore);
            else if (event.type === "done") {
              setDoneEvent(event as unknown as DoneEvent);
              setDone(true);
              // Auto-select all critical+high actionable findings so the repair
              // queue is pre-filled — the user just needs to click "Fix with Sparky".
              setFindings(current => {
                setCheckedIds(prev => {
                  const next = new Set(prev);
                  for (const f of current) {
                    if (!f.passed && (f.severity === "critical" || f.severity === "high") && (f.automatedFix as { type?: string } | null)?.type !== "manual") {
                      next.add(f.id);
                    }
                  }
                  return next;
                });
                return current;
              });
            }
            else if (event.type === "error") throw new Error((event as unknown as { message: string }).message);
          } catch { /* skip malformed lines */ }
        }
      }
    } catch (err: unknown) {
      if ((err as Error).name !== "AbortError") setError((err as Error).message ?? "Analysis failed");
    } finally {
      setStreaming(false);
    }
  }, [siteId]);

  useEffect(() => {
    if (!loadingExisting && autoStart && !hasStarted.current) startStream();
    return () => { abortRef.current?.abort(); };
  }, [autoStart, startStream, loadingExisting]);

  const toggleChecked = useCallback((id: string) => {
    setCheckedIds(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }, []);

  const handleBulkToggle = useCallback((ids: string[], allChecked: boolean) => {
    setCheckedIds(prev => {
      const n = new Set(prev);
      if (allChecked) ids.forEach(id => n.delete(id));
      else ids.forEach(id => n.add(id));
      return n;
    });
  }, []);

  const addToRepairQueue = useCallback(async () => {
    if (!jobMeta?.jobId || checkedIds.size === 0) return;
    setQueueSaving(true);
    try {
      const res = await fetch(`/api/sites/${siteId}/repair-queue`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: jobMeta.jobId, issueIds: Array.from(checkedIds) }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({})) as { error?: string };
        setError(body.error ?? `Queue failed (HTTP ${res.status})`);
        return;
      }
      const data = await res.json() as { ok: boolean; queued: number };
      if (!data.ok || data.queued === 0) {
        setError("No items could be queued — they may have already been repaired. Start a new analysis to re-run.");
        return;
      }
      setFixerOpen(true);
    } catch (e: unknown) {
      setError((e as Error).message ?? "Failed to queue items");
    } finally { setQueueSaving(false); }
  }, [siteId, jobMeta, checkedIds]);

  const domain = (() => { try { return new URL(siteUrl).hostname.replace(/^www\./, ""); } catch { return siteUrl; } })();
  const totalTokensUsed = doneEvent?.totalTokensUsed ?? 0;
  // Consistent formula pre- and post-done: prior usage + this analysis.
  // tokensIncluded already represents the full budget (included + purchased + bonuses)
  // so we never need to subtract from a server-side tokensRemaining snapshot.
  const liveTokensUsed = tokenBalance.tokensUsedThisMonth + totalTokensUsed;
  const checkedCount = checkedIds.size;

  // Per-tab finding aggregation for tab badges
  function tabFindings(sections: SeoSection[]) {
    return sections.flatMap(s => findingsBySection[s]);
  }
  function tabCritCount(sections: SeoSection[]) {
    return tabFindings(sections).filter(f => f.severity === "critical" && !f.passed).length;
  }
  function tabHighCount(sections: SeoSection[]) {
    return tabFindings(sections).filter(f => f.severity === "high" && !f.passed).length;
  }

  const fixerTokensRemaining = done && doneEvent
    ? Math.max(0, doneEvent.tokensRemaining)
    : Math.max(0, tokenBalance.tokensIncluded - liveTokensUsed);

  if (fixerOpen && jobMeta?.jobId) {
    return (
      <SEOFixerPanel
        siteId={siteId}
        jobId={jobMeta.jobId}
        showTokenCost={showTokenCost}
        tokensRemaining={fixerTokensRemaining}
        connectionStatus={connectionStatus}
        cmsType={cmsType}
        queuedItems={findings.filter(f => checkedIds.has(f.id)).map(f => ({
          id: f.id,
          title: f.title,
          severity: f.severity,
          section: f.section,
          fixType: (f.automatedFix as { type?: string } | null)?.type,
          effort:  (f.automatedFix as { effort?: string } | null)?.effort,
        }))}
        onClose={() => setFixerOpen(false)}
        onNewAnalysis={() => {
          setFixerOpen(false);
          hasStarted.current = false;
          setDone(false);
          setFindings([]);
          setMasterScore(null);
          setDoneEvent(null);
          setJobMeta(null);
          setCheckedIds(new Set());
          startStream();
        }}
      />
    );
  }

  return (
    <div className="min-h-screen flex flex-col" style={{ background: "var(--background-default)" }}>

      {/* ── Sticky header ── */}
      <header className="sticky top-0 z-20 flex items-center gap-3 px-4 sm:px-6 py-3 border-b"
        style={{ borderColor: "var(--border-default)", background: "var(--background-default)" }}>
        <Link href={`/${locale}/dashboard/sites/${siteId}/cockpit`}
          className="h-8 w-8 rounded-lg flex items-center justify-center text-white/40 hover:text-white hover:bg-white/8 transition-colors flex-shrink-0"
          aria-label="Back to cockpit">
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg flex-shrink-0"
            style={{ background: "oklch(from var(--category-seo) l c h / 0.12)", color: "var(--category-seo)" }}>
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <h1 className="text-sm font-bold text-white">SEO GEO Analysis</h1>
          <span className="text-white/30 text-sm hidden sm:inline">—</span>
          <span className="text-sm text-white/60 truncate hidden sm:inline">{domain}</span>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {streaming && (
            <span className="flex items-center gap-1.5 text-xs text-white/40">
              <Loader2 className="h-3 w-3 animate-spin" /> Analysing…
            </span>
          )}
          {done && !streaming && (
            <span className="flex items-center gap-1.5 text-xs text-green-400">
              <CheckCircle className="h-3 w-3" /> {findings.length} findings
            </span>
          )}
          {jobMeta && (
            <span className="text-xs text-white/30 hidden sm:inline">{jobMeta.modelLabel}</span>
          )}
          {done && !streaming && (
            <button
              onClick={() => { hasStarted.current = false; setDone(false); setFindings([]); setMasterScore(null); setDoneEvent(null); setJobMeta(null); setCheckedIds(new Set()); startStream(); }}
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-white/10 text-white/50 hover:text-white hover:border-white/20 hover:bg-white/5 transition-colors"
            >
              <Sparkles className="h-3 w-3" /> New Analysis
            </button>
          )}
        </div>
      </header>

      {/* ── Main content ── */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 pb-32">

        {/* Measured checks: facts first, the AI analysis below builds on them. */}
        <SearchVisibilityCard siteId={siteId} canApply={connectionStatus === "connected" && cmsType?.toLowerCase() === "wordpress"} />
        {/* FAQ and local business markup for single pages, read from what the page says and reviewed first. */}
        <BrandProfilesCard siteId={siteId} canApply={connectionStatus === "connected" && cmsType?.toLowerCase() === "wordpress"} />
        <PageJsonldCard siteId={siteId} canApply={connectionStatus === "connected" && cmsType?.toLowerCase() === "wordpress"} />
        <ImageAltCard siteId={siteId} canApply={connectionStatus === "connected" && cmsType?.toLowerCase() === "wordpress"} />
        <LinkCheckCard siteId={siteId} canApply={connectionStatus === "connected" && cmsType?.toLowerCase() === "wordpress"} />
        <OrphanPagesCard siteId={siteId} />
        <AttachmentPagesCard siteId={siteId} canApply={connectionStatus === "connected" && cmsType?.toLowerCase() === "wordpress"} />
        <ArchiveNoindexCard siteId={siteId} canApply={connectionStatus === "connected" && cmsType?.toLowerCase() === "wordpress"} />
        <IndexNowCard siteId={siteId} canApply={connectionStatus === "connected" && cmsType?.toLowerCase() === "wordpress"} />
        <ThinTermsCard siteId={siteId} canApply={connectionStatus === "connected" && cmsType?.toLowerCase() === "wordpress"} />
        <PageCardsCard siteId={siteId} canApply={connectionStatus === "connected" && cmsType?.toLowerCase() === "wordpress"} />

        {/* How much of a large site the checks looked at, by kind of page, with a way to check more. */}
        <CoverageAudit siteId={siteId} />

        <SeoGeoChecks siteId={siteId} canFix={connectionStatus === "connected" && cmsType?.toLowerCase() === "wordpress"} />

        {/* How a shared link to the home page looks, read from the live page. */}
        <SharePreview siteId={siteId} />

        {/* Titles and meta descriptions drafted for the pages that lack them, reviewed before they are applied. */}
        <MetaDrafts siteId={siteId} canApply={connectionStatus === "connected" && cmsType?.toLowerCase() === "wordpress"} />

        {/* AI visibility: does Claude, with web search, name and cite the site? Measured per question. */}
        <AiVisibilityPanel siteId={siteId} />

        {/* Start button — shown when initial load finished and no results exist */}
        {!loadingExisting && !hasStarted.current && !streaming && !done && !error && (
          <div className="flex flex-col items-center justify-center py-16 space-y-4">
            <p className="text-white/50 text-sm">Ready to analyse <strong className="text-white">{domain}</strong></p>
            <button onClick={startStream}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white transition-all"
              style={{ background: "var(--category-seo)", boxShadow: "0 0 24px oklch(from var(--category-seo) l c h / 0.35)" }}>
              <Sparkles className="h-4 w-4" /> Start Analysis
            </button>
          </div>
        )}

        {/* Intro block */}
        {(streaming || done || findings.length > 0) && (
          <IntroBlock userName={jobMeta?.userName} domain={domain} streaming={streaming} />
        )}

        {/* Error banner */}
        {error && (
          <div className="rounded-xl border border-red-400/30 bg-red-400/10 p-4 text-sm text-red-400">
            {error} — <button onClick={() => { hasStarted.current = false; startStream(); }} className="underline">Retry</button>
          </div>
        )}

        {/* Master score hero */}
        {(streaming || done || findings.length > 0) && <MasterScoreHero score={masterScore} streaming={streaming} />}

        {/* 3 tabs */}
        {(streaming || done || findings.length > 0) && (
          <Tabs defaultValue="technical">
            <TabsList className="h-auto bg-transparent p-0 w-full justify-start rounded-none border-b border-white/8 gap-0">
              {TAB_GROUPS.map(group => {
                const tf = tabFindings(group.sections);
                const crit = tabCritCount(group.sections);
                const high = tabHighCount(group.sections);
                return (
                  <TabsTrigger key={group.id} value={group.id}
                    className="cursor-pointer rounded-none border-b-2 border-transparent data-[state=active]:border-[var(--category-seo)] data-[state=active]:bg-[oklch(from_var(--category-seo)_l_c_h_/_0.08)] bg-transparent text-white/50 data-[state=active]:text-white px-4 py-3 h-auto gap-1.5 text-sm transition-colors hover:text-white/80 hover:bg-white/4">
                    {group.label}
                    {tf.length > 0 && (
                      <span className="text-xs bg-white/10 rounded px-1.5 py-0.5 ml-1">{tf.length}</span>
                    )}
                    {crit > 0 && <span className="text-xs text-red-400">{crit} crit</span>}
                    {high > 0 && <span className="text-xs text-orange-400">{high} high</span>}
                  </TabsTrigger>
                );
              })}
            </TabsList>

            {TAB_GROUPS.map(group => {
              const tf = tabFindings(group.sections);
              return (
                <TabsContent key={group.id} value={group.id} className="mt-5 space-y-6">
                  <BulkSelectBar findings={tf} checkedIds={checkedIds} onBulkToggle={handleBulkToggle} />
                  {group.sections.map(section => (
                    <SectionGroup key={section} section={section}
                      findings={findingsBySection[section]}
                      checkedIds={checkedIds} onToggle={toggleChecked} loading={streaming} />
                  ))}
                </TabsContent>
              );
            })}
          </Tabs>
        )}

        {/* llms.txt pinned card */}
        {(streaming || done || findings.length > 0) && (
          <LlmsTxtCard findings={findingsBySection[PINNED_SECTION]}
            checkedIds={checkedIds} onToggle={toggleChecked} loading={streaming} />
        )}
      </main>

      {/* ── Sticky footer ── */}
      {(streaming || done || findings.length > 0) && (
        <footer className="fixed bottom-0 left-0 right-0 z-20 border-t px-4 sm:px-6 py-3 space-y-2"
          style={{ borderColor: "var(--border-default)", background: "var(--background-default)" }}>
          <TokenUsageBar
            tokensUsed={liveTokensUsed}
            tokensTotal={tokenBalance.tokensIncluded}
            tokensConsumedThisAnalysis={totalTokensUsed}
            modelLabel={jobMeta?.modelLabel ?? "AI"}
            showCost={showTokenCost} />
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-white/40">
              {checkedCount > 0
                ? `${checkedCount} issue${checkedCount === 1 ? "" : "s"} selected for repair`
                : "Check issues above to add to repair queue"}
            </p>
            <button onClick={addToRepairQueue}
              disabled={checkedCount === 0 || queueSaving || !done}
              className={cn("flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-all",
                checkedCount > 0 && done
                  ? "text-white cursor-pointer hover:brightness-110 hover:scale-[1.02] active:scale-[0.98]"
                  : "text-white/30 cursor-not-allowed")}
              style={checkedCount > 0 && done
                ? { background: "var(--category-seo)", boxShadow: "0 0 20px oklch(from var(--category-seo) l c h / 0.35)" }
                : { background: "var(--border-default)" }}>
              {queueSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              Fix with {AGENT_NAME} (AI Agent)
            </button>
          </div>
        </footer>
      )}
    </div>
  );
}
