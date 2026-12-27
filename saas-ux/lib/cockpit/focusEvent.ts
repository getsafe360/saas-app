// lib/cockpit/focusEvent.ts
//
// The cockpit tells the sidebar which category it is showing, so the sidebar highlights it
// (the cockpit may open on the weakest category without the URL saying so).

export const COCKPIT_FOCUS_EVENT = "cockpit:focus";

export interface AnnouncedFocus {
  siteId: string;
  /** A category id, or "all". */
  focus: string;
}

let last: AnnouncedFocus | null = null;

export function announceFocus(value: AnnouncedFocus | null) {
  last = value;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<AnnouncedFocus | null>(COCKPIT_FOCUS_EVENT, { detail: value }));
  }
}

export function lastAnnouncedFocus(): AnnouncedFocus | null {
  return last;
}

/** The sidebar item that is current: the cockpit's own choice on the cockpit, else the path. */
export function isCategoryActive(
  categoryId: string,
  pathname: string,
  siteId: string,
  announced: AnnouncedFocus | null,
): boolean {
  if (pathname.includes("/cockpit") && announced && announced.siteId === siteId) {
    return announced.focus === categoryId;
  }
  return pathname.includes(categoryId);
}
