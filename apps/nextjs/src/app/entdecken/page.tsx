import { Discovery } from "@waslaeuftin/components/Discovery";
import { SiteWrapper } from "@waslaeuftin/components/SiteWrapper";
import { db } from "@waslaeuftin/db/client";
import { homepageProgramme } from "@waslaeuftin/helpers/homepageProgramme";
import { getEnglish } from "@waslaeuftin/lib/language-server";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return {
    title: `${(await getEnglish()) ? "Discover" : "Entdecken"} · wasläuft.in`,
    robots: { index: false },
  };
}

export default async function DiscoverPage() {
  // Show a named example until a visitor chooses their own area. Never
  // request location or save the example automatically.
  const cities = await homepageProgramme();
  const options = await db.city.findMany({
    where: { slug: { in: cities.map((city) => city.slug) } },
    select: { name: true, slug: true, latitude: true, longitude: true },
  });
  const example = cities
    .map((city) => options.find((option) => option.slug === city.slug))
    .find((city) => city?.latitude != null && city.longitude != null);
  return (
    <SiteWrapper section="Entdecken">
      <Discovery example={example} />
    </SiteWrapper>
  );
}
