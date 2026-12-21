// lib/cockpit/scanProgress.ts
//
// What the scan screen shows while a scan runs: which of the scan's real stages is under
// way, how much of the usual time is left and a progress figure. Pure, so the server (which
// reports the stage) and the browser (which draws it) share one list.

export const SCAN_STAGES = ['page', 'speed', 'checks', 'summary'] as const;
export type ScanStage = (typeof SCAN_STAGES)[number];

/** A scan normally finishes in about this long. */
export const EXPECTED_SECONDS = 30;

export function parseStage(value: unknown): ScanStage | null {
  return typeof value === 'string' && (SCAN_STAGES as ReadonlyArray<string>).includes(value) ? (value as ScanStage) : null;
}

export type StageState = 'done' | 'active' | 'waiting';

/** Stages before the current one are done; with no stage reported yet the first is active. */
export function stageStates(current: ScanStage | null): Record<ScanStage, StageState> {
  const at = current ? SCAN_STAGES.indexOf(current) : 0;
  const states = {} as Record<ScanStage, StageState>;
  SCAN_STAGES.forEach((stage, index) => {
    states[stage] = index < at ? 'done' : index === at ? 'active' : 'waiting';
  });
  return states;
}

/** Whole seconds left of the usual time; 0 once it has run longer than usual. */
export function secondsLeft(elapsedMs: number, expectedSeconds = EXPECTED_SECONDS): number {
  return Math.max(0, Math.ceil(expectedSeconds - Math.max(0, elapsedMs) / 1000));
}

/** Where each stage starts on the bar; the bar never reaches 100 until the scan is done. */
const STAGE_FLOOR: Record<ScanStage, number> = { page: 0, speed: 15, checks: 80, summary: 90 };

/** 0–97: follows the clock, but never lags behind the stage actually reached. */
export function progressPercent(elapsedMs: number, current: ScanStage | null, expectedSeconds = EXPECTED_SECONDS): number {
  const byClock = Math.min(95, (Math.max(0, elapsedMs) / 1000 / expectedSeconds) * 95);
  const floor = STAGE_FLOOR[current ?? 'page'];
  return Math.round(Math.min(97, Math.max(byClock, floor)));
}
