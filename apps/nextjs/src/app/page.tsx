import { type Metadata } from "next";

import { CommandSearch } from "@waslaeuftin/components/CommandSearch";
import { HomepageProgramme } from "@waslaeuftin/components/HomepageProgramme";
import { NearbyCinemasSection } from "@waslaeuftin/components/NearbyCinemasSection";
import { SiteWrapper } from "@waslaeuftin/components/SiteWrapper";
import { JsonLd } from "@waslaeuftin/components/StructuredData/JsonLd";
import { Constants } from "@waslaeuftin/globals/Constants";
import { homepageProgramme } from "@waslaeuftin/helpers/homepageProgramme";
import { listingMetadata } from "@waslaeuftin/helpers/seo";
import { getEnglish } from "@waslaeuftin/lib/language-server";

export const dynamic = "force-dynamic";

const homeCopy = async () =>
  (await getEnglish())
    ? {
        title: "What’s on at the cinema today? Films near you",
        cta: "Find films showing today at cinemas near you. Compare showtimes and book tickets.",
      }
    : Constants.home;

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; searchQuery?: string }>;
}): Promise<Metadata> {
  const home = await homeCopy();
  return {
    ...listingMetadata("/", true, await searchParams),
    title: `${home.title} | ${Constants.appName}`,
    description: home.cta,
  };
}

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{
    date?: string;
    searchQuery?: string;
  }>;
}) {
  const decodedParams = await searchParams;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: Constants.appName,
    url: "https://waslaeuft.in/",
    description: (await homeCopy()).cta,
    potentialAction: {
      "@type": "SearchAction",
      target: "https://waslaeuft.in/?searchQuery={search_term_string}",
      "query-input": "required name=search_term_string",
    },
  };

  return (
    <SiteWrapper date={decodedParams.date}>
      <JsonLd data={jsonLd} />
      <main className="mx-auto w-full max-w-[1200px]">
        <section className="px-3 py-4 sm:px-4 sm:py-6 md:px-6 md:py-8">
          {typeof decodedParams.searchQuery === "string" &&
          decodedParams.searchQuery.trim() ? (
            <CommandSearch
              inline
              initialQuery={decodedParams.searchQuery.slice(0, 200)}
            />
          ) : (
            <>
              <NearbyCinemasSection date={decodedParams.date} />
              <HomepageProgramme
                cities={await homepageProgramme(decodedParams.date)}
                date={decodedParams.date}
                english={await getEnglish()}
              />
            </>
          )}
        </section>
      </main>
    </SiteWrapper>
  );
}
