import { Discovery } from "@waslaeuftin/components/Discovery";
import { SiteWrapper } from "@waslaeuftin/components/SiteWrapper";
import { env } from "@waslaeuftin/env";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Merkliste · wasläuft.in",
  robots: { index: false, follow: false },
};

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
