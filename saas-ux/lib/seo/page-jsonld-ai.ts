// lib/seo/page-jsonld-ai.ts
// Asks Claude to read one page's text and return the questions it answers, or the business
// details it shows. Public page text only. The caller checks every value against the text.

import 'server-only';

import { anthropic } from '@ai-sdk/anthropic';
import { generateObject, type LanguageModel } from 'ai';
import { STANDARD_MODEL_ID } from '@/lib/ai/constants';
import {
  buildBusinessPrompt,
  buildFaqPrompt,
  businessOutputSchema,
  faqOutputSchema,
  type BusinessOutput,
  type FaqOutput,
} from './page-jsonld';

const TIMEOUT_MS = 60_000;
type Input = { host: string; path: string; text: string };

// Cast needed: @ai-sdk/anthropic@3 returns LanguageModelV3 while ai@5 beta types expect V2.
const model = () => anthropic(STANDARD_MODEL_ID) as unknown as LanguageModel;

export const pageJsonldAvailable = (): boolean => Boolean(process.env.ANTHROPIC_API_KEY);

export async function readFaq(input: Input): Promise<FaqOutput> {
  const { system, prompt } = buildFaqPrompt(input);
  const { object } = await generateObject({ model: model(), schema: faqOutputSchema, system, prompt, temperature: 0, abortSignal: AbortSignal.timeout(TIMEOUT_MS) });
  return object;
}

export async function readBusiness(input: Input): Promise<BusinessOutput> {
  const { system, prompt } = buildBusinessPrompt(input);
  const { object } = await generateObject({ model: model(), schema: businessOutputSchema, system, prompt, temperature: 0, abortSignal: AbortSignal.timeout(TIMEOUT_MS) });
  return object;
}
