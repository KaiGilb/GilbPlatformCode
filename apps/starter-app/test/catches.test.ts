// @vitest-environment node
// Rule_Code_fail-loud.Catch: each catch block, each .catch(handler) and each second argument of .then(ok, handler) under src/ must throw,
// return the caught error (alone or inside a returned value), or pass it to a call such as console.error. A line
// "// dropped on purpose: <why>" directly above the handler passes it. This counts as the Meter 'error-not-rethrown-returned-or-logged' does.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const CONVERSIONS = new Set(["String", "Number", "Boolean", "JSON.stringify"]);
const LOOKS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.LessThanToken, ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.LessThanEqualsToken, ts.SyntaxKind.GreaterThanEqualsToken,
  ts.SyntaxKind.InstanceOfKeyword, ts.SyntaxKind.InKeyword,
]);
const MESSAGE = "catch drops the error: throw it on with it as cause, return it, or log it (Rule_Code_fail-loud.Catch)";

const isFunction = (n: ts.Node) => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n);

function addNames(name: ts.BindingName | undefined, into: Set<string>): void {
  if (!name) return;
  if (ts.isIdentifier(name)) into.add(name.text);
  else for (const e of name.elements) if (ts.isBindingElement(e)) addNames(e.name, into);
}

/** True when the identifier reads a variable, not when it names a property or a declaration. */
function isReference(id: ts.Identifier): boolean {
  const p = id.parent;
  if (ts.isPropertyAccessExpression(p) && p.name === id) return false;
  if (ts.isPropertyAssignment(p) && p.name === id) return false;
  if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p)) && p.name === id) return false;
  return !ts.isCatchClause(p);
}

/** True when `parent` only looks at `child`: a condition, a comparison, typeof or !. The answer is a yes or no, not the error. */
function onlyLooks(parent: ts.Node, child: ts.Node): boolean {
  if ((ts.isIfStatement(parent) || ts.isWhileStatement(parent) || ts.isDoStatement(parent) || ts.isSwitchStatement(parent)) && parent.expression === child) return true;
  if ((ts.isConditionalExpression(parent) || ts.isForStatement(parent)) && parent.condition === child) return true;
  if (ts.isBinaryExpression(parent)) return LOOKS.has(parent.operatorToken.kind);
  return ts.isTypeOfExpression(parent) || (ts.isPrefixUnaryExpression(parent) && parent.operator === ts.SyntaxKind.ExclamationToken);
}

/** How one use of the error sits: only looked at, passed on ("out"), copied into a variable ("carrier"), or kept by nothing. */
function useOf(id: ts.Identifier, body: ts.Node, expressionBody: boolean): "inspect" | "out" | "carrier" | "none" {
  let [looks, inCall, inReturn, assigned, carrier] = [false, false, false, false, false];
  let child: ts.Node = id;
  for (let parent = id.parent; parent && child !== body; parent = parent.parent) {
    looks ||= onlyLooks(parent, child);
    if ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression !== child) {
      inCall ||= ts.isCallExpression(parent) && !CONVERSIONS.has(parent.expression.getText());
    }
    inReturn ||= ts.isReturnStatement(parent);
    assigned ||= ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.right === child;
    if (ts.isVariableDeclaration(parent) && parent.initializer === child) {
      carrier = true;
      break;
    }
    child = parent;
  }
  if (looks) return "inspect";
  if (inCall) return "out";
  if (carrier) return "carrier";
  return inReturn || expressionBody || assigned ? "out" : "none";
}

/** True when an expression builds an error result: { error }, { ok: false }, new Error(...), Promise.reject(...). */
function holdsErrorResult(expression: ts.Node): boolean {
  let found = false;
  const visit = (node: ts.Node): void => {
    if (found || isFunction(node)) return;
    if (ts.isObjectLiteralExpression(node)) {
      for (const p of node.properties) {
        const key = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : "";
        found ||= ["error", "errors", "err"].includes(key);
        found ||= ["ok", "success"].includes(key) && ts.isPropertyAssignment(p) && p.initializer.kind === ts.SyntaxKind.FalseKeyword;
      }
    }
    if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && /Error$|^Promise\.reject$/.test(node.expression.getText())) found = true;
    ts.forEachChild(node, visit);
  };
  visit(expression);
  return found;
}

/** The names that carry the error: the caught names and each variable built from one (const msg = String(e)), unless it only looks at it. */
function carriers(body: ts.Node, caught: Set<string>): Set<string> {
  const names = new Set(caught);
  const carries = (initializer: ts.Node, declaration: ts.Node): boolean => {
    let found = false;
    const visit = (n: ts.Node): void => {
      if (ts.isIdentifier(n) && names.has(n.text) && isReference(n) && useOf(n, declaration, false) !== "inspect") found = true;
      ts.forEachChild(n, visit);
    };
    visit(initializer);
    return found;
  };
  for (let before = -1; names.size > 0 && names.size !== before; ) {
    before = names.size;
    const visit = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && n.initializer && carries(n.initializer, n)) addNames(n.name, names);
      ts.forEachChild(n, visit);
    };
    visit(body);
  }
  return names;
}

