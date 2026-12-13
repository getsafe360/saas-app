# GetSafe360 — Handoff

**Last refreshed:** 2026-12-08
**State of `main`:** commit `980c8d9` (#356, 2026-11-17)
**Product:** GetSafe360 (`getsafe360.ai`), AI-powered website optimisation for SMEs, with a WordPress-first connector plugin.

Replaces the April 2026 handoff, which described the homepage Sparky card task. That work is done and no longer relevant. The June plugin handoff (v0.3 auto-updates and i18n) was also removed: it is fully superseded (the plugin now updates from WordPress.org).

---

## 1. Plugin 1.14.1 is in the repo (since #358)

The plugin submitted to WordPress.org (**GetSafe 360 AI, Stable tag 1.14.1**) was recovered from the submitted zip and merged in #358. 1.14.0 and 1.14.1 changed the plugin as follows:

- Security changes proposed by GetSafe 360 AI wait on the plugin page until a WordPress administrator applies them, and can be undone there.
- Removed: plugin updates, plugin and core restore points, core file restore and quarantine, and auto-update switches (use Dashboard > Updates in WordPress).
- Disconnecting ends CSP reporting.
- Translations come from translate.wordpress.org, so `languages/` is gone.
- 1.14.1: the plugin-site and author links open in a new tab.

**Dashboard follow-up (done on `claude/approval-flow`, see its PR):**

- Security changes (file editor, default role, wp-config permissions, security headers, XML-RPC and user-enumeration switches) now show as "Waiting for approval in WordPress" (`awaiting_approval`), not as a failed or generic skipped fix. The undo route does the same when the plugin queues an undo.
- Removed fixers: plugin updates, core file restore and quarantine, plugin and core auto-updates. Their findings are guided now. Rules still carry the old `fixerId`s with `automation: 'guided'`.
- Integration tests rewritten for the approval flow (`actions-test.php` proposes, then approves or undoes through the same code path as the wp-admin buttons).
- **Not done:** reconciling approvals back into the dashboard (read `pendingApproval` and `protections` from `/pull` and mark items applied or dismissed); the CSP builder (`/api/sites/[id]/csp/start|enforce`) sends `set_security_headers`, which waits for approval; the approval sync now settles those runs by checking the live header and opens the test or enforced state; `lib/fix/execute.ts` and `lib/optimization/fixes/*` report a queued change as a plain failure.
- **Plugin bug found for 1.14.2:** `uninstall.php` deletes `_transient_getsafe360_core_sums_*`, but the plugin stores them with `set_site_transient`, so `_site_transient_getsafe360_core_sums_*` options survive an uninstall. The uninstall integration test catches it and stays red until the plugin is fixed. Release 1.14.2 should also raise `Tested up to` to 7.2.

## 2. Current status

### WordPress.org submission
- Submitted: plugin 1.14.1, awaiting review (as reported by the developer; no review feedback received yet).
- Name and slug: **GetSafe 360 AI**, `getsafe-360-ai`. Renamed from "GetSafe360 Connector" in #343.
- Listing assets are in `wordpress-org/assets/` (icons 128/256, banners 772x250 and 1544x500, screenshots 1–6). Sources are in `wordpress-org/source/`.
- On approval, WordPress.org issues an SVN repo. The plan is to upload the plugin to `trunk/`, a tag per release, and the assets to `/assets/`.
- Release builds come from `saas-ux/public/wp-plugin/build.sh`, which builds a zip with a single top-level `getsafe-360-ai/` directory. The old Windows-built zip had backslash paths and no top-level directory; do not build it by hand.
- Installs from 1.11.0 get updates from WordPress.org. `/api/wp-plugin/info` tells old "GetSafe360 Connector" installs that there is no update, and `WP_PLUGIN_DOWNLOAD_URL` is no longer used.

### Plugin version history (as in the repo)
| Version | Highlights |
|---|---|
| 1.6.0 | Read-only site audit endpoint |
| 1.7.0 | Automatic updates and more one-click fixes |
| 1.8.0 | Plugin updates with restore points |
| 1.9.0 | Core file integrity with restore and quarantine |
| 1.10.0 | CSP builder with report-only testing |
| 1.11.0 | First WordPress.org-ready release |
| 1.12.0 | GEO fixes with undo: `llms.txt`, per-crawler AI rules in virtual `robots.txt`, Organization and WebSite schema, titles and descriptions (Yoast and Rank Math aware) |
| 1.13.0 | Social tags per page and one H1 per page, both undoable |
| 1.13.1 | Settings page shows "Not recognised" when its pairing is no longer valid |
| 1.14.0 | Admin-approval flow for security changes; removed plugin updates, restore points and core restore; translations from translate.wordpress.org |
| 1.14.1 | Plugins-screen links open in a new tab |

### Platform features recently shipped (Nov 2026)
- Measured SEO/GEO checks: robots.txt AI crawlers, `llms.txt`, sitemap, 10-page crawl (#345).
- SEO/GEO audit grounded on measured facts, run on Claude for every tier (#346, #347).
- One-click GEO fixes with undo, in plugin and dashboard (#348, #349).
- SEO fixes never publish page tags site-wide; plain grades; reports include GEO (#352).
- AI visibility tracking with Claude web search (#350), and an "AI search & visibility" section in client reports (#351).
- Client reports page, report branding for agencies, WordPress sidebar page with a guided connect flow (#337–#339).
- WordPress health checks, applied-changes list with Undo, plugin updates with restore points, CSP builder and review, core integrity and AI review of changed core files (#324–#341).
- **Flaw lab** (`saas-ux/tests/flaw-lab/gs360-flaw-lab.php`): a WordPress plugin that plants known flaws so we can rehearse scan, fix, verify and undo (#355). It and the connector are synced to the `getsafe360/johnlaw` repo (johnlaw.com test site) by `.github/workflows/sync-johnlaw.yml`. **`saas-app` is the source of truth. Never edit the copies in johnlaw directly.**

---

## 3. Architecture

```
saas-app/
├── saas-ux/            Next.js 15 (App Router, Vercel), the main product
│   ├── app/            routes: (marketing), [locale], api/*
│   ├── lib/            engine, seo, ai-visibility, reports, wordpress, fix, scan, db, ...
│   ├── public/wp-plugin/  the WordPress plugin source, readme, build.sh, zip
│   ├── tests/          wp-plugin (connector harness and integration), flaw-lab
│   └── messages/ locales/  i18n (en, de, es, fr, it, pt)
├── crewai_backend/     CrewAI agents + Flask gateway (SEO, performance, security, a11y)
├── wordpress-org/      WordPress.org listing assets and sources
└── .github/workflows/  backend-tests, frontend-tests, connector-plugin, sync-johnlaw
```

Stack: Next.js 15 canary, React 19, TypeScript, Tailwind 4, Drizzle on Neon Postgres, Clerk, Stripe, Upstash Redis, Vercel Blob, next-intl, AI SDK (Claude, OpenAI, Gemini). pnpm workspace.

Guides: `CLAUDE.md` (hub), `CLAUDE-design.md`, `CLAUDE-tech.md`, `CLAUDE-tasks.md`.

Gotchas that bit us before (from `saas-ux/.env.example`):
- Both `DATABASE_URL` and `POSTGRES_URL` must be set to the same value, because two Drizzle clients read different variables.
- WordPress pairing needs Upstash Redis; without it pairing returns 503.
- The Flask base URL variable is `CREW_SERVICE_BASE_URL`.
- `BASE_URL` wrong in production sends customers to localhost after Stripe checkout.

Commands (from `saas-ux/`): `pnpm dev`, `pnpm test`, `pnpm type-check`, `pnpm db:generate|migrate|push`.

---

## 4. Environment after the move (laptop, now E:)

- No path in the repo depends on a drive letter, so the F: to E: change only affects local scripts, IDE settings and shortcuts.
- Secrets are not in git. Copy `saas-ux/.env.local` from the old machine (see `.env.example` for the full list). Without it nothing needing the database, Clerk, Stripe, Redis or AI runs.
- Reinstall dependencies with `pnpm install` at the repo root.
- Cloud sessions can't see the local drive. Local-only files (such as the 1.14.1 source) have to be pushed or pasted in.

---

## 5. What's next

1. **Handle the approval flow** in the dashboard and tests (section 1).
2. **Answer WordPress.org review feedback** as it arrives. Keep the readme, assets and zip in step with what was submitted.
3. **On approval:** SVN release (trunk, tag, assets), then update the install links and `/api/wp-plugin/info`.
4. **End-to-end test on a clean WordPress site and on johnlaw.com** (flaw lab): pair, scan, one-click fix, verify, undo.
5. **Launch readiness:** all required env vars set in Vercel, Stripe checkout walkthrough, pricing and tier gating, translation check of the new GEO and AI visibility screens in all 6 languages.
6. **Docs cleanup:** `STRATEGY-premium-ai.md` is from April and may be outdated; the `CLAUDE-*.md` guides should be rechecked against the current model setup (Claude for SEO audits).

---

## 6. Conventions
- Branches: `feature/`, `fix/`, `refactor/`, `docs/`, `claude/<session>`.
- Commits: `<type>: <description>` with types feat, fix, refactor, docs, style, test, chore.
- Error copy: `<Issue> → <Action>`.
- Brand voice: confident, action-oriented, no jargon, no fluff.
