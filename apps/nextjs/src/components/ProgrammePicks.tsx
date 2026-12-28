"use client";

import type { ReactNode } from "react";

import { useCinemaPreferences } from "@waslaeuftin/hooks/useCinemaPreferences";
import { useEnglish } from "@waslaeuftin/lib/language";

// Keep the city and homepage selections server-rendered, then apply this
// browser's exclusions without fetching the entire programme again.
export function ProgrammePicks({
  items,
  className,
}: {
  items: { cinemaId?: number; content: ReactNode }[];
  className: string;
}) {
  const { exclusions } = useCinemaPreferences();
  const english = useEnglish();
  const visible = items.filter(
    (item) => !exclusions.some(({ id }) => id === item.cinemaId),
  );
  return (
    <ul className={className}>
      {visible.map((item) => item.content)}
      {items.length > 0 && !visible.length && (
        <li className="text-muted-foreground text-xs">
          {english
            ? "All cinemas in this selection are hidden."
            : "Alle Kinos dieser Auswahl sind ausgeblendet."}
        </li>
      )}
    </ul>
  );
}
