import Link from "next/link";

import { CommandSearch } from "@waslaeuftin/components/CommandSearch";
import { ProgrammeNav } from "@waslaeuftin/components/ProgrammeNav";
import { ThemeToggle } from "@waslaeuftin/components/ThemeToggle";
import { UrlDatePicker } from "@waslaeuftin/components/UrlDatePicker";
import { Constants } from "@waslaeuftin/globals/Constants";
import { programmeDayLabel } from "@waslaeuftin/helpers/programme";
import { getEnglish } from "@waslaeuftin/lib/language-server";

export const SiteWrapper = async ({
  section,
  place,
  date,
  country = "GERMANY",
  children,
}: {
  children: React.ReactNode;
  section?: "Entdecken" | "Merkliste" | "Kinoabend";
  place?: { kind: "cinema" | "city" | "movie"; name: string };
  date?: string;
  country?: string;
}) => {
  const title = Constants["whats-showing-in-date"];
  const english = await getEnglish();
  const day = programmeDayLabel(date, country, undefined, true, english);
  return (
    <>
      <header className="border-border/70 bg-background/85 sticky top-0 z-30 flex shrink-0 items-center gap-2 border-b px-4 py-3 backdrop-blur-xl md:px-6">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="text-base font-bold tracking-tight sm:text-xl">
            {section ? (
              english ? (
                {
                  Entdecken: "Discover",
                  Merkliste: "Watchlist",
                  Kinoabend: "Cinema night",
                }[section]
              ) : (
                section
              )
            ) : place ? (
              english ? (
                place.kind === "movie" ? (
                  `Where is ${place.name} showing ${day}?`
                ) : (
                  `Films ${place.kind === "cinema" ? "at" : "in"} ${place.name} ${day}`
                )
              ) : (
                title[place.kind](place.name, day)
              )
            ) : (
              <>
                <Link href="/" className="sm:hidden">
                  wasläuft.in
                </Link>
                <span className="hidden sm:inline">
                  {english ? `What’s on near you ${day}?` : title.home(day)}
                </span>
              </>
            )}
          </h1>
          {/* City and cinema listings carry the date in their own controls. */}
          {place?.kind === "movie" && <UrlDatePicker country={country} />}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <CommandSearch />
          <ThemeToggle />
        </div>
      </header>
      <ProgrammeNav section={section ?? "Programm"} />
      <div className="flex-1">{children}</div>
    </>
  );
};
