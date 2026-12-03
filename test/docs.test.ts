/**
 * The doc-comment ratchet: what counts as documented. The check is one regex over
 * lines, and a regex that stops matching reads zero, which looks exactly like
 * success. These tests are what notice.
 */
import { describe, it, expect } from "vitest";
import {
  DOC_COMMENT_MAX_LINES,
  docsBaselineEntry,
  evaluateDocs,
  measureDocs,
  oversizedDocsInFile,
  undocumentedInFile,
} from "../src/metrics/docs.js";
import { fakeExec, ok, tempRepo } from "./helpers.js";

const TERMINATOR = "*".concat("/");

describe("what it counts as an export worth documenting", () => {
  it("finds a bare exported function", () => {
    expect(undocumentedInFile("export function findUser() {}", "a.ts")).toEqual(["a.ts:1 findUser"]);
  });

  it("finds an async one, a class, and an arrow const", () => {
    const source = [
      "export async function load() {}",
      "export class Store {}",
      "export const send = async (to: string) => {};",
    ].join("\n");

    expect(undocumentedInFile(source, "a.ts")).toEqual([
      "a.ts:1 load",
      "a.ts:2 Store",
      "a.ts:3 send",
    ]);
  });

  it("leaves alone the exports that have no body to explain", () => {
    // A doc comment demanded above a constant is a comment that says "the
    // constant". Types and re-exports describe themselves by name.
    const source = [
      "export const LIMIT = 500;",
      "export type Ticket = { id: number };",
      "export interface Env { DB: unknown }",
      'export { helper } from "./helper.js";',
      "export default function () {}",
    ].join("\n");

    expect(undocumentedInFile(source, "a.ts")).toEqual([]);
  });

  it("ignores a function that is not exported", () => {
    expect(undocumentedInFile("function internal() {}", "a.ts")).toEqual([]);
  });
});

describe("what it counts as documented", () => {
  it("accepts a block comment", () => {
    const source = ["/**", " * Finds a user.", ` ${TERMINATOR}`, "export function findUser() {}"].join("\n");
    expect(undocumentedInFile(source, "a.ts")).toEqual([]);
  });

  it("accepts a single-line comment", () => {
    expect(undocumentedInFile("// Finds a user.\nexport function findUser() {}", "a.ts")).toEqual([]);
  });

  it("accepts a block comment whose text and terminator share a line", () => {
    expect(undocumentedInFile(`/** Finds a user. ${TERMINATOR}\nexport function findUser() {}`, "a.ts")).toEqual([]);
  });

  it("looks past blank lines and decorators", () => {
    const source = [
      "// Finds a user.",
      "",
      "@deprecated",
      "export function findUser() {}",
    ].join("\n");
    expect(undocumentedInFile(source, "a.ts")).toEqual([]);
  });

  it("does not accept a comment that belongs to something else", () => {
    // A comment two statements up documents that statement, not this one.
    const source = [
      "// Documents the constant.",
      "const LIMIT = 5;",
      "export function findUser() {}",
    ].join("\n");
    expect(undocumentedInFile(source, "a.ts")).toEqual(["a.ts:3 findUser"]);
  });

  it("counts an export on line 1 with nothing above it", () => {
    // The walk-back runs off the top of the file; it must not read that as a
    // comment, and it must not throw either.
    expect(undocumentedInFile("export function first() {}", "a.ts")).toEqual(["a.ts:1 first"]);
  });

  it("survives empty and absent input", () => {
    expect(undocumentedInFile("", "a.ts")).toEqual([]);
    expect(undocumentedInFile(undefined, "a.ts")).toEqual([]);
  });
});

describe("which files are in scope", () => {
  const target = {
    paths: ["src"],
    extensions: [".ts"],
    maxLines: 8,
    size: { enabled: true, paths: ["src", "app"], extensions: [".ts", ".tsx"] },
  };
  const bare = "export function f() {}";
  const sprawl = docOf(9, "function g() {}");

  it("demands docs in production files only, and sizes comments across the size paths", () => {
    const root = tempRepo({
      "src/db/users.ts": bare,
      "src/db/users.test.ts": bare,
      "src/db/migrations/001_x.ts": bare,
      "app/Page.tsx": sprawl,
      "test/helpers/fixture.ts": sprawl,
    });
    const listed = "src/db/users.ts\0src/db/users.test.ts\0src/db/migrations/001_x.ts\0app/Page.tsx\0test/helpers/fixture.ts\0";
    const { exec } = fakeExec({ "ls-files": () => ok(listed) });
    expect(measureDocs(exec, root, target)).toEqual({
      undocumented: ["src/db/users.ts:1 f"],
      oversized: ["app/Page.tsx:12 g (9 lines)"],
    });
  });

  it("skips the size scan when the size check is off", () => {
    const { exec, calls } = fakeExec({ "ls-files": () => ok("") });
    expect(measureDocs(exec, tempRepo(), { ...target, size: { ...target.size, enabled: false } })).toEqual({ undocumented: [], oversized: null });
    expect(calls).toHaveLength(1);
  });
});

