import assert from "node:assert/strict";
import { mock } from "bun:test";

const nearby = mock(async (_input: { date?: Date }) => []);
mock.module("@waslaeuftin/api/server", () => ({
  createCaller: () => ({ cinemas: { getNearbyCinemas: nearby } }),
  createTRPCContext: () => ({}),
  getClientIp: () => "127.0.0.1",
}));

const { GET } = await import("@waslaeuftin/app/api/homepage/route");
const request = (query: string) =>
  new Request(`https://waslaeuft.in/api/homepage?lat=52.5&lng=13.4&${query}`);

for (const [input, expected] of [
  ["2026-06-15T22:30:00Z", "2026-06-16"],
  ["2026-12-31T23:30:00Z", "2027-01-01"],
  ["2026-03-28T23:30:00Z", "2026-03-29"],
  ["2026-10-24T22:30:00Z", "2026-10-25"],
  ["2026-06-16T00:30:00+05:00", "2026-06-15"],
  ["2028-02-29", "2028-02-29"],
  ["2026-03-29", "2026-03-29"],
  ["2026-10-25", "2026-10-25"],
]) {
  for (const timeZone of ["UTC", "America/Los_Angeles", "Asia/Tokyo"]) {
    process.env.TZ = timeZone;
    const response = await GET(
      request(new URLSearchParams({ date: input! }).toString()),
    );
    assert.equal(response.status, 200, `${input} in ${timeZone}`);
    assert.equal(
      nearby.mock.lastCall?.[0].date?.toISOString(),
      `${expected}T12:00:00.000Z`,
    );
  }
}
const beforeInvalid = nearby.mock.calls.length;
for (const query of [
  "date=",
  "date=invalid",
  "date=2026-02-29",
  "date=2026-02-29T12:00:00Z",
  "date=2026-13-01",
  "date=2026-01-01T25:00:00Z",
  "date=2026-06-15&date=2026-06-16",
])
  assert.equal((await GET(request(query))).status, 400, query);
assert.equal(nearby.mock.calls.length, beforeInvalid);
assert.equal((await GET(request(""))).status, 200);
assert.equal(nearby.mock.lastCall?.[0].date, undefined);
assert.equal(
  (
    await GET(
      new Request("https://waslaeuft.in/api/homepage?lat=invalid&lng=13.4"),
    )
  ).status,
  400,
);

const movies = new Map([
  [1, { name: "Dune", tmdbMetadata: { releaseDate: "1984-12-14" } }],
  [2, { name: "Dune", tmdbMetadata: { releaseDate: "2021-09-16" } }],
  [3, { name: "Ohne Jahr", tmdbMetadata: null }],
]);
const findMovie = mock(async ({ where }: { where: { id: number } }) =>
  movies.has(where.id)
    ? { ...movies.get(where.id), showings: where.id === 3 ? [] : [{ id: 1 }] }
    : null,
);
mock.module("@waslaeuftin/db/client", () => ({
  db: {
    movie: { findUnique: findMovie },
    city: { findMany: () => Promise.resolve([]) },
  },
}));
mock.module("@waslaeuftin/components/SiteWrapper", () => ({
  SiteWrapper: () => null,
}));
// Metadata is exercised directly, outside Next's request/cookie context.
mock.module("@waslaeuftin/lib/language-server", () => ({
  getEnglish: () => Promise.resolve(false),
}));
const { generateMetadata } =
  await import("@waslaeuftin/app/movie/[movieId]/page");
const props = (movieId: string, date?: string) => ({
  params: Promise.resolve({ movieId }),
  searchParams: Promise.resolve({ date }),
});
for (const [id, label] of [
  ["1", "Dune (1984)"],
  ["2", "Dune (2021)"],
  ["3", "Ohne Jahr"],
]) {
  const metadata = await generateMetadata(props(id!));
  assert.ok(String(metadata.title).includes(label!));
  assert.ok(metadata.description?.includes(label!));
  assert.equal(metadata.alternates?.canonical, `/movie/${id}`);
  assert.deepEqual(metadata.robots, { index: id !== "3", follow: true });
  const dated = await generateMetadata(props(id!, "2026-06-16"));
  assert.equal(dated.alternates?.canonical, `/movie/${id}`);
  assert.deepEqual(dated.robots, { index: false, follow: true });
}
for (const id of ["0", "-1", "1abc", "2147483648", "999"]) {
  await assert.rejects(
    generateMetadata(props(id)),
    /NEXT_HTTP_ERROR_FALLBACK;404/,
  );
}
console.log("Web regression checks passed.");
