// lib/cockpit/needsYou.ts
//
// The issues only the site owner can fix, as a short ordered list for the cockpit's "Needs you"
// steps: most severe first, in the scan's own order otherwise. Pure, so it can be tested.

export interface NeedsYouIssue {
  id: string;
  category: string;
  title: string;
  severity: "low" | "medium" | "high";
  description?: string;
  suggestion?: string;
  evidence?: string;
  fixerId?: string;
}

const RANK = { high: 0, medium: 1, low: 2 } as const;

/**
 * `all` lists every issue (a site we cannot fix for you); otherwise only those without an
 * automatic fix, since the fix panel already handles the rest.
 */
export function needsYouIssues(issues: ReadonlyArray<NeedsYouIssue>, all = false): NeedsYouIssue[] {
  return issues
    .map((issue, index) => ({ issue, index }))
    .filter(({ issue }) => all || !issue.fixerId)
    .sort((a, b) => RANK[a.issue.severity] - RANK[b.issue.severity] || a.index - b.index)
    .map(({ issue }) => issue);
}

/** The step to show after a move, kept inside the list. */
export function stepAfter(current: number, delta: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(total - 1, Math.max(0, current + delta));
}
