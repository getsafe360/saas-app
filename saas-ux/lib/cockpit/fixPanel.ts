// lib/cockpit/fixPanel.ts
//
// What the cockpit's fix panel works from: the scan's issues that have a one-step connector
// fix, grouped by the fixer that applies them (one fixer can cover several findings, such as
// four missing security headers), and how far along a run is. Pure, so it can be tested.

export type FixState = "idle" | "waiting" | "working" | "fixed" | "failed";

export interface FixIssue {
  id: string;
  category: string;
  title: string;
  severity: "low" | "medium" | "high";
  fixerId?: string;
}

export interface FixGroup {
  fixerId: string;
  issues: FixIssue[];
}

/** One group per fixer, in the order the scan listed them; issues without a fixer are left out. */
export function groupFixes(issues: ReadonlyArray<FixIssue>): FixGroup[] {
  const groups = new Map<string, FixGroup>();
  for (const issue of issues) {
    if (!issue.fixerId) continue;
    const group = groups.get(issue.fixerId) ?? { fixerId: issue.fixerId, issues: [] };
    group.issues.push(issue);
    groups.set(issue.fixerId, group);
  }
  return [...groups.values()];
}

export function fixProgress(
  issues: ReadonlyArray<FixIssue>,
  states: Readonly<Record<string, FixState>>,
): { done: number; total: number } {
  const fixable = issues.filter((issue) => issue.fixerId);
  return { done: fixable.filter((issue) => states[issue.id] === "fixed").length, total: fixable.length };
}
