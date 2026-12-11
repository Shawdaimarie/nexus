import type { RouteMode } from "./types.ts";

/**
 * Multi-model routing.
 * Fast path: non-reasoning model, cheap tool loops (math, lookup, file reads).
 * Deep path: grok-4.5 when the user asks for it or the prompt looks like real
 * reasoning. Auto is the default so a short question does not pay deep rates.
 */

export const FAST_MODEL = "grok-4.20-non-reasoning";
export const DEEP_MODEL = "grok-4.5";

const DEEP_HINT =
  /\b(analy[sz]e|compare|comparison|plan|why|debug|architect|trade-?offs?|research|investigate|strategy|step by step)\b/i;

export function routeModel(
  text: string,
  mode: RouteMode,
): { model: string; reason: string; maxTokens: number; reasoning?: "low" } {
  if (mode === "fast") {
    return { model: FAST_MODEL, reason: "Fast model selected", maxTokens: 500 };
  }
  if (mode === "deep") {
    return {
      model: DEEP_MODEL,
      reason: "Deep model selected",
      maxTokens: 800,
      reasoning: "low",
    };
  }
  if (text.length > 480 || DEEP_HINT.test(text)) {
    return {
      model: DEEP_MODEL,
      reason: "Complex request routed to the deep model",
      maxTokens: 800,
      reasoning: "low",
    };
  }
  return {
    model: FAST_MODEL,
    reason: "Short request routed to the fast model",
    maxTokens: 500,
  };
}
