import { evaluateExpression } from "./script.ts";

export function calculate(
  expression: string,
): { ok: true; result: string } | { ok: false; error: string } {
  const out = evaluateExpression(expression);
  if (!out.ok) return out;
  return { ok: true, result: out.output };
}
