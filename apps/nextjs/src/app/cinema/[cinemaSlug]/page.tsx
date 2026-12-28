import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";

import { SiteWrapper } from "@waslaeuftin/components/SiteWrapper";
import { db } from "@waslaeuftin/db/client";
import { listingPath } from "@waslaeuftin/helpers/seo";
import { getEnglish } from "@waslaeuftin/lib/language-server";

export const metadata = { robots: { index: false, follow: true } };

// Old links identify a slug, but only the pair (city, slug) is unique.
export default async function LegacyCinema({
  params,
  searchParams,
}: {
  params: Promise<{ cinemaSlug: string }>;
  searchParams: Promise<{ date?: string }>;
}) {
  // Next passes dynamic segments percent-encoded, but slugs are stored decoded.
  const cinemaSlug = decodeURIComponent((await params).cinemaSlug);
  const { date } = await searchParams;
  const cinemas = await db.cinema.findMany({
    where: { slug: cinemaSlug },
    select: { id: true, name: true, city: { select: { name: true } } },
    orderBy: { city: { name: "asc" } },
  });
  if (!cinemas.length) notFound();
  if (cinemas.length === 1)
    permanentRedirect(listingPath("cinema", cinemaSlug, date, cinemas[0]!.id));
  const english = await getEnglish();
  return (
    <SiteWrapper date={date}>
      <main className="mx-auto max-w-xl space-y-4 p-6">
        <h2 className="text-xl font-semibold">
          {english ? "Which cinema do you mean?" : "Welches Kino meinst du?"}
        </h2>
        {cinemas.map((cinema) => (
          <Link
            className="hover:bg-accent block rounded-lg border p-4"
            key={cinema.id}
            href={listingPath("cinema", cinemaSlug, date, cinema.id)}
          >
            {cinema.name} · {cinema.city.name}
          </Link>
        ))}
      </main>
    </SiteWrapper>
  );
}
