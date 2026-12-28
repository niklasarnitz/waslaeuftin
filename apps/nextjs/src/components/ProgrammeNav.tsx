"use client";

import Link from "next/link";
import { Bookmark, CalendarDays, Compass, Users } from "lucide-react";

import { useShortlist } from "@waslaeuftin/hooks/useShortlist";
import { useWatchlist } from "@waslaeuftin/hooks/useWatchlist";
import { useEnglish } from "@waslaeuftin/lib/language";

const destinations = [
  ["Programm", "/", CalendarDays],
  ["Entdecken", "/entdecken", Compass],
  ["Merkliste", "/merkliste", Bookmark],
  ["Kinoabend", "/kinoabend", Users],
] as const;

export function ProgrammeNav({ section }: { section: string }) {
  const english = useEnglish();
  const labels: Record<string, string> = {
    Programm: "Programme",
    Entdecken: "Discover",
    Merkliste: "Watchlist",
    Kinoabend: "Cinema night",
  };
  const counts: Partial<Record<string, number>> = {
    Merkliste: useWatchlist().movies.length,
    Kinoabend: useShortlist().length,
  };
  return (
    <nav
      aria-label={english ? "Main navigation" : "Hauptnavigation"}
      className="border-border/60 border-b"
    >
      <div className="mx-auto flex max-w-[1200px] justify-around gap-1 px-2 sm:justify-start sm:gap-6 sm:px-6">
        {destinations.map(([name, href, Icon]) => (
          <Link
            key={href}
            href={href}
            prefetch={false}
            aria-current={section === name ? "page" : undefined}
            className={`flex min-h-11 items-center gap-1 border-b-2 text-[11px] font-semibold min-[360px]:text-xs sm:gap-2 sm:text-sm ${section === name ? "border-primary text-primary" : "text-muted-foreground hover:text-foreground border-transparent"}`}
          >
            <Icon aria-hidden className="hidden size-4 min-[440px]:block" />
            {english ? labels[name] : name}
            {!!counts[name] && (
              <span className="bg-muted text-foreground rounded-full px-1 text-[11px] min-[440px]:px-1.5 sm:text-xs">
                {counts[name]}
              </span>
            )}
          </Link>
        ))}
      </div>
    </nav>
  );
}
