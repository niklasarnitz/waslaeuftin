import { SiteWrapper } from "@waslaeuftin/components/SiteWrapper";

export const metadata = {
  title: "Kinoabend · wasläuft.in",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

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
