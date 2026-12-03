/**
 * Tests for the type-escape ratchet. They lean on one theme: a metric that
 * counts prose about itself is worse than no metric, and the cases below caught
 * that in both directions.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  countEscapes,
  countInSource,
  directiveSuppressions,
  escapeBaselineEntry,
  evaluateTypeEscapes,
  grewAgainst,
  measureTypeEscapes,
  splitSource,
  stripCode,
  CODE_ESCAPES,
} from "../src/metrics/type-escapes.js";
import { fakeExec, ok, tempRepo } from "./helpers.js";

const helper = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "metrics", "type-escapes.ts"), "utf8");

describe("splitting code from comments", () => {
  it("keeps code and drops a line comment", () => {
    const { code } = splitSource("const a = 1; // as any\nconst b = 2;");
    expect(code).toContain("const a = 1;");
    expect(code).toContain("const b = 2;");
    expect(code).not.toContain("as any");
  });

  it("drops a block comment without eating the code after it", () => {
    const { code } = splitSource("/* as any */ const a = 1;");
    expect(code.trim()).toBe("const a = 1;");
  });

  it("does not treat the // in a URL as the start of a comment", () => {
    // The naive regex version eats from `//` to the end of the line.
    const { code } = splitSource('fetch("https://x.dev/a"); const a: any = 1;');
    expect(code).toContain("const a");
    expect(code).toContain(": any");
  });

  it("ignores an escaped quote inside a string", () => {
    const { code } = splitSource('const s = "a \\" as any"; const b = 2;');
    expect(code).toContain("const b = 2;");
    expect(code).not.toContain("as any");
  });

  it("drops a string's contents but keeps its delimiters", () => {
    // Two jobs. `x as"y"` must not fuse into a token, so something has to stay
    // in place of the contents — and what stays is the quote itself, because a
    // `/` after a quote is division. That is what keeps `<img src="x" />` from
    // reading as the start of a regex.
    const { code } = splitSource('const x = y as"s"; const z: unknown = 1;');
    expect(code).toContain('as""');
    expect(code).not.toMatch(/as\s*unknown/);
  });

  it("handles a template literal containing a brace and a quote", () => {
    const { code } = splitSource("const s = `a ${x} ' b`; const c = 3;");
    expect(code).toContain("const c = 3;");
  });

  describe("regex literals", () => {
    /*
     * `/["']/` read as division followed by a string put the scanner in
     * string state, swallowing real code up to the next quote. The first case
     * below is an escape the old scanner could not see.
     */
    const DQ = String.fromCharCode(34);
    const SQ = String.fromCharCode(39);

    it("sees an escape after a regex containing quotes", () => {
      expect(countInSource(`const re = /[${DQ}${SQ}]/g; const x = y as any;`).counts.asAny).toBe(1);
    });

    it("sees an escape after a regex that is a lone apostrophe", () => {
      expect(countInSource(`const re = /${SQ}/; const z = w as unknown as T;`).total).toBe(1);
    });

    it("does not count an escape written inside a regex body", () => {
      // The other direction: the pattern `/as any/` is not a use of `any`.
      expect(countInSource("const re = /as any/;").total).toBe(0);
    });

    it("treats a slash after a value as division, not as a pattern", () => {
      expect(countInSource("const r = a / b; const bad = z as any;").counts.asAny).toBe(1);
    });

    it("survives an escaped slash inside a regex", () => {
      expect(countInSource("const re = /https:\\/\\/x/; const k = z as any;").counts.asAny).toBe(1);
    });

    it("treats a slash inside a character class as a literal", () => {
      // `/[/]/` — the class makes the middle slash content, so a scanner that
      // ends the regex there is left parsing `]/` as code.
      expect(countInSource("const re = /[/]/; const k = z as any;").counts.asAny).toBe(1);
    });

    it("does not read a self-closing JSX tag as a pattern", () => {
      // `<img src="x" />` puts a slash after a value. The frontend is `.jsx`
      // and is in scope, so getting this wrong would eat components.
      expect(countInSource(`<img src=${DQ}x${DQ} /> <b>y</b>; const k = z as any;`).counts.asAny).toBe(1);
    });

    it("does not read a JSX closing tag as a pattern", () => {
      expect(countInSource("<div>a</div>; const k = z as any;").counts.asAny).toBe(1);
    });

    describe("positions where a pattern may open", () => {
      /*
       * Each shape has an odd apostrophe inside the pattern, because that is
       * what turns a misread (division instead of a regex) into lost code: the
       * apostrophe opens a string and the rest of the line disappears, with any
       * escape on it.
       */
      it.each([
        ["return", `return /isn${SQ}?t/.test(x); const k = y as any;`],
        ["an arrow body", `const f = () => /a${SQ}b/.test(x); const k = y as any;`],
        ["an array element", `const rs = [/a${SQ}/, /b/]; const k = y as any;`],
        ["typeof", `if (typeof /x${SQ}/ === ${DQ}object${DQ}) {} const k = y as any;`],
        ["an object value", `const o = { re: /a${SQ}/ }; const k = y as any;`],
        ["case", `case /a${SQ}/.source: break; const k = y as any;`],
      ])("finds an escape after a pattern in %s position", (_label, source) => {
        expect(countInSource(source).counts.asAny).toBe(1);
      });
    });
  });

  describe("template interpolations", () => {
    /*
     * Everything between backticks used to be string content, `${...}`
     * included, so an escape inside an interpolation counted zero. A ratchet
     * that reads low never fails, so nobody would have found out.
     */
    it("sees an escape inside an interpolation", () => {
      expect(countInSource("const s = `id=${row as any}`;").counts.asAny).toBe(1);
    });

    it("still ignores escape-looking text in the literal part", () => {
      expect(countInSource("const s = `as any is not code here`;").total).toBe(0);
    });

    it("does not lose the rest of the file to a brace inside an interpolation", () => {
      // The depth counter, not a flag. `${ {a:1}.a }` closes an inner brace
      // first, and popping there would leave everything after it in template
      // state — the whole-file failure this module keeps trying to have.
      expect(countInSource("const s = `a ${ {a:1}.a } b`; const k = z as any;").counts.asAny).toBe(1);
    });

    it("handles a template nested inside an interpolation", () => {
      expect(countInSource("const s = `a ${`b ${c as any}`} d`;").counts.asAny).toBe(1);
    });

    it("keeps counting after the template closes", () => {
      expect(countInSource("const s = `x`; const k = z as unknown as T;").counts.asUnknownAs).toBe(1);
    });
  });

  describe("recovering from a bad parse", () => {
    it("ends a quoted string at the newline, limiting any error to one line", () => {
      /*
       * The blast-radius limiter. JavaScript does not allow a raw newline
       * inside `'` or `"`, so a string state that is still open at end of line
       * is a scanner mistake by definition — and this is what turns the next
       * such mistake into one lost line instead of one lost file.
       */
      const DQ = String.fromCharCode(34);
      expect(countInSource(`const s = ${DQ}unterminated;\nconst k = z as any;\n`).counts.asAny).toBe(1);
    });

    it("still lets a template literal span lines, since those legitimately do", () => {
      expect(countInSource("const s = `a\nb as any c`;\nconst k = 1;\n").total).toBe(0);
    });
  });

  it("returns the comment bodies, not just the code", () => {
    const { comments } = splitSource("// hello\n/* world */");
    expect(comments.join("|")).toContain("hello");
    expect(comments.join("|")).toContain("world");
  });

  it("keeps a line comment that runs to end of file", () => {
    // Without the flush at the end of the loop, a directive on the last line of
    // a file with no trailing newline would be invisible.
    const { comments } = splitSource("const a = 1; // @ts-ignore");
    expect(comments.join("|")).toContain("@ts-ignore");
  });

  it("exposes stripCode as just the code half", () => {
    expect(stripCode("const a = 1; // x")).toBe(splitSource("const a = 1; // x").code);
  });

  it("survives null and undefined rather than throwing", () => {
    expect(stripCode(null)).toBe("");
    expect(stripCode(undefined)).toBe("");
  });
});

