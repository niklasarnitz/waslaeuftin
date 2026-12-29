import { Discovery } from "@waslaeuftin/components/Discovery";
import { SiteWrapper } from "@waslaeuftin/components/SiteWrapper";
import { getEnglish } from "@waslaeuftin/lib/language-server";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return {
    title: `${(await getEnglish()) ? "Discover" : "Entdecken"} · wasläuft.in`,
    robots: { index: false },
  };
}

export default function DiscoverPage() {
  return (
    <SiteWrapper section="Entdecken">
      <Discovery />
    </SiteWrapper>
  );
}
