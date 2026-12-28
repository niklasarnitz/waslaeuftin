import { SiteWrapper } from "@waslaeuftin/components/SiteWrapper";
import { getEnglish } from "@waslaeuftin/lib/language-server";

export async function generateMetadata() {
  return {
    title: `${(await getEnglish()) ? "Cinema night" : "Kinoabend"} · wasläuft.in`,
    robots: { index: false, follow: false },
    referrer: "no-referrer" as const,
  };
}

export default function PlanningLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <SiteWrapper section="Kinoabend">
      <main className="mx-auto max-w-2xl space-y-5 px-4 py-6 sm:py-10">
        {children}
      </main>
    </SiteWrapper>
  );
}