describe("counting code escapes", () => {
  it.each([
    ["as any", "const x = y as any;", "asAny"],
    ["as unknown as", "const x = y as unknown as Env;", "asUnknownAs"],
    ["explicit any", "function f(a: any) {}", "explicitAny"],
    ["any array", "const xs: any[] = [];", "anyArray"],
    ["generic any", "const m: Record<string, any> = {};", "genericAny"],
    ["Function type", "const f: Function = () => {};", "functionType"],
  ])("finds %s", (_label, source, key) => {
    expect(countInSource(source).counts[key]).toBe(1);
  });

  it("counts a double cast under its own name, not twice", () => {
    // `as unknown as Env` also contains no `as any`, but a careless pattern set
    // would double-count it and make the total meaningless.
    const { counts, total } = countInSource("const e = {} as unknown as Env;");
    expect(counts.asUnknownAs).toBe(1);
    expect(total).toBe(1);
  });

  it("does not count a variable that merely starts with any", () => {
    expect(countInSource("const anything: string = 'x';").total).toBe(0);
  });

  it("does not count the word any in prose", () => {
    expect(countInSource("// pass any value here\nconst a: string = 'x';").total).toBe(0);
  });

  it("omits a pattern from counts entirely when it does not appear", () => {
    // The gate compares per-pattern counts against the baseline; a key present
    // with zero and a key absent must not read as a change.
    expect(countInSource("const a: string = 'x';").counts).toEqual({});
  });

  it.each([
    ["a type parameter defaulting to any", "function f<T = any>(x: T) {}", "defaultAny"],
    ["extends any, which constrains to nothing", "function f<T extends any>(x: T) {}", "extendsAny"],
    ["satisfies any, which checks nothing", "const c = x satisfies any;", "satisfiesAny"],
  ])("finds %s", (_label, source, key) => {
    expect(countInSource(source).counts[key]).toBe(1);
  });

  describe("the object type, and why {} is not here", () => {
    it("counts object in a parameter position", () => {
      expect(countInSource("function f(content: object) {}").counts.objectType).toBe(1);
    });

    it("counts object as a field type", () => {
      expect(countInSource("type T = { a: object; b: string };").counts.objectType).toBe(1);
    });

    it("does not count a ternary whose else branch is a variable named object", () => {
      // `? null : object.body` is a ternary whose else branch is a variable
      // named `object`. A type-position terminator is required after the match,
      // and `.` is not one.
      expect(countInSource("const r = a ? null : object.body;").counts.objectType).toBeUndefined();
    });

    it("does not count the empty object type at all, in either sense", () => {
      // `{}` is forbidden as a type but deliberately not counted: without a
      // parser it cannot be told from an empty object VALUE (`properties: {}`,
      // the else branch of a ternary), and a check that cries wolf gets deleted.
      expect(countInSource("const s = { properties: {} };").total).toBe(0);
      expect(countInSource("const x: Record<string, never> = {};").total).toBe(0);
    });
  });

  it.each([
    ["a colon-annotated any array", "const xs: any[] = [];"],
    ["an as-cast any array", "const xs = y as any[];"],
  ])("counts %s once, not twice", (_label, source) => {
    // `: any[]` matched both `explicitAny` and `anyArray`, and `as any[]`
    // matched both `asAny` and `anyArray`. One escape adding 2 to the total
    // freezes the ratchet one notch looser than it reads. The existing tests
    // asserted only `counts.anyArray`, so they passed either way — the total
    // is the assertion that catches it.
    expect(countInSource(source).total).toBe(1);
  });

  it("counts both anys in a two-parameter generic", () => {
    // The trailing delimiter is a lookahead, so adjacent parameters do not
    // share one. Consuming it made `Map<any, any>` read as 1, which let
    // `Map<string, any>` become `Map<any, any>` with the per-pattern count
    // flat — an escape added, the ratchet clean.
    expect(countInSource("const m: Map<any, any> = new Map();").counts.genericAny).toBe(2);
  });

  it("counts three adjacent generic anys", () => {
    expect(countInSource("type T = Foo<any, any, any>;").counts.genericAny).toBe(3);
  });

  it("counts every code pattern the module exports, with nothing dead", () => {
    // A pattern added to CODE_ESCAPES and never matched by anything is a rule
    // nobody can tell is broken.
    const samples: Record<string, string> = {
      asAny: "y as any",
      asUnknownAs: "y as unknown as T",
      explicitAny: "a: any",
      anyArray: "any[]",
      genericAny: ", any>",
      unionAny: "| any",
      defaultAny: "= any",
      extendsAny: "extends any",
      satisfiesAny: "satisfies any",
      objectType: ": object;",
      functionType: ": Function",
    };
    for (const key of Object.keys(CODE_ESCAPES)) {
      expect(samples[key], `no sample for ${key} — add one`).toBeTypeOf("string");
      expect(countInSource(samples[key] ?? "").counts[key], key).toBe(1);
    }
  });
});

