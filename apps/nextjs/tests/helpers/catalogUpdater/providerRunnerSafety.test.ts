import { expect, test } from "bun:test";

test("runner reservations, batch leases, admin queries and notification safety", async () => {
  // Run module mocks in a fresh process: they must not replace real provider
  // functions or fetch in unrelated tests in Bun's shared module registry.
  const child = Bun.spawn(
    [
      process.execPath,
      "run",
      "./tests/helpers/catalogUpdater/providerRunnerSafety.fixture.ts",
    ],
    { cwd: import.meta.dir + "/../../..", stdout: "pipe", stderr: "pipe" },
  );
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  expect({ exitCode, stdout, stderr }).toEqual({
    exitCode: 0,
    stdout: "Runner safety checks passed.\n",
    stderr: "",
  });
}, 20_000);
