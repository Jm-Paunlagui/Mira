/**
 * UNIT — the `mira` skill ships in the npm package, so its VERSION must be the
 * package's: 4.1.0 was published with the 4.0.0 skill.
 */
import { describe, it, expect } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import pkg from "../../package.json";

describe("mira skill VERSION", () => {
    it("matches the package version", () => {
        const skill = fs.readFileSync(path.resolve(__dirname, "../../.claude/skills/mira/VERSION"), "utf8").trim();
        expect(skill).toBe(pkg.version);
    });
});