/** True when the handler body throws, returns an error result, or passes the caught error on (to a call, a return or a store). */
function keepsError(body: ts.Node, expressionBody: boolean, caught: Set<string>): boolean {
  const names = carriers(body, caught);
  let kept = expressionBody && holdsErrorResult(body);
  const visit = (node: ts.Node, nested: boolean): void => {
    if (!nested && ts.isThrowStatement(node)) kept = true;
    if (!nested && ts.isReturnStatement(node) && node.expression && holdsErrorResult(node.expression)) kept = true;
    if (ts.isIdentifier(node) && names.has(node.text) && isReference(node) && useOf(node, body, expressionBody) === "out") kept = true;
    const inner = nested || (node !== body && isFunction(node));
    ts.forEachChild(node, (child) => visit(child, inner));
  };
  visit(body, false);
  return kept;
}

/** The handler of a .catch(handler) or .then(ok, handler) call, without its parentheses; undefined when there is none or it is null or undefined. */
function promiseHandler(node: ts.Node): ts.Expression | undefined {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return undefined;
  const name = node.expression.name.text;
  let handler = name === "catch" ? node.arguments[0] : name === "then" ? node.arguments[1] : undefined;
  while (handler && ts.isParenthesizedExpression(handler)) handler = handler.expression;
  if (!handler || handler.kind === ts.SyntaxKind.NullKeyword) return undefined;
  return ts.isIdentifier(handler) && handler.text === "undefined" ? undefined : handler;
}

/** Whether the handler keeps the error. A function given by name (.catch(console.error)) gets the error, so it counts as kept. */
function promiseHandlerKeeps(handler: ts.Expression): boolean {
  if (!ts.isArrowFunction(handler) && !ts.isFunctionExpression(handler)) return true;
  const caught = new Set<string>();
  addNames(handler.parameters[0]?.name, caught);
  return keepsError(handler.body, !ts.isBlock(handler.body), caught);
}

/** Every catch block, .catch handler and .then second argument of the file: the line it starts on, and whether it keeps the error. */
function handlersIn(file: ts.SourceFile): { line: number; kept: boolean }[] {
  const found: { line: number; kept: boolean }[] = [];
  const lineOf = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  const visit = (node: ts.Node): void => {
    if (ts.isCatchClause(node)) {
      const caught = new Set<string>();
      addNames(node.variableDeclaration?.name, caught);
      found.push({ line: lineOf(node), kept: keepsError(node.block, false, caught) });
    }
    const handler = promiseHandler(node);
    if (handler && ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      found.push({ line: lineOf(node.expression.name), kept: promiseHandlerKeeps(handler) });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** The lines of the handlers in `text` that drop the caught error and have no "// dropped on purpose: <why>" line directly above. */
export function droppedHandlers(fileName: string, text: string): number[] {
  const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const file = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind);
  const lines = text.split("\n");
  return handlersIn(file)
    .filter((h) => !h.kept && !/^\s*\/\/\s*dropped on purpose:\s*\S/.test(lines[h.line - 2] ?? ""))
    .map((h) => h.line);
}

describe("every catch under src/ keeps the error it caught", () => {
  it("has no catch block, .catch handler or .then second argument that drops the error", () => {
    const src = resolve(process.cwd(), "src");
    const files = readdirSync(src, { recursive: true })
      .map((f) => String(f).replaceAll("\\", "/"))
      .filter((f) => /\.tsx?$/.test(f) && !/\.d\.ts$/.test(f) && !/\.(test|spec)\.tsx?$/.test(f))
      .sort();
    expect(files.length).toBeGreaterThan(0);
    const bad = files.flatMap((f) => droppedHandlers(f, readFileSync(join(src, f), "utf8")).map((line) => `src/${f}:${line} ${MESSAGE}`));
    expect(bad.join("\n")).toBe("");
  });
});

describe("droppedHandlers on planted code", () => {
  const flagged = (body: string) => droppedHandlers("a.ts", `async function f() {\n${body}\n}`);

  it("flags a handler that drops the error", () => {
    expect(flagged("try { a() } catch { return null }")).toEqual([2]);
    expect(flagged("await p.catch(() => setFailed(true))")).toEqual([2]);
    expect(flagged("try { a() } catch (e) { console.error('failed') }")).toEqual([2]);
    expect(flagged("await p.then(ok, () => setFailed(true))")).toEqual([2]);
    expect(flagged("try { a() } catch (e) { if (isAbort(e)) return }")).toEqual([2]);
  });

  it("passes a handler that throws, returns or logs the error", () => {
    expect(flagged("try { a() } catch (e) { throw new Error('x', { cause: e }) }")).toEqual([]);
    expect(flagged("try { a() } catch (e) { return { ok: false, cause: e } }")).toEqual([]);
    expect(flagged("await p.catch((e) => console.error(e))")).toEqual([]);
    expect(flagged("await p.then(ok, (e) => console.error(e))")).toEqual([]);
  });

  it("passes a handler with a dropped-on-purpose comment directly above it", () => {
    expect(flagged("// dropped on purpose: the file may be gone\ntry { a() } catch { return null }")).toEqual([]);
    expect(flagged("// dropped on purpose: the file may be gone\n\ntry { a() } catch { return null }")).toEqual([4]);
  });
});
