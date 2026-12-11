/**
 * NexusScript — the code-execution sandbox.
 *
 * This is not JavaScript on purpose. `new Function` and `vm` share the server
 * process and could read secrets. The interpreter below only has numbers,
 * strings, booleans, arrays, and a fixed function list. Adding a host function
 * means adding it to `FUNCTIONS` — nothing else is reachable.
 */

export type ScriptResult = { ok: true; output: string } | { ok: false; error: string };

type Value = number | string | boolean | null | Value[];

type Expr =
  | { k: "num"; v: number }
  | { k: "str"; v: string }
  | { k: "bool"; v: boolean }
  | { k: "null" }
  | { k: "var"; name: string }
  | { k: "arr"; items: Expr[] }
  | { k: "index"; target: Expr; index: Expr }
  | { k: "call"; name: string; args: Expr[] }
  | { k: "unary"; op: "-" | "!"; expr: Expr }
  | { k: "bin"; op: string; left: Expr; right: Expr };

type Stmt =
  | { k: "let"; name: string; expr: Expr }
  | { k: "assign"; name: string; expr: Expr }
  | { k: "expr"; expr: Expr }
  | { k: "if"; cond: Expr; then: Stmt[]; else: Stmt[] }
  | { k: "for"; name: string; iter: Expr; body: Stmt[] };

type Tok =
  | { k: "num"; v: number }
  | { k: "str"; v: string }
  | { k: "id"; v: string }
  | { k: "op"; v: string }
  | { k: "nl" }
  | { k: "eof" };

const MAX_STEPS = 8000;
const MAX_SOURCE = 6000;
const MAX_OUTPUT = 4000;

type IO = { prints: string[]; tick: () => void };

function tokenize(source: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === " " || c === "\t" || c === "\r") {
      i += 1;
      continue;
    }
    if (c === "\n") {
      out.push({ k: "nl" });
      i += 1;
      while (source[i] === "\n") i += 1;
      continue;
    }
    if (c === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (c === '"') {
      i += 1;
      let s = "";
      while (i < source.length && source[i] !== '"') {
        if (source[i] === "\\") {
          const n = source[i + 1];
          s += n === "n" ? "\n" : n === "t" ? "\t" : (n ?? "");
          i += 2;
          continue;
        }
        s += source[i];
        i += 1;
      }
      if (source[i] !== '"') throw new Error("Unterminated string.");
      i += 1;
      out.push({ k: "str", v: s });
      continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(source[i + 1] ?? ""))) {
      const start = i;
      i += 1;
      while (i < source.length && /[0-9.]/.test(source[i])) i += 1;
      const num = Number(source.slice(start, i));
      if (!Number.isFinite(num)) throw new Error("Bad number.");
      out.push({ k: "num", v: num });
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const start = i;
      i += 1;
      while (i < source.length && /[A-Za-z0-9_]/.test(source[i])) i += 1;
      out.push({ k: "id", v: source.slice(start, i) });
      continue;
    }
    const two = source.slice(i, i + 2);
    if (["==", "!=", "<=", ">=", "&&", "||", "**"].includes(two)) {
      out.push({ k: "op", v: two });
      i += 2;
      continue;
    }
    if ("+-*/%<>=!{}()[],;".includes(c)) {
      out.push({ k: "op", v: c });
      i += 1;
      continue;
    }
    throw new Error(`Unexpected character "${c}".`);
  }
  out.push({ k: "eof" });
  return out;
}

class Parser {
  private i = 0;
  private toks: Tok[];
  constructor(toks: Tok[]) {
    this.toks = toks;
  }

  eof(): boolean {
    return this.cur().k === "eof";
  }

  parseProgram(): Stmt[] {
    const stmts: Stmt[] = [];
    this.skipNl();
    while (!this.eof()) {
      if (this.eatOp(";")) {
        this.skipNl();
        continue;
      }
      stmts.push(this.parseStmt());
      this.skipNl();
      this.eatOp(";");
      this.skipNl();
    }
    return stmts;
  }

  parseExpr(): Expr {
    return this.parseOr();
  }

  private parseStmt(): Stmt {
    this.skipNl();
    if (this.idIs("let")) {
      this.eat();
      const name = this.eatId();
      this.expectOp("=");
      return { k: "let", name, expr: this.parseExpr() };
    }
    if (this.idIs("if")) {
      this.eat();
      const cond = this.parseExpr();
      this.skipNl();
      const then = this.parseBlock();
      this.skipNl();
      let els: Stmt[] = [];
      if (this.idIs("else")) {
        this.eat();
        this.skipNl();
        els = this.parseBlock();
      }
      return { k: "if", cond, then, else: els };
    }
    if (this.idIs("for")) {
      this.eat();
      const name = this.eatId();
      if (!this.idIs("in")) throw new Error("Expected 'in'.");
      this.eat();
      const iter = this.parseExpr();
      this.skipNl();
      return { k: "for", name, iter, body: this.parseBlock() };
    }
    if (this.cur().k === "id") {
      const next = this.toks[this.i + 1];
      if (next?.k === "op" && next.v === "=") {
        const name = this.eatId();
        this.eat();
        return { k: "assign", name, expr: this.parseExpr() };
      }
    }
    return { k: "expr", expr: this.parseExpr() };
  }

