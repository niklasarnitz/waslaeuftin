import { expect, test } from "bun:test";

test("homepage dates and movie metadata regressions", async () => {
  // Isolate API/database mocks from the shared Bun module registry.
  const child = Bun.spawn(
    [process.execPath, "run", "./tests/webRegressions.fixture.ts"],
    { cwd: import.meta.dir + "/..", stdout: "pipe", stderr: "pipe" },
  );
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  expect({ exitCode, stdout, stderr }).toEqual({
    exitCode: 0,
    stdout: "Web regression checks passed.\n",
    stderr: "",
  });
});
