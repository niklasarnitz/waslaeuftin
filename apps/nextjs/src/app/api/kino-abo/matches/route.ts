import { searchMatches, searchSchema } from "@waslaeuftin/helpers/kinoAbo";

export async function POST(request: Request) {
  if (request.headers.get("x-kino-abo") !== "1")
    return new Response(null, { status: 403 });
  const input = searchSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return new Response(null, { status: 400 });
  return Response.json(await searchMatches(input.data, new Date()), {
    headers: { "Cache-Control": "private, no-store" },
  });
}