describe("counting suppression directives", () => {
  it.each([
    ["// @ts-ignore", "tsIgnore"],
    ["// @ts-nocheck", "tsNocheck"],
    ["// @ts-expect-error not typed yet", "tsExpectError"],
    ["/* eslint-disable no-explicit-any */", "eslintDisable"],
    ["// eslint-disable-next-line no-explicit-any", "eslintDisable"],
  ])("counts %s", (source, key) => {
    expect(countInSource(source).counts[key]).toBe(1);
  });

  describe("the inline configuration form", () => {
    /*
     * Reviewer finding, and the sharpest of the lot: the ceiling was
     * bypassable by SPELLING. ESLint honours `eslint <rule>: "off"` as an
     * inline config comment, which switches the rule off for the whole file
     * exactly as `eslint-disable` does — but it would have added nothing to
     * `suppressions` and removed the lint error that catches the `any`, so
     * both halves of this gate would have read clean. That is the situation
     * the five file-wide disables created, reachable again by rewording.
     */
    const Q = String.fromCharCode(34);

    it.each([
      [`/* eslint @typescript-eslint/no-explicit-any: ${Q}off${Q} */`, "a quoted severity"],
      ["/* eslint no-console: 0 */", "a numeric severity"],
      ["/* eslint no-console: warn */", "an unquoted severity"],
      [`/* eslint eqeqeq: [${Q}error${Q}, ${Q}always${Q}] */`, "an options array"],
    ])("counts a config comment with %s", (source) => {
      expect(countInSource(source).counts.eslintConfigComment).toBe(1);
    });

    it("does not count a sentence that happens to open with the word eslint", () => {
      // The severity shape is required precisely so prose cannot trip it.
      expect(countInSource("// eslint config: we use the flat one here").suppressions).toBe(0);
    });

    it("does not count a rule named mid-sentence", () => {
      expect(countInSource("// do not reach for no-explicit-any: off here").suppressions).toBe(0);
    });
  });

  it("finds a directive inside a JSDoc block, past the leading asterisk", () => {
    expect(countInSource("/**\n * @ts-expect-error see #12\n */").counts.tsExpectError).toBe(1);
  });

  it("does NOT count a directive named in the middle of a sentence", () => {
    /*
     * This is the bug, and it is the reason the anchor exists. The first
     * version counted the raw source and reported 11 suppressions in a
     * repository that has none — every one was a comment explaining why a
     * suppression was removed.
     */
    const prose = "// The file-wide `eslint-disable` was removed; a @ts-ignore hides the next error too.";
    expect(countInSource(prose).suppressions).toBe(0);
  });

  it("does NOT count a directive that appears in code rather than a comment", () => {
    // Four of those eleven were this module's own regex literals. A detector
    // that counts itself cannot ever read zero.
    const code = 'const RE = /@ts-ignore\\b/g; const s = "eslint-disable";';
    expect(countInSource(code).suppressions).toBe(0);
  });

  it("reads zero suppressions over its own source", () => {
    // The end-to-end version of the two tests above, against the file that
    // documents all four directives by name.
    expect(countInSource(helper).suppressions).toBe(0);
  });


  it("counts two directives in one block comment separately", () => {
    const src = "/*\n@ts-ignore\n@ts-nocheck\n*/";
    expect(countInSource(src).suppressions).toBe(2);
  });

  it("reports suppressions in the total as well as the subtotal", () => {
    const { total, suppressions } = countInSource("// @ts-ignore\nconst a = b as any;");
    expect(suppressions).toBe(1);
    expect(total).toBe(2);
  });

  it("takes comment bodies directly, so the split is testable in isolation", () => {
    expect(directiveSuppressions([" @ts-ignore", "not a @ts-ignore"])).toEqual({ tsIgnore: 1 });
  });
});

