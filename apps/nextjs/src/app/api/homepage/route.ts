import { NextResponse } from "next/server";
import { z } from "zod";

import {
  createCaller,
  createTRPCContext,
  getClientIp,
} from "@waslaeuftin/api/server";
import { buildHomepageMovieData } from "@waslaeuftin/app/api/homepage/movieData";
import { createScheduleDate } from "@waslaeuftin/core/date";
import {
  LocationInputSchema,
  RawLocationInputSchema,
} from "@waslaeuftin/validators";

const createApiCaller = (request: Request) =>
  createCaller(() => {
    const headers = new Headers(request.headers);
    return createTRPCContext({ headers, ip: getClientIp(headers) });
  });

const getLocationInputFromRequest = (request: Request) => {
  const { searchParams } = new URL(request.url);
  return LocationInputSchema.parse(
    RawLocationInputSchema.parse({
      latitude: searchParams.get("latitude") ?? undefined,
      longitude: searchParams.get("longitude") ?? undefined,
      lat: searchParams.get("lat") ?? undefined,
      lng: searchParams.get("lng") ?? undefined,
      maxDistanceKm: searchParams.get("maxDistanceKm") ?? undefined,
      radiusKm: searchParams.get("radiusKm") ?? undefined,
    }),
  );
};

export const GET = async (request: Request) => {
  try {
    const { searchParams } = new URL(request.url);
    const dates = searchParams.getAll("date");
    const parsedDate = z
      .union([z.iso.date(), z.iso.datetime({ offset: true })])
      .optional()
      .safeParse(dates[0]);
    if (dates.length > 1 || !parsedDate.success) {
      return NextResponse.json(
        { message: "Invalid date input" },
        { status: 400 },
      );
    }
    const date = parsedDate.data
      ? createScheduleDate(0, new Date(parsedDate.data))
      : undefined;
    const locationInput = getLocationInputFromRequest(request);
    const nearbyCinemas = await createApiCaller(
      request,
    ).cinemas.getNearbyCinemas({
      ...locationInput,
      date,
    });
    const data = buildHomepageMovieData(nearbyCinemas);
    return NextResponse.json({
      location: locationInput,
      summary: {
        cinemaCount: nearbyCinemas.length,
        movieCount: data.movieCount,
        totalShowings: data.totalShowings,
        visibleMovieCount: data.visibleMovieCount,
        visibleShowingsCount: data.visibleShowingsCount,
      },
      cinemas: nearbyCinemas,
      movies: data.movies,
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { message: "Invalid location input", errors: z.treeifyError(error) },
        { status: 400 },
      );
    }
    console.error("Failed to generate homepage API payload", error);
    return NextResponse.json(
      { message: "Failed to fetch homepage data" },
      { status: 500 },
    );
  }
};
