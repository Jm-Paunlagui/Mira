/**
 * check-mira-sync.ts — checks the `mira` skill against a Mira package or source tree.
 *
 * Usage (Bun):
 *   bun .claude/skills/mira/scripts/check-mira-sync.ts [--root <dir>]
 *
 * <dir> is the Mira repo root (src/ and test/ present) or an installed package
 * (node_modules/@paunlagui/mira, dist/ only). Default: the package that holds this
 * skill (three levels up, when its package.json is named @paunlagui/mira), else
 * ./node_modules/@paunlagui/mira (relative to the working directory).
 *
 * Checks:
 *   1. version   VERSION file vs the package.json version (mismatch: exit 2, re-verify)
 *   2. exports   every name exported by the package index is mentioned in SKILL.md or references/
 *   3. operators every lower-case `$name` written in the references occurs in the package code
 *                (upper-case `$COL` is a column reference, not an operator)
 *   4. methods   every `.name(` written in the references occurs in the package code
 *   5. tests     (repo only) every quoted title in a "Tested" paragraph is an it("…") title
 *
 * Reads files only: never imports Mira, needs no database or credentials.
 * Exit: 0 clean, 1 a check failed, 2 version mismatch (other checks still reported).
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/** Words that look like `$name` in the references but are placeholders or Oracle syntax, not Mira operators. */
const NON_OPERATORS = new Set(["$current", "$name", "$op", "$x"]);

/** Test-framework calls that appear in testing examples. */
const TEST_CALLS = new Set(["toBe", "toThrow", "toEqual", "toMatchObject", "rejects", "resolves"]);

interface CheckResult {
    name: string;
    problems: string[];
}

function listFiles(dir: string, keep: (file: string) => boolean): string[] {
    if (!existsSync(dir)) return [];
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) out.push(...listFiles(full, keep));
        else if (keep(full)) out.push(full);
    }
    return out;
}

function readAll(files: string[]): string {
    return files.map((f) => readFileSync(f, "utf8")).join("\n");
}

/** Names in `export { … }` / `export type { … }` lists of an index file. */
function exportedNames(indexText: string): string[] {
    const names = new Set<string>();
    for (const m of indexText.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/g)) {
        for (const part of m[1].split(",")) {
            const name = part.trim().split(/\s+as\s+/).pop()?.trim();
            if (name && /^[A-Za-z_$][\w$]*$/.test(name)) names.add(name);
        }
    }
    return [...names].sort();
}

function codeText(root: string): string {
    const src = path.join(root, "src");
    if (existsSync(src)) return readAll(listFiles(src, (f) => f.endsWith(".ts")));
    return readAll(listFiles(path.join(root, "dist"), (f) => f.endsWith(".js") || f.endsWith(".d.ts")));
}

function checkVersion(skillDir: string, root: string): CheckResult {
    const want = readFileSync(path.join(skillDir, "VERSION"), "utf8").trim();
    const pkg: unknown = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    const have = typeof pkg === "object" && pkg !== null && "version" in pkg ? String(pkg.version) : "?";
    return { name: "version", problems: want === have ? [] : [`skill VERSION ${want}, package ${have}: re-verify the references`] };
}

function checkExports(root: string, skillText: string): CheckResult {
    const index = existsSync(path.join(root, "src", "index.ts")) ? path.join(root, "src", "index.ts") : path.join(root, "dist", "index.d.ts");
    const problems = exportedNames(readFileSync(index, "utf8"))
        .filter((n) => !new RegExp(`\\b${n.replace(/\$/g, "\\$")}\\b`).test(skillText))
        .map((n) => `export ${n} is not mentioned in the skill`);
    return { name: "exports", problems };
}

function checkOperators(refText: string, code: string): CheckResult {
    const ops = new Set([...refText.matchAll(/(?<![\w$])\$[a-z][A-Za-z]*/g)].map((m) => m[0]));
    const problems = [...ops]
        .filter((op) => !NON_OPERATORS.has(op) && !code.includes(op))
        .sort()
        .map((op) => `${op} does not occur in the package code`);
    return { name: "operators", problems };
}

function checkMethods(refText: string, code: string): CheckResult {
    const methods = new Set([...refText.matchAll(/\.([a-z][A-Za-z]+)\(/g)].map((m) => m[1]));
    const problems = [...methods]
        .filter((m) => !TEST_CALLS.has(m) && !new RegExp(`\\b${m}\\b`).test(code))
        .sort()
        .map((m) => `.${m}( does not occur in the package code`);
    return { name: "methods", problems };
}

/** Quoted titles inside paragraphs that start with "Tested" or "Also tested". */
function citedTitles(refText: string): string[] {
    const titles = new Set<string>();
    for (const para of refText.split(/\n\s*\n/)) {
        if (!/^(Also tested|Tested|Adapted from the test)/m.test(para)) continue;
        for (const m of para.replace(/\s*\n\s*/g, " ").matchAll(/"([^"]{15,})"/g)) titles.add(m[1]);
    }
    return [...titles];
}

function checkTests(root: string, refText: string): CheckResult {
    const testDir = path.join(root, "test");
    if (!existsSync(testDir)) return { name: "tests", problems: [] };
    const tests = readAll(listFiles(testDir, (f) => f.endsWith(".ts")));
    const problems = citedTitles(refText)
        .filter((t) => !tests.includes(t))
        .map((t) => `cited test title not found: "${t}"`);
    return { name: "tests", problems };
}

/** The `name` in dir/package.json, or null. */
function packageName(dir: string): string | null {
    const file = path.join(dir, "package.json");
    if (!existsSync(file)) return null;
    const pkg: unknown = JSON.parse(readFileSync(file, "utf8"));
    return typeof pkg === "object" && pkg !== null && "name" in pkg && typeof pkg.name === "string" ? pkg.name : null;
}

function resolveRoot(argv: string[], skillDir: string): string {
    const i = argv.indexOf("--root");
    if (i >= 0 && argv[i + 1]) return path.resolve(argv[i + 1]);
    const owner = path.resolve(skillDir, "../../..");
    if (packageName(owner) === "@paunlagui/mira") return owner;
    return path.resolve("node_modules/@paunlagui/mira");
}

function run(skillDir: string, root: string): CheckResult[] {
    const refFiles = listFiles(path.join(skillDir, "references"), (f) => f.endsWith(".md"));
    const refText = readAll(refFiles);
    const skillText = `${readFileSync(path.join(skillDir, "SKILL.md"), "utf8")}\n${refText}`;
    const code = codeText(root);
    return [checkVersion(skillDir, root), checkExports(root, skillText), checkOperators(refText, code), checkMethods(refText, code), checkTests(root, refText)];
}

function main(argv: string[]): number {
    const skillDir = path.resolve(import.meta.dir, "..");
    const root = resolveRoot(argv, skillDir);
    if (!existsSync(path.join(root, "package.json"))) {
        console.error(`No Mira package at ${root}; pass --root <Mira repo or node_modules/@paunlagui/mira>.`);
        return 1;
    }
    const results = run(skillDir, root);
    console.log(`# mira skill check against ${root}\n`);
    for (const r of results) {
        console.log(`## ${r.name}: ${r.problems.length === 0 ? "ok" : `${r.problems.length} problem(s)`}`);
        for (const p of r.problems) console.log(`- ${p}`);
    }
    const versionBad = results[0].problems.length > 0;
    const otherBad = results.slice(1).some((r) => r.problems.length > 0);
    return otherBad ? 1 : versionBad ? 2 : 0;
}

export { exportedNames, citedTitles, run };

if (import.meta.main) process.exit(main(process.argv));
