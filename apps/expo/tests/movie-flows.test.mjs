import { spawnSync } from "node:child_process";
import { expect, test } from "bun:test";

test("movie and reminder flows use current context without native services or external writes", () => {
  const result = spawnSync(
    process.execPath,
    ["tests/movie-flows.fixture.mjs"],
    {
      cwd: import.meta.dirname + "/..",
      encoding: "utf8",
    },
  );
  expect(result.status, result.stderr || result.stdout).toBe(0);
  expect(result.stdout).toContain("checks passed");
});