describe("summing across files", () => {
  const entries: Array<[string, string]> = [
    ["a.ts", "const x = y as unknown as T;"],
    ["b.ts", "// @ts-ignore\nconst z = w as any;"],
    ["clean.ts", "export const n: number = 1;"],
  ];

  it("adds the per-pattern counts", () => {
    const { counts } = countEscapes(entries);
    expect(counts).toEqual({ asUnknownAs: 1, tsIgnore: 1, asAny: 1 });
  });

  it("totals everything and subtotals the suppressions", () => {
    const { total, suppressions } = countEscapes(entries);
    expect(total).toBe(3);
    expect(suppressions).toBe(1);
  });

  it("leaves a clean file out of byFile rather than listing it at zero", () => {
    expect(Object.keys(countEscapes(entries).byFile)).toEqual(["a.ts", "b.ts"]);
  });

  it("returns zeros for no files at all", () => {
    expect(countEscapes([])).toEqual({ counts: {}, total: 0, suppressions: 0, byFile: {} });
  });
});

describe("reporting what grew", () => {
  it("names the pattern, with both numbers", () => {
    expect(grewAgainst({ asAny: 3 }, { asAny: 1 })).toEqual(["asAny 1→3"]);
  });

  it("treats a pattern absent from the baseline as having been zero", () => {
    // The interesting case: the FIRST `@ts-ignore` in a repo that had none.
    expect(grewAgainst({ tsIgnore: 1 }, {})).toEqual(["tsIgnore 0→1"]);
  });

  it("says nothing about a pattern that shrank or held", () => {
    expect(grewAgainst({ asAny: 1, other: 2 }, { asAny: 4, other: 2 })).toEqual([]);
  });

  it("survives a baseline with no counts recorded", () => {
    expect(grewAgainst({ asAny: 1 }, undefined)).toEqual(["asAny 0→1"]);
  });
});

