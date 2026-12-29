import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

const parse = file => ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const files = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
  ? files(path.join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [path.join(dir, entry.name)] : []);

export function untranslated() {
  const known = new Set();
  for (const file of ["language", "interface-labels", "french-labels"]) {
    const visit = node => {
      if (ts.isPropertyAssignment(node) && ts.isStringLiteralLike(node.initializer)) known.add(node.name.text).add(node.initializer.text);
      ts.forEachChild(node, visit);
    };
    visit(parse(`client/src/lib/${file}.ts`));
  }
  const missing = [];
  for (const file of files("client/src")) {
    const source = parse(file);
    // These components carry both languages inline: t(french, english).
    const literal = node => {
      if (ts.isStringLiteralLike(node) && /[A-Za-z]{3}/.test(node.text) && !known.has(node.text)) missing.push(`${file}|${node.text}`);
      else if (ts.isConditionalExpression(node)) { literal(node.whenTrue); literal(node.whenFalse); }
    };
    const visit = node => {
      if (ts.isCallExpression(node) && node.expression.getText(source) === "t" && node.arguments.length === 1) literal(node.arguments[0]);
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return [...new Set(missing)];
}

test("every interface text exists in French and in English", () => assert.deepEqual(untranslated(), []));

test("every name, description and advice of the owner console exists in French", () => {
  const { consoleFrench } = Function(ts.transpile(fs.readFileSync("client/src/lib/console-text.ts", "utf8").replace(/^import .*$/gm, "").replace(/^export const consoleText.*$/m, "").replace("export const", "const")) + "; return { consoleFrench };")();
  const missing = [], source = parse("server/backdesk-console.ts");
  const visit = node => {
    if (ts.isPropertyAssignment(node)) {
      const name = node.name.getText(source), value = node.initializer;
      if (["label", "description", "area", "action"].includes(name) && ts.isStringLiteral(value)) missing.push(value.text);
      if (name === "actions" && ts.isArrayLiteralExpression(value)) for (const item of value.elements) if (ts.isStringLiteral(item)) missing.push(item.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const others = fs.readFileSync("client/src/lib/server-text.ts", "utf8");
  assert.ok(missing.length > 80);
  assert.deepEqual([...new Set(missing)].filter(text => !Object.hasOwn(consoleFrench, text) && !others.includes(`"${text}": `)), []);
});

test("every fixed answer of the server exists in French", () => {
  const french = new Set();
  for (const file of ["server-text", "server-messages"]) {
    const visit = node => { if (ts.isPropertyAssignment(node)) french.add(node.name.text); ts.forEachChild(node, visit); };
    visit(parse(`client/src/lib/${file}.ts`));
  }
  const missing = new Set();
  for (const file of files("server")) {
    const visit = node => {
      if (ts.isPropertyAssignment(node) && node.name.text === "message" && ts.isStringLiteral(node.initializer)) {
        const text = node.initializer.text;
        if (!french.has(text) && !text.includes(" / ") && !/^Failed to /.test(text) && !/[éèàçêùôî]|\b(boutique|invalide|vente)\b/i.test(text)) missing.add(text);
      }
      ts.forEachChild(node, visit);
    };
    visit(parse(file));
  }
  assert.deepEqual([...missing], []);
});
