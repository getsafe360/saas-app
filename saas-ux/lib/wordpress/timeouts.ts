// lib/wordpress/timeouts.ts
//
// How long the SaaS waits for the connector per action type. Every action
// flips a setting or writes one option and answers within a second; add an
// entry to TIMEOUT_BY_TYPE for any action that needs longer.

import type { WordPressConnectorActionRequest } from './types';

const DEFAULT_TIMEOUT_MS = 10_000;

const TIMEOUT_BY_TYPE: Partial<Record<WordPressConnectorActionRequest['type'], number>> = {};

export function connectorTimeoutFor(type: WordPressConnectorActionRequest['type'] | string): number {
  return TIMEOUT_BY_TYPE[type as WordPressConnectorActionRequest['type']] ?? DEFAULT_TIMEOUT_MS;
}