  private parseBlock(): Stmt[] {
    this.expectOp("{");
    const stmts: Stmt[] = [];
    this.skipNl();
    while (!this.eatOp("}")) {
      if (this.eof()) throw new Error("Unclosed block.");
      if (this.eatOp(";")) {
        this.skipNl();
        continue;
      }
      stmts.push(this.parseStmt());
      this.skipNl();
      this.eatOp(";");
      this.skipNl();
    }
    return stmts;
  }

  private parseOr(): Expr {
    let left = this.parseAnd();
    while (this.eatOp("||")) left = { k: "bin", op: "||", left, right: this.parseAnd() };
    return left;
  }

  private parseAnd(): Expr {
    let left = this.parseEq();
    while (this.eatOp("&&")) left = { k: "bin", op: "&&", left, right: this.parseEq() };
    return left;
  }

  private parseEq(): Expr {
    let left = this.parseCmp();
    while (this.op() === "==" || this.op() === "!=") {
      const op = this.eat().k === "op" ? (this.toks[this.i - 1] as { v: string }).v : "";
      left = { k: "bin", op, left, right: this.parseCmp() };
    }
    return left;
  }

  private parseCmp(): Expr {
    let left = this.parseSum();
    while (["<", ">", "<=", ">="].includes(this.op() ?? "")) {
      const op = (this.eat() as { v: string }).v;
      left = { k: "bin", op, left, right: this.parseSum() };
    }
    return left;
  }

  private parseSum(): Expr {
    let left = this.parseProd();
    while (this.op() === "+" || this.op() === "-") {
      const op = (this.eat() as { v: string }).v;
      left = { k: "bin", op, left, right: this.parseProd() };
    }
    return left;
  }

  private parseProd(): Expr {
    let left = this.parseUnary();
    while (this.op() === "*" || this.op() === "/" || this.op() === "%") {
      const op = (this.eat() as { v: string }).v;
      left = { k: "bin", op, left, right: this.parseUnary() };
    }
    return left;
  }

  private parseUnary(): Expr {
    if (this.eatOp("-")) return { k: "unary", op: "-", expr: this.parseUnary() };
    if (this.eatOp("!")) return { k: "unary", op: "!", expr: this.parseUnary() };
    return this.parsePower();
  }

  private parsePower(): Expr {
    const left = this.parsePostfix();
    if (this.eatOp("**")) return { k: "bin", op: "**", left, right: this.parseUnary() };
    return left;
  }

  private parsePostfix(): Expr {
    let expr = this.parsePrimary();
    while (this.eatOp("[")) {
      const index = this.parseExpr();
      this.expectOp("]");
      expr = { k: "index", target: expr, index };
    }
    return expr;
  }

  private parsePrimary(): Expr {
    const t = this.cur();
    if (t.k === "num") {
      this.eat();
      return { k: "num", v: t.v };
    }
    if (t.k === "str") {
      this.eat();
      return { k: "str", v: t.v };
    }
    if (this.eatOp("(")) {
      const expr = this.parseExpr();
      this.expectOp(")");
      return expr;
    }
    if (this.eatOp("[")) {
      const items: Expr[] = [];
      this.skipNl();
      while (!this.eatOp("]")) {
        if (this.eof()) throw new Error("Unclosed array.");
        items.push(this.parseExpr());
        if (items.length > 500) throw new Error("Array is too large.");
        this.skipNl();
        this.eatOp(",");
        this.skipNl();
      }
      return { k: "arr", items };
    }
    if (t.k === "id") {
      const name = t.v;
      this.eat();
      if (name === "true") return { k: "bool", v: true };
      if (name === "false") return { k: "bool", v: false };
      if (name === "null") return { k: "null" };
      if (this.eatOp("(")) {
        const args: Expr[] = [];
        this.skipNl();
        while (!this.eatOp(")")) {
          if (this.eof()) throw new Error("Unclosed call.");
          args.push(this.parseExpr());
          this.skipNl();
          this.eatOp(",");
          this.skipNl();
        }
        return { k: "call", name, args };
      }
      return { k: "var", name };
    }
    throw new Error("Expected an expression.");
  }

