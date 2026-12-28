"use client";

import type { ReactNode } from "react";

import { useCinemaPreferences } from "@waslaeuftin/hooks/useCinemaPreferences";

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
  const visible = items.filter(
    (item) => !exclusions.some(({ id }) => id === item.cinemaId),
  );
  return (
    <ul className={className}>
      {visible.map((item) => item.content)}
      {items.length > 0 && !visible.length && (
        <li className="text-muted-foreground text-xs">
          Alle Kinos dieser Auswahl sind ausgeblendet.
        </li>
      )}
    </ul>
  );
}
