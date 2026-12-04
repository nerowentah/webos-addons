// The one JSON.parse wrapper. Response filters register here instead of wrapping
// JSON.parse themselves: text processors rewrite the source before the parse,
// parse processors mutate the parsed object in place, each in registration order.

import { recordFailure } from '../../core/diag';
import { claimHook } from '../../core/hook-once';

export type Reviver = Parameters<typeof JSON.parse>[1];
type TextProcessor = (text: string) => string;
type ParseProcessor = (
  parsed: object,
  text: unknown,
  reviver?: Reviver
) => void;

// Shared across bundles on the page, so processors registered by a later bundle
// still run in the wrapper an earlier one installed. A module loaded by both
// native bundles registers under its own claimHook().
const hub = globalThis as typeof globalThis & {
  __ytxTextProcessors?: TextProcessor[];
  __ytxParseProcessors?: ParseProcessor[];
};
const textProcessors: TextProcessor[] = (hub.__ytxTextProcessors ??= []);
const processors: ParseProcessor[] = (hub.__ytxParseProcessors ??= []);

const originalParse = JSON.parse;

/** Rewrites string input before it is parsed (one native pass beats walking the tree). */
export function registerTextProcessor(processor: TextProcessor): void {
  textProcessors.push(processor);
}

/**
 * Runs for every object result, after the text processors. `text` is the source
 * as parsed; processors read their own config flag and must be cheap when off.
 */
export function registerParseProcessor(processor: ParseProcessor): void {
  processors.push(processor);
}

function rewrite(text: string): string {
  let source = text;
  for (const processor of textProcessors) {
    try {
      source = processor(source);
    } catch (error) {
      recordFailure('text-processor', error);
    }
  }
  return source;
}

if (claimHook('json-parse')) {
  JSON.parse = function (this: unknown, text: string, reviver?: Reviver) {
    const source =
      typeof text === 'string' && textProcessors.length > 0
        ? rewrite(text)
        : text;
    const parsed = (
      reviver === undefined
        ? originalParse.call(this, source)
        : originalParse.call(this, source, reviver)
    ) as unknown;
    if (parsed !== null && typeof parsed === 'object') {
      // One failing filter must cost only itself: a throw here would reach YouTube's own parse and leave its UI on skeletons.
      for (const processor of processors) {
        try {
          processor(parsed, source, reviver);
        } catch (error) {
          recordFailure('parse-processor', error);
        }
      }
    }
    return parsed;
  };
}