  private cur(): Tok {
    return this.toks[this.i] ?? { k: "eof" };
  }
  private eat(): Tok {
    const t = this.cur();
    this.i += 1;
    return t;
  }
  skipNl(): void {
    while (this.cur().k === "nl") this.i += 1;
  }
  private op(): string | null {
    const t = this.cur();
    return t.k === "op" ? t.v : null;
  }
  private eatOp(v: string): boolean {
    if (this.op() === v) {
      this.i += 1;
      return true;
    }
    return false;
  }
  private expectOp(v: string): void {
    if (!this.eatOp(v)) throw new Error(`Expected "${v}".`);
  }
  private eatId(): string {
    const t = this.cur();
    if (t.k !== "id") throw new Error("Expected a name.");
    this.i += 1;
    return t.v;
  }
  private idIs(v: string): boolean {
    const t = this.cur();
    return t.k === "id" && t.v === v;
  }
}

function format(value: Value): string {
  if (value === null) return "null";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "NaN";
    if (Number.isInteger(value)) return String(value);
    return String(Math.round(value * 1e10) / 1e10);
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return value;
  return `[${value.map(format).join(", ")}]`;
}

function truthy(value: Value): boolean {
  return !(value === null || value === false || value === 0 || value === "");
}

function asNum(value: Value, op: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`"${op}" expects a number.`);
  }
  return value;
}

function numsOf(args: Value[], name: string): number[] {
  if (args.length === 1 && Array.isArray(args[0])) return args[0].map((v) => asNum(v, name));
  if (!args.length) throw new Error(`"${name}" expects a value.`);
  return args.map((v) => asNum(v, name));
}

function callFn(name: string, args: Value[], io: IO): Value {
  io.tick();
  switch (name) {
    case "abs":
      return Math.abs(asNum(args[0], name));
    case "sqrt": {
      const n = asNum(args[0], name);
      if (n < 0) throw new Error("sqrt of a negative number.");
      return Math.sqrt(n);
    }
    case "round":
      return Math.round(asNum(args[0], name));
    case "floor":
      return Math.floor(asNum(args[0], name));
    case "ceil":
      return Math.ceil(asNum(args[0], name));
    case "min":
      return Math.min(...numsOf(args, name));
    case "max":
      return Math.max(...numsOf(args, name));
    case "sum":
      return numsOf(args, name).reduce((a, b) => a + b, 0);
    case "len": {
      const v = args[0];
      if (typeof v === "string" || Array.isArray(v)) return v.length;
      throw new Error("len expects a string or an array.");
    }
    case "str":
      return format(args[0] ?? null);
    case "num": {
      const n = typeof args[0] === "number" ? args[0] : Number(args[0]);
      if (!Number.isFinite(n)) throw new Error("num could not parse that value.");
      return n;
    }
    case "range": {
      let start = 0;
      let end = 0;
      if (args.length === 1) end = asNum(args[0], name);
      else if (args.length === 2) {
        start = asNum(args[0], name);
        end = asNum(args[1], name);
      } else throw new Error("range expects 1 or 2 arguments.");
      if (!Number.isInteger(start) || !Number.isInteger(end)) throw new Error("range expects integers.");
      if (end < start) throw new Error("range end is before start.");
      if (end - start > 5000) throw new Error("range is too large.");
      const out: Value[] = [];
      for (let n = start; n < end; n += 1) out.push(n);
      return out;
    }
    case "print":
      io.prints.push(format(args[0] ?? null));
      if (io.prints.join("\n").length > MAX_OUTPUT) throw new Error("Output is too long.");
      return null;
    default:
      throw new Error(`Unknown function "${name}".`);
  }
}

function evalExpr(expr: Expr, env: Map<string, Value>, io: IO): Value {
  switch (expr.k) {
    case "num":
    case "str":
    case "bool":
      return expr.v;
    case "null":
      return null;
    case "var": {
      if (!env.has(expr.name)) throw new Error(`Unknown name "${expr.name}".`);
      return env.get(expr.name) ?? null;
    }
    case "arr":
      return expr.items.map((item) => evalExpr(item, env, io));
    case "index": {
      const target = evalExpr(expr.target, env, io);
      const index = evalExpr(expr.index, env, io);
      if (!Array.isArray(target)) throw new Error("Only arrays can be indexed.");
      if (typeof index !== "number" || !Number.isInteger(index)) throw new Error("Index must be an integer.");
      if (index < 0 || index >= target.length) throw new Error("Index out of range.");
      return target[index] ?? null;
    }
    case "call":
      return callFn(expr.name, expr.args.map((arg) => evalExpr(arg, env, io)), io);
    case "unary": {
      const v = evalExpr(expr.expr, env, io);
      if (expr.op === "!") return !truthy(v);
      return -asNum(v, "-");
    }
    case "bin":
      return evalBin(expr.op, expr.left, expr.right, env, io);
    default:
      return null;
  }
}

