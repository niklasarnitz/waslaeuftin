import { spawnSync } from "node:child_process";
import { expect, test } from "bun:test";

test("language preference persists independently of other settings and renders bilingual settings", () => {
  const result = spawnSync(process.execPath, ["tests/language.fixture.mjs"], {
    cwd: import.meta.dirname + "/..",
    encoding: "utf8",
  });
  expect(result.status, result.stderr || result.stdout).toBe(0);
  expect(result.stdout).toContain("checks passed");
});
