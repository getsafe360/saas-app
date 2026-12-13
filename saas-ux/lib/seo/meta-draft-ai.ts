// lib/seo/meta-draft-ai.ts
//
// Asks Claude for titles and descriptions for one chunk of pages. Sends only
// public page text the crawler already read (title, heading, start of the text).

import 'server-only';

import { anthropic } from '@ai-sdk/anthropic';
import { generateObject, type LanguageModel } from 'ai';
import { STANDARD_MODEL_ID } from '@/lib/ai/constants';
import { buildMetaPrompt, metaDraftSchema, type MetaCandidate, type MetaDraftOutput } from './meta-draft';

const TIMEOUT_MS = 60_000;

export const metaDraftsAvailable = (): boolean => Boolean(process.env.ANTHROPIC_API_KEY);

export async function draftMeta(params: { host: string; candidates: ReadonlyArray<MetaCandidate> }): Promise<MetaDraftOutput> {
  const langs = [...new Set(params.candidates.map((c) => c.lang?.split('-')[0]).filter(Boolean))];
  const language = langs.length === 1 ? `${langs[0]} (the language of the pages)` : "the language of each page's own text";
  const { system, prompt } = buildMetaPrompt({ host: params.host, language, candidates: params.candidates });
  const { object } = await generateObject({
    // Cast needed: @ai-sdk/anthropic@3 returns LanguageModelV3 while ai@5 beta types expect V2.
    model: anthropic(STANDARD_MODEL_ID) as unknown as LanguageModel,
    schema: metaDraftSchema,
    system,
    prompt,
    temperature: 0.3,
    abortSignal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return object;
}