function evalBin(op: string, left: Expr, right: Expr, env: Map<string, Value>, io: IO): Value {
  if (op === "&&") {
    const l = evalExpr(left, env, io);
    return truthy(l) ? evalExpr(right, env, io) : l;
  }
  if (op === "||") {
    const l = evalExpr(left, env, io);
    return truthy(l) ? l : evalExpr(right, env, io);
  }
  const l = evalExpr(left, env, io);
  const r = evalExpr(right, env, io);
  if (op === "+") {
    if (typeof l === "string" || typeof r === "string") {
      const s = format(l) + format(r);
      if (s.length > MAX_OUTPUT) throw new Error("String is too long.");
      return s;
    }
    return asNum(l, "+") + asNum(r, "+");
  }
  if (op === "==" || op === "!=") {
    const same =
      (typeof l === "number" && typeof r === "number" && l === r) ||
      (typeof l === "string" && typeof r === "string" && l === r) ||
      (typeof l === "boolean" && typeof r === "boolean" && l === r) ||
      (l === null && r === null);
    return op === "==" ? same : !same;
  }
  const a = asNum(l, op);
  const b = asNum(r, op);
  switch (op) {
    case "-":
      return a - b;
    case "*":
      return a * b;
    case "/":
      if (b === 0) throw new Error("Division by zero.");
      return a / b;
    case "%":
      if (b === 0) throw new Error("Division by zero.");
      return a % b;
    case "**":
      return a ** b;
    case "<":
      return a < b;
    case ">":
      return a > b;
    case "<=":
      return a <= b;
    case ">=":
      return a >= b;
    default:
      throw new Error(`Unknown operator "${op}".`);
  }
}

function exec(stmt: Stmt, env: Map<string, Value>, io: IO): Value {
  io.tick();
  switch (stmt.k) {
    case "let": {
      if (env.has(stmt.name)) throw new Error(`"${stmt.name}" already exists.`);
      const value = evalExpr(stmt.expr, env, io);
      env.set(stmt.name, value);
      return value;
    }
    case "assign": {
      if (!env.has(stmt.name)) throw new Error(`Unknown name "${stmt.name}".`);
      const value = evalExpr(stmt.expr, env, io);
      env.set(stmt.name, value);
      return value;
    }
    case "expr":
      return evalExpr(stmt.expr, env, io);
    case "if": {
      const branch = truthy(evalExpr(stmt.cond, env, io)) ? stmt.then : stmt.else;
      let last: Value = null;
      for (const child of branch) last = exec(child, env, io);
      return last;
    }
    case "for": {
      const list = evalExpr(stmt.iter, env, io);
      if (!Array.isArray(list)) throw new Error("for expects an array. Use range() for numbers.");
      const had = env.has(stmt.name);
      const prev = env.get(stmt.name) ?? null;
      let last: Value = null;
      for (const item of list) {
        io.tick();
        env.set(stmt.name, item);
        for (const child of stmt.body) last = exec(child, env, io);
      }
      if (had) env.set(stmt.name, prev);
      else env.delete(stmt.name);
      return last;
    }
    default:
      return null;
  }
}

function runParsed(stmts: Stmt[]): ScriptResult {
  const env = new Map<string, Value>();
  const prints: string[] = [];
  let steps = 0;
  const io: IO = {
    prints,
    tick: () => {
      steps += 1;
      if (steps > MAX_STEPS) throw new Error("Step limit exceeded.");
    },
  };
  let last: Value = null;
  for (const stmt of stmts) last = exec(stmt, env, io);
  const output = (prints.length ? prints.join("\n") : format(last)).slice(0, MAX_OUTPUT);
  return { ok: true, output };
}

function fail(err: unknown): ScriptResult {
  return { ok: false, error: err instanceof Error ? err.message : "Script failed." };
}

export function runScript(source: string): ScriptResult {
  if (source.length > MAX_SOURCE) return { ok: false, error: `Script exceeds ${MAX_SOURCE} characters.` };
  try {
    const parser = new Parser(tokenize(source));
    return runParsed(parser.parseProgram());
  } catch (err) {
    return fail(err);
  }
}

/** Single expression, no statements. Used by the calculator tool. */
export function evaluateExpression(expression: string): ScriptResult {
  if (expression.length > 500) return { ok: false, error: "Expression is too long." };
  try {
    const parser = new Parser(tokenize(expression));
    const expr = parser.parseExpr();
    parser.skipNl();
    if (!parser.eof()) return { ok: false, error: "Unexpected trailing input." };
    const env = new Map<string, Value>();
    let steps = 0;
    const value = evalExpr(expr, env, {
      prints: [],
      tick: () => {
        steps += 1;
        if (steps > 200) throw new Error("Expression is too complex.");
      },
    });
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return { ok: false, error: "Expression must evaluate to a finite number." };
    }
    return { ok: true, output: format(value) };
  } catch (err) {
    return fail(err);
  }
}
