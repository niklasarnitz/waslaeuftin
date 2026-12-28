import Link from "next/link";

import { CommandSearch } from "@waslaeuftin/components/CommandSearch";
import { ProgrammeNav } from "@waslaeuftin/components/ProgrammeNav";
import { ThemeToggle } from "@waslaeuftin/components/ThemeToggle";
import { UrlDatePicker } from "@waslaeuftin/components/UrlDatePicker";
import { Constants } from "@waslaeuftin/globals/Constants";
import { getDateString } from "@waslaeuftin/helpers/similarity/getDateString";

export const SiteWrapper = ({
  section,
  place,
  date,
  children,
}: {
  children: React.ReactNode;
  section?: "Entdecken" | "Merkliste" | "Kinoabend";
  place?: { kind: "cinema" | "city" | "movie"; name: string };
  date?: string;
}) => {
  const title = Constants["whats-showing-in-date"];
  const day = getDateString(date ?? new Date().toISOString());
  return (
    <>
      <header className="border-border/70 bg-background/85 sticky top-0 z-30 flex shrink-0 items-center gap-2 border-b px-4 py-3 backdrop-blur-xl md:px-6">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="text-base font-bold tracking-tight sm:text-xl">
            {section ??
              (place ? (
                title[place.kind](place.name, day)
              ) : (
                <>
                  <Link href="/" className="sm:hidden">
                    wasläuft.in
                  </Link>
                  <span className="hidden sm:inline">{title.home(day)}</span>
                </>
              ))}
          </h1>
          {/* City and cinema listings carry the date in their own controls. */}
          {place?.kind === "movie" && <UrlDatePicker />}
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