describe("evaluateDocs", () => {
  const levels = (r: ReturnType<typeof evaluateDocs>) => r.findings.map((x) => x.level);
  const base = { undocumented: 2, maxLines: 8, oversized: 1 };

  it("passes at or under the baseline", () => {
    expect(levels(evaluateDocs({ undocumented: ["a", "b"], oversized: [] }, 8, base))).toEqual(["pass"]);
  });

  it("blocks when undocumented exports grow, and names them, because a count is not a to-do", () => {
    const r = evaluateDocs({ undocumented: ["a.ts:1 x", "a.ts:2 y", "a.ts:3 z"], oversized: [] }, 8, base);
    expect(r.findings[0]?.message).toMatch(/3 > baseline 2/);
    expect(r.findings.slice(1).map((x) => x.message)).toEqual(["  undocumented: a.ts:1 x", "  undocumented: a.ts:2 y", "  undocumented: a.ts:3 z"]);
  });

  it("blocks when oversized doc comments grow", () => {
    const r = evaluateDocs({ undocumented: [], oversized: ["a.ts:9 f (12 lines)", "b.ts:3 g (9 lines)"] }, 8, base);
    expect(levels(r)).toEqual(["blocking", "blocking", "blocking"]);
    expect(r.findings[0]?.message).toMatch(/over 8 lines increased: 2 > baseline 1/);
  });

  it("blocks when the baseline predates the size check, rather than reading it as zero", () => {
    const r = evaluateDocs({ undocumented: [], oversized: ["a.ts:9 f (12 lines)"] }, 8, { undocumented: 5 });
    expect(levels(r)).toEqual(["blocking"]);
    expect(r.findings[0]?.message).toMatch(/--update-baseline/);
  });

  it("blocks when there is no baseline, since turning the metric on comes with freezing it", () => {
    expect(levels(evaluateDocs({ undocumented: [], oversized: null }, 8, undefined))).toEqual(["blocking"]);
  });

  it("freezes the counts, and the size limit they were counted against", () => {
    expect(docsBaselineEntry({ undocumented: ["a"], oversized: [] }, 8)).toEqual({ undocumented: 1, maxLines: 8, oversized: 0 });
    expect(docsBaselineEntry({ undocumented: ["a"], oversized: null }, 8)).toEqual({ undocumented: 1 });
  });
});

/** A doc block with `n` text lines, above `decl`. */
function docOf(n: number, decl: string): string {
  const body = Array.from({ length: n }, (_, i) => ` * line ${i + 1}`);
  return ["/**", ...body, ` ${TERMINATOR}`, decl].join("\n");
}

describe("the doc-comment size limit", () => {
  it("is eight lines of text", () => {
    expect(DOC_COMMENT_MAX_LINES).toBe(8);
  });

  it("passes a comment at the limit and flags one over it", () => {
    expect(oversizedDocsInFile(docOf(8, "export function fits() {}"), "a.ts")).toEqual([]);
    expect(oversizedDocsInFile(docOf(9, "export function sprawls() {}"), "a.ts")).toEqual(["a.ts:12 sprawls (9 lines)"]);
  });

  it("covers internal helpers, indented ones, classes and arrow consts, not only exports", () => {
    const source = [
      docOf(9, "function helper() {}"),
      docOf(9, "  const nested = (a: number) => a;"),
      docOf(9, "export default async function main() {}"),
      docOf(9, "class Store {}"),
    ].join("\n");
    expect(oversizedDocsInFile(source, "a.ts").map((l) => l.split(" ")[1])).toEqual(["helper", "nested", "main", "Store"]);
  });

  it("counts text, not delimiters, blank lines or the star gutter", () => {
    const source = ["/**", " * one", " *", " * two", ` ${TERMINATOR}`, "function f() {}"].join("\n");
    expect(oversizedDocsInFile(source, "a.ts", 1)).toEqual(["a.ts:6 f (2 lines)"]);
    expect(oversizedDocsInFile(`/** one-liner ${TERMINATOR}\nfunction g() {}`, "a.ts", 0)).toEqual(["a.ts:2 g (1 lines)"]);
  });

  it("ignores line comments and plain block comments, which are not doc comments", () => {
    const lines = Array.from({ length: 12 }, () => "// note");
    expect(oversizedDocsInFile([...lines, "function f() {}"].join("\n"), "a.ts")).toEqual([]);
    const plain = ["/*", ...Array.from({ length: 12 }, () => " * note"), ` ${TERMINATOR}`, "function f() {}"].join("\n");
    expect(oversizedDocsInFile(plain, "a.ts")).toEqual([]);
  });

  it("reads a Windows checkout the same as a Unix one", () => {
    expect(oversizedDocsInFile(docOf(9, "function f() {}").replace(/\n/g, "\r\n"), "a.ts")).toHaveLength(1);
  });
});
