import { type MetadataRoute } from "next";

import { db } from "@waslaeuftin/db/client";
import { listingPath, SITE_URL } from "@waslaeuftin/helpers/seo";

// Render per request: the image is built without database access.
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const upcomingShowings = {
    some: { isListed: true, dateTime: { gte: new Date() } },
  };
  const [cities, cinemas, movies] = await Promise.all([
    db.city.findMany({
      where: { cinemas: { some: { showings: upcomingShowings } } },
      select: { slug: true },
    }),
    db.cinema.findMany({
      where: { showings: upcomingShowings },
      select: { id: true, slug: true },
    }),
    db.movie.findMany({
      where: { showings: upcomingShowings },
      select: { id: true },
    }),
  ]);

  // Let database failures return an error instead of publishing an incomplete sitemap.
  // No fabricated lastModified: a request is not a content update.
  return [
    { url: SITE_URL, changeFrequency: "daily", priority: 1 },
    ...cities.map((city) => ({
      url: `${SITE_URL}${listingPath("city", city.slug)}`,
      changeFrequency: "daily" as const,
      priority: 1,
    })),
    ...cinemas.map((cinema) => ({
      url: `${SITE_URL}${listingPath("cinema", cinema.slug, undefined, cinema.id)}`,
      changeFrequency: "daily" as const,
      priority: 0.8,
    })),
    ...movies.map((movie) => ({
      url: `${SITE_URL}/movie/${movie.id}`,
      changeFrequency: "daily" as const,
      priority: 0.8,
    })),
  ];
}
