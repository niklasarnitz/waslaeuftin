import { NextRequest } from "next/server";
import { expect, mock, spyOn, test } from "bun:test";

await mock.module("@waslaeuftin/env", () => ({
  env: { TRACKERR_ORIGIN: "https://trackerr.example" },
}));
await mock.module("@waslaeuftin/db/client", () => ({
  db: {
    movie: {
      findMany: () =>
        Promise.resolve([
          { id: 1, tmdbMovieId: 42, name: "Film", coverUrl: null },
        ]),
    },
  },
}));
const { GET, POST } =
  await import("@waslaeuftin/app/api/trackerr/[action]/route");
const endpoint = "https://waslaeuft.in/api/trackerr/";
const route = (action: string) => ({ params: Promise.resolve({ action }) });

test("only the initiating browser can exchange consent; its credential never reaches watchlist JSON", async () => {
  const start = await POST(
    new NextRequest(endpoint + "start", {
      method: "POST",
      headers: { "x-watchlist": "1" },
    }),
    route("start"),
  );
  const { url } = (await start.json()) as { url: string };
  const state = new URL(url).searchParams.get("state");
  expect(state).toBeTruthy();
  const callback =
    endpoint + `callback?state=${state}&code=${crypto.randomUUID()}`;
  const token = crypto.randomUUID();
  const connectionId = crypto.randomUUID();
  const remote = spyOn(globalThis, "fetch");
  try {
    remote.mockResolvedValueOnce(Response.json({ token, connectionId }));
    const invalid = await GET(new NextRequest(callback), route("callback"));
    expect(invalid.cookies.has("trackerr_grant")).toBe(false);
    expect(remote).not.toHaveBeenCalled();
    const accepted = await GET(
      new NextRequest(callback, {
        headers: {
          cookie: `trackerr_state=${start.cookies.get("trackerr_state")?.value}`,
        },
      }),
      route("callback"),
    );
    const grant = accepted.cookies.get("trackerr_grant");
    expect(grant).toMatchObject({
      secure: true,
      httpOnly: true,
      path: "/api/trackerr",
    });
    expect(accepted.headers.get("Location")).toBe(
      "/merkliste?trackerr=connected",
    );
    const sync = (id: string, site = "same-origin") =>
      POST(
        new NextRequest(endpoint + "sync", {
          method: "POST",
          headers: {
            cookie: `trackerr_grant=${grant?.value}`,
            "sec-fetch-site": site,
            "x-watchlist": "1",
          },
          body: JSON.stringify({ connectionId: id, add: [], remove: [] }),
        }),
        route("sync"),
      );
    expect((await sync(connectionId, "cross-site")).status).toBe(403);
    expect((await sync(crypto.randomUUID())).status).toBe(409);
    expect(remote).toHaveBeenCalledTimes(1);
    remote.mockResolvedValueOnce(
      Response.json({
        connectionId,
        movies: [
          { tmdbId: 42, title: "Film", notes: "private" },
          { tmdbId: 43, title: "Film" },
        ],
      }),
    );
    const result = await sync(connectionId);
    expect(await result.json()).toEqual({
      movies: [
        { movieId: 1, tmdbId: 42, name: "Film", coverUrl: null },
        { movieId: null, tmdbId: 43, name: "Film", coverUrl: null },
      ],
    });
    remote.mockResolvedValueOnce(Response.json({ connectionId }));
    expect((await sync(connectionId)).status).toBe(502);
    remote.mockResolvedValueOnce(new Response(null, { status: 401 }));
    expect(
      (await sync(connectionId)).cookies.get("trackerr_grant")?.maxAge,
    ).toBe(0);
  } finally {
    remote.mockRestore();
  }
});
