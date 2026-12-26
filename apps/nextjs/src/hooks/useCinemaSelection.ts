"use client";

import { useMemo, useState } from "react";

export function useCinemaSelection<T extends { id: number }>(cinemas: T[]) {
  const [selection, setSelection] = useState<number[]>([]);
  const selectedIds = useMemo(() => {
    const availableIds = new Set(cinemas.map((cinema) => cinema.id));
    return selection.filter((id) => availableIds.has(id));
  }, [cinemas, selection]);
  const filteredCinemas = useMemo(() => {
    if (!selectedIds.length) return cinemas;
    const selectedSet = new Set(selectedIds);
    return cinemas.filter((cinema) => selectedSet.has(cinema.id));
  }, [cinemas, selectedIds]);

  return {
    selectedIds,
    filteredCinemas,
    toggleCinema: (id: number) =>
      setSelection((previous) =>
        previous.includes(id)
          ? previous.filter((selected) => selected !== id)
          : [...previous, id],
      ),
    clearSelection: () => setSelection([]),
  };
}