describe("evaluateTypeEscapes", () => {
  const base = { total: 2, suppressions: 0, counts: { asUnknownAs: 2 } };
  const report = (over: Partial<ReturnType<typeof countEscapes>>) => ({
    counts: { asUnknownAs: 2 },
    total: 2,
    suppressions: 0,
    byFile: { "test/a.test.ts": 2 },
    ...over,
  });
  const levels = (r: ReturnType<typeof evaluateTypeEscapes>) => r.findings.map((x) => x.level);

  it("passes at the baseline", () => {
    expect(levels(evaluateTypeEscapes(report({}), base))).toEqual(["pass"]);
  });

  it("holds suppressions at a ceiling instead of ratcheting them", () => {
    // A double cast is a backlog; a `@ts-ignore` is a decision to stop being
    // checked. As a plain ratchet, deleting a cast would buy the first suppression.
    const r = evaluateTypeEscapes(report({ counts: { asUnknownAs: 1, tsIgnore: 1 }, total: 2, suppressions: 1 }), base);
    expect(r.findings[0]?.level).toBe("blocking");
    expect(r.findings[0]?.message).toMatch(/ceiling 0/);
  });

  it("ratchets the total", () => {
    const r = evaluateTypeEscapes(report({ counts: { asUnknownAs: 3 }, total: 3 }), base);
    expect(levels(r)).toContain("blocking");
    expect(r.findings[0]?.message).toMatch(/3 vs baseline 2/);
  });

  it("fails on per-pattern growth too, so one kind cannot be traded for another", () => {
    // A total-only ratchet passes a swap: drop an `as unknown as`, add an `as any`.
    const r = evaluateTypeEscapes(report({ counts: { asUnknownAs: 1, asAny: 1 }, total: 2 }), base);
    expect(r.findings[0]?.level).toBe("blocking");
    expect(r.findings[0]?.message).toContain("asAny 0→1");
  });

  it("names the offending files, worst first", () => {
    const r = evaluateTypeEscapes(
      report({ counts: { asUnknownAs: 4 }, total: 4, byFile: { "a.ts": 1, "b.ts": 3 } }),
      base,
    );
    expect(r.findings.slice(1).map((x) => x.message)).toEqual(["  3 in b.ts", "  1 in a.ts"]);
  });

  it("tells the reader what to do instead, not just that it failed", () => {
    const r = evaluateTypeEscapes(report({ counts: { asAny: 3 }, total: 3 }), base);
    expect(r.findings[0]?.message).toMatch(/unknown/);
    expect(r.findings[0]?.message).toMatch(/narrowing/);
  });

  it("blocks when there is no baseline, since turning the metric on comes with freezing it", () => {
    expect(levels(evaluateTypeEscapes(report({}), undefined))).toEqual(["blocking"]);
  });

  it("freezes the total, the suppressions and the per-pattern counts", () => {
    expect(escapeBaselineEntry(report({}))).toEqual({ total: 2, suppressions: 0, counts: { asUnknownAs: 2 } });
  });
});

describe("measureTypeEscapes", () => {
  it("scans tests, scripts and .jsx, and skips files deleted from the working tree", () => {
    const root = tempRepo({
      "test/a.test.ts": "const e = {} as unknown as Env;",
      "scripts/x.mjs": "// @ts-ignore",
      "app/b.jsx": "const p = q as any;",
    });
    const { exec, calls } = fakeExec({
      "ls-files": () => ok("test/a.test.ts\0scripts/x.mjs\0app/b.jsx\0gone.ts\0README.md\0"),
    });
    const r = measureTypeEscapes(exec, root, { paths: ["app", "test", "scripts"], extensions: [".ts", ".jsx", ".mjs"] });
    expect(r.counts).toEqual({ asUnknownAs: 1, tsIgnore: 1, asAny: 1 });
    expect(calls[0]?.args).toEqual(["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "app", "test", "scripts"]);
  });
});
