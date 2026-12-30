import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { IdentityHoldDetails } from "@waslaeuftin/app/admin/_components/IdentityHoldDetails";
import {
  adminRunProjection,
  IDENTITY_HOLD_LIMIT,
  readIdentityHolds,
} from "@waslaeuftin/app/admin/_components/runData";

import {
  fixtureRun,
  identityHold,
  renderAdminFixture,
} from "./providerRuns.fixture";

test("partial runs finish at 100%, remain distinct from failures, and do not replace last full success", async () => {
  const html = await renderAdminFixture([
    fixtureRun({ phase: "PERSISTING", phaseDone: 0 }),
    fixtureRun({
      id: 100,
      batchId: "old",
      status: "SUCCEEDED",
      identityHoldCount: 0,
      identityHolds: [],
      finishedAt: new Date("2026-12-28T10:00:00Z"),
    }),
  ]);
  expect(html).toContain("1/1 providers finished · 1 partial");
  expect(html).not.toContain("1 failed");
  expect(html).toContain("Completed with screening identity holds");
  expect(html).toContain("bg-amber-500");
  expect(html).toContain("bg-amber-100");
  expect(html).toContain("Last success: 28.12.26, 11:00:00");
  expect(html).toContain('aria-valuenow="100"');
  expect(html).not.toContain('disabled=""');
  expect(html.match(/view diagnostics/g)).toHaveLength(2); // latest + history
  expect(html).not.toContain("<details open");
});

test("mixed batch counts failures and partials separately", async () => {
  const html = await renderAdminFixture([
    fixtureRun(),
    fixtureRun({
      id: 102,
      provider: "Failed fixture",
      status: "FAILED",
      identityHoldCount: 0,
      identityHolds: [],
    }),
  ]);
  expect(html).toContain("2/2 providers finished · 1 failed · 1 partial");
  expect(html).toContain("bg-red-500");
  expect(html).toContain("Fixture Cinema · partial");
});

test("historical partial diagnostics remain available after a full success", async () => {
  const html = await renderAdminFixture([
    fixtureRun({
      status: "SUCCEEDED",
      identityHoldCount: 0,
      identityHolds: [],
    }),
    fixtureRun({ id: 100, batchId: "old" }),
  ]);
  expect(html).not.toContain("1 partial");
  expect(html).not.toContain("Completed with screening identity holds");
  expect(html.match(/view diagnostics/g)).toHaveLength(1);
  expect(html).toContain(identityHold.reason);
});

test("a partial run does not keep updates active, but running peers do", async () => {
  const html = await renderAdminFixture([
    fixtureRun(),
    fixtureRun({
      id: 102,
      provider: "Running fixture",
      status: "RUNNING",
      phase: "FETCHING",
      finishedAt: null,
      identityHoldCount: 0,
      identityHolds: [],
    }),
  ]);
  expect(html).toContain("Current update");
  expect(html).toContain(
    "1/2 providers finished · 1 partial · now: Running fixture",
  );
  expect(html).toContain('disabled=""');
  expect(html).toContain("bg-blue-500");
});

test("diagnostics show screening identity, UTC time and reason with no invented previous movie", () => {
  const html = renderToStaticMarkup(<IdentityHoldDetails run={fixtureRun()} />);
  expect(html).toContain("Cinema #42 · 2026-12-29 19:30:00 UTC");
  expect(html).toContain("Incoming movie #123 · Previous movie: #98");
  expect(html).toContain("Previous movie: none");
  expect(html).toContain(identityHold.reason);
  expect(html).not.toContain("<pre");
  expect(
    renderToStaticMarkup(
      <IdentityHoldDetails
        run={fixtureRun({ identityHoldCount: 0, identityHolds: [] })}
      />,
    ),
  ).toBe("");
  expect(
    renderToStaticMarkup(
      <IdentityHoldDetails
        run={fixtureRun({
          status: "SUCCEEDED",
          identityHoldCount: 0,
          identityHolds: [],
        })}
      />,
    ),
  ).toBe("");
});

test("JSON diagnostics are validated, capped, allowlisted and escaped", () => {
  const privateMarker = "PRIVATE_SOURCE_URL";
  const values = Array.from({ length: 50 }, () => ({
    ...identityHold,
    sourceEvidence: privateMarker,
    reason: "<script>alert(1)</script>" + "x".repeat(300),
  }));
  const holds = readIdentityHolds(values);
  expect(holds).toHaveLength(IDENTITY_HOLD_LIMIT);
  expect(holds[0]!.reason).toHaveLength(200);
  expect(JSON.stringify(holds)).not.toContain(privateMarker);
  const html = renderToStaticMarkup(
    <IdentityHoldDetails
      run={fixtureRun({ identityHolds: holds, identityHoldCount: 50 })}
    />,
  );
  expect(html).toContain("Showing 20 of 50 holds");
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toContain("<script>");
  for (const value of [
    null,
    {},
    "raw input",
    [
      null,
      {},
      { ...identityHold, dateTime: "not a date" },
      { ...identityHold, cinemaId: "42" },
      { ...identityHold, reason: {} },
    ],
  ]) {
    expect(readIdentityHolds(value)).toEqual([]);
  }
});

test("SQL projection bounds diagnostics before transfer and projects no source objects", async () => {
  const query = await adminRunProjection();
  expect(query.values).toContain(IDENTITY_HOLD_LIMIT);
  expect(query.text).toContain("jsonb_array_length");
  expect(query.text).toContain("WHERE hold.position <=");
  expect(query.text).toContain("left(hold.value->>'reason', 200)");
  expect(query.text).not.toContain("run.*");
  for (const field of [
    "sourceEvidence",
    "sourceMetadata",
    "bookingUrl",
    "rawMovieName",
  ])
    expect(query.text).not.toContain(field);
});
