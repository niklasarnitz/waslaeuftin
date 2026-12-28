import { Discovery } from "@waslaeuftin/components/Discovery";
import { SiteWrapper } from "@waslaeuftin/components/SiteWrapper";
import { env } from "@waslaeuftin/env";
import { getEnglish } from "@waslaeuftin/lib/language-server";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  return {
    title: `${(await getEnglish()) ? "Watchlist" : "Merkliste"} · wasläuft.in`,
    robots: { index: false, follow: false },
  };
}

export default function WatchlistPage() {
  return (
    <SiteWrapper section="Merkliste">
      <Discovery
        watchlist
        trackerr={!!env.TRACKERR_ORIGIN}
        accounts={!!env.PASSKEY_ORIGIN}
      />
    </SiteWrapper>
  );
}
