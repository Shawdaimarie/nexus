import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calculate } from "./calculator.ts";
import { cosine, embed, scoreMemory } from "./embed.ts";
import { routeModel } from "./router.ts";
import { runScript } from "./script.ts";
import { isBlockedHostname, isPublicIp, publicHttpUrl } from "./ssrf.ts";

describe("calculator", () => {
  it("evaluates the demo expression", () => {
    const out = calculate("0.17 * 4820");
    assert.equal(out.ok && out.result, "819.4");
  });

  it("rejects statements", () => {
    const out = calculate('print(1)');
    assert.equal(out.ok, false);
  });
});

describe("script sandbox", () => {
  it("sums a list", () => {
    const out = runScript(`
      let total = 0
      for n in [1, 2, 3] { total = total + n }
      print(total)
    `);
    assert.equal(out.ok && out.output, "6");
  });

  it("supports range and sum", () => {
    const out = runScript("print(sum(range(1, 5)))");
    assert.equal(out.ok && out.output, "10");
  });

  it("does not see the host", () => {
    const out = runScript("print(process)");
    assert.equal(out.ok, false);
  });
});

describe("memory vectors", () => {
  it("is deterministic and ranks related text higher", () => {
    const a = embed("I prefer concise answers");
    const b = embed("I prefer concise answers");
    assert.ok(Math.abs(cosine(a, b) - 1) < 1e-9);
    const related = scoreMemory(
      "concise answers please",
      "The user prefers concise answers",
      embed("concise answers please"),
      embed("The user prefers concise answers"),
    );
    const unrelated = scoreMemory(
      "concise answers please",
      "Houston humidity in August",
      embed("concise answers please"),
      embed("Houston humidity in August"),
    );
    assert.ok(related > unrelated);
  });
});

describe("router", () => {
  it("sends analysis to the deep model and math to the fast one", () => {
    assert.match(routeModel("What is 17% of 4820?", "auto").model, /non-reasoning/);
    assert.equal(routeModel("Analyze the architecture tradeoffs", "auto").model, "grok-4.5");
    assert.equal(routeModel("hi", "deep").model, "grok-4.5");
  });
});

describe("ssrf guard", () => {
  it("blocks private targets", () => {
    assert.equal(isBlockedHostname("localhost"), true);
    assert.equal(isPublicIp("10.0.0.8"), false);
    assert.equal(isPublicIp("8.8.8.8"), true);
    assert.equal(publicHttpUrl("http://169.254.169.254/latest"), null);
    assert.equal(publicHttpUrl("https://example.com/a")?.href, "https://example.com/a");
    assert.equal(publicHttpUrl("file:///etc/passwd"), null);
  });
});
