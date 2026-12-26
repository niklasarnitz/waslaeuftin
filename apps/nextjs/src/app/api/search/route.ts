import { NextResponse } from "next/server";

import {
  createCaller,
  createTRPCContext,
  getClientIp,
} from "@waslaeuftin/api/server";
import { CityQuerySchema } from "@waslaeuftin/validators";

export const GET = async (request: Request) => {
  try {
    const { searchParams } = new URL(request.url);
    const q = searchParams.get("q") ?? "";
    if (!CityQuerySchema.safeParse(q).success)
      return NextResponse.json(
        { message: "Invalid search query" },
        { status: 400 },
      );

    const headers = new Headers(request.headers);
    const caller = createCaller(() =>
      createTRPCContext({
        headers,
        ip: getClientIp(headers),
      }),
    );

    const results = await caller.cities.search(q);

    return NextResponse.json(results);
  } catch (error) {
    console.error("Search API error", error);
    return NextResponse.json({ message: "Search failed" }, { status: 500 });
  }
};
