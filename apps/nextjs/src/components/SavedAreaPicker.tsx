"use client";

import type { SubmitEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { Compass, Loader2, MapPin, Plus, Trash2 } from "lucide-react";

import type { SavedArea } from "@waslaeuftin/hooks/useSavedAreas";
import { Button } from "@waslaeuftin/components/ui/button";
import { Input } from "@waslaeuftin/components/ui/input";
import {
  addArea,
  DEFAULT_RADIUS_KM,
  MAX_RADIUS_KM,
  MIN_RADIUS_KM,
  removeArea,
} from "@waslaeuftin/hooks/useSavedAreas";
import { useEnglish } from "@waslaeuftin/lib/language";
import { api } from "@waslaeuftin/trpc/react";

type City = Pick<SavedArea, "latitude" | "longitude"> & { name: string };

const pillClass =
  "focus-visible:ring-ring inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold focus-visible:ring-2 focus-visible:outline-none disabled:opacity-50";
const pillState = (active: boolean) =>
  active
    ? "border-primary bg-primary text-primary-foreground"
    : "border-border bg-background hover:bg-muted";

function AreaForm({
  areas,
  onSaved,
}: {
  areas: SavedArea[];
  onSaved: () => void;
}) {
  const id = useId();
  const english = useEnglish();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [city, setCity] = useState<City | null>(null);
  const [name, setName] = useState("");
  const [radiusKm, setRadiusKm] = useState(DEFAULT_RADIUS_KM);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);

  const pending = query !== text.trim();
  const { data, isFetching, isError } = api.cities.search.useQuery(
    { query, includeMovies: false },
    { enabled: Boolean(query) && !pending && !city },
  );
  const results = (!pending && query && data?.cities) || [];
  const trimmedName = name.trim();
  const nameTaken = areas.some(
    (area) => area.name.toLowerCase() === trimmedName.toLowerCase(),
  );

  const chooseCity = ({
    name,
    latitude,
    longitude,
  }: (typeof results)[number]) => {
    if (latitude === null || longitude === null) return;
    setCity({ name, latitude, longitude });
    setName(name);
  };

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (!city) {
      const first = results.find(
        ({ latitude, longitude }) => latitude !== null && longitude !== null,
      );
      if (first) chooseCity(first);
      return;
    }
    if (!trimmedName || nameTaken) return;
    addArea({
      name: trimmedName,
      cityName: city.name,
      latitude: city.latitude,
      longitude: city.longitude,
      radiusKm,
    });
    onSaved();
  };

  if (!city)
    return (
      <form onSubmit={submit}>
        <label htmlFor={`${id}-city`} className="text-xs font-medium">
          {english ? "City for a new area" : "Stadt für ein neues Gebiet"}
        </label>
        <Input
          id={`${id}-city`}
          type="search"
          autoFocus
          autoComplete="off"
          maxLength={200}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={english ? "Search for a city…" : "Stadt suchen…"}
          className="bg-background mt-1 h-10"
        />
        {results.length > 0 && (
          <ul
            aria-label={english ? "Cities found" : "Gefundene Städte"}
            className="mt-1"
          >
            {results.map((result) => {
              const unknown =
                result.latitude === null || result.longitude === null;
              return (
                <li key={result.id}>
                  <button
                    type="button"
                    disabled={unknown}
                    onClick={() => chooseCity(result)}
                    className="hover:bg-accent focus-visible:ring-ring flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left text-sm focus-visible:ring-2 focus-visible:outline-none disabled:opacity-50"
                  >
                    <MapPin
                      aria-hidden="true"
                      className="text-muted-foreground h-4 w-4 shrink-0"
                    />
                    {result.name}
                    {unknown && (
                      <span className="text-xs">
                        {english ? "(Location unknown)" : "(Lage unbekannt)"}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <p role="status" className="text-muted-foreground mt-1 text-xs">
          {text.trim() && results.length === 0
            ? pending || isFetching
              ? english
                ? "Searching…"
                : "Suche läuft…"
              : isError
                ? english
                  ? "Could not load the search. Please try again."
                  : "Die Suche konnte nicht geladen werden. Bitte versuche es erneut."
                : english
                  ? "No city found."
                  : "Keine Stadt gefunden."
            : null}
        </p>
      </form>
    );

  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="flex items-center gap-2 text-sm">
        <MapPin aria-hidden="true" className="text-primary h-4 w-4 shrink-0" />
        <span className="min-w-0 truncate font-semibold">{city.name}</span>
        <button
          type="button"
          onClick={() => setCity(null)}
          className="text-primary focus-visible:ring-ring min-h-8 rounded-md text-xs font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
        >
          {english ? "Change city" : "Andere Stadt"}
        </button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 sm:gap-4">
        <div>
          <label htmlFor={`${id}-name`} className="text-xs font-medium">
            Name
          </label>
          <Input
            id={`${id}-name`}
            autoFocus
            required
            maxLength={40}
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-invalid={nameTaken}
            aria-describedby={nameTaken ? `${id}-taken` : undefined}
            className="bg-background mt-1 h-10"
          />
          {nameTaken && (
            <p id={`${id}-taken`} className="text-destructive mt-1 text-xs">
              {english
                ? "An area with this name already exists."
                : "Ein Gebiet mit diesem Namen gibt es schon."}
            </p>
          )}
        </div>
        <div>
          <label htmlFor={`${id}-radius`} className="text-xs font-medium">
            {english ? "Radius" : "Umkreis"}: {radiusKm} km
          </label>
          <input
            id={`${id}-radius`}
            type="range"
            min={MIN_RADIUS_KM}
            max={MAX_RADIUS_KM}
            step={5}
            value={radiusKm}
            onChange={(event) => setRadiusKm(Number(event.target.value))}
            className="accent-primary focus-visible:ring-ring mt-1 block h-10 w-full focus-visible:ring-2 focus-visible:outline-none"
          />
        </div>
      </div>
      <Button type="submit" size="sm" disabled={!trimmedName || nameTaken}>
        {english ? "Save area" : "Gebiet speichern"}
      </Button>
    </form>
  );
}

interface SavedAreaPickerProps {
  areas: SavedArea[];
  activeId: number | null;
  /** Whether the programme currently follows the live location. */
  live?: boolean;
  isLocating?: boolean;
  onSelect: (id: number) => void;
  onUseLocation?: () => void;
  /** Called after a new area was saved and became the active one. */
  onSaved?: () => void;
}

export function SavedAreaPicker({
  areas,
  activeId,
  live = false,
  isLocating,
  onSelect,
  onUseLocation,
  onSaved,
}: SavedAreaPickerProps) {
  const panelId = useId();
  const english = useEnglish();
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);

  return (
    <div className="mb-3">
      <div
        role="group"
        aria-label={english ? "Area" : "Gebiet"}
        className="flex flex-wrap gap-1.5 p-0.5"
      >
        {areas.map((area) => (
          <button
            key={area.id}
            type="button"
            aria-pressed={area.id === activeId}
            onClick={() => onSelect(area.id)}
            className={`${pillClass} ${pillState(area.id === activeId)}`}
          >
            <span className="max-w-40 truncate">{area.name}</span>
          </button>
        ))}
        {areas.length > 0 && onUseLocation && (
          <button
            type="button"
            aria-pressed={live}
            disabled={isLocating}
            onClick={onUseLocation}
            className={`${pillClass} ${pillState(live)}`}
          >
            {isLocating ? (
              <Loader2
                aria-hidden="true"
                className="h-3.5 w-3.5 animate-spin"
              />
            ) : (
              <Compass aria-hidden="true" className="h-3.5 w-3.5" />
            )}
            {english ? "My location" : "Mein Standort"}
          </button>
        )}
        <button
          ref={toggleRef}
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
          className={`${pillClass} border-border bg-background hover:bg-muted border-dashed`}
        >
          <Plus aria-hidden="true" className="h-3.5 w-3.5" />
          {areas.length > 0
            ? english
              ? "Manage areas"
              : "Gebiete verwalten"
            : english
              ? "Save area"
              : "Gebiet speichern"}
        </button>
      </div>

      <div
        id={panelId}
        hidden={!open}
        className="border-border bg-background/60 mt-2 space-y-3 rounded-xl border p-3 sm:p-4"
      >
        {open && (
          <>
            <AreaForm
              areas={areas}
              onSaved={() => {
                setOpen(false);
                toggleRef.current?.focus();
                onSaved?.();
              }}
            />
            {areas.length > 0 && (
              <ul
                aria-label={english ? "Saved areas" : "Gespeicherte Gebiete"}
                className="divide-border divide-y border-t"
              >
                {areas.map((area) => (
                  <li key={area.id} className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate">
                      {area.name}
                      <span className="text-muted-foreground text-xs">
                        {" · "}
                        {area.radiusKm} km {english ? "around" : "um"}{" "}
                        {area.cityName}
                      </span>
                    </span>
                    <button
                      type="button"
                      aria-label={
                        english
                          ? `Remove ${area.name}`
                          : `${area.name} entfernen`
                      }
                      onClick={() => {
                        removeArea(area.id);
                        toggleRef.current?.focus();
                      }}
                      className="text-muted-foreground hover:text-destructive focus-visible:ring-ring inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:outline-none"
                    >
                      <Trash2 aria-hidden="true" className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-muted-foreground text-xs">
              {english
                ? "Areas are saved locally and optionally in your account."
                : "Gebiete werden lokal und auf Wunsch im Konto gespeichert."}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
