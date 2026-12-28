"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, Film, MapPin, Search } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@waslaeuftin/components/ui/dialog";
import { Input } from "@waslaeuftin/components/ui/input";
import { listingPath } from "@waslaeuftin/helpers/seo";
import { useEnglish } from "@waslaeuftin/lib/language";
import { api } from "@waslaeuftin/trpc/react";

export function CommandSearch({
  inline = false,
  initialQuery = "",
}: {
  inline?: boolean;
  initialQuery?: string;
}) {
  const english = useEnglish();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery.trim());
  const [index, setIndex] = useState(0);
  const [location, setLocation] = useState<{
    latitude: number;
    longitude: number;
  }>();
  const id = useId();
  const router = useRouter();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const changeOpen = useCallback((value: boolean) => {
    if (value) {
      returnFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    } else {
      setIndex(0);
      setText("");
    }
    setOpen(value);
  }, []);
  const visible = open || (inline && !!text.trim());
  const pending = query !== text.trim();
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);
  useEffect(() => {
    if (inline) return;
    function shortcut(event: KeyboardEvent) {
      if (event.key === "k" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        changeOpen(!open);
      }
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, [inline, open, changeOpen]);
  useEffect(() => {
    if (!open || !navigator.geolocation) return;
    let cancelled = false;
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (!cancelled)
          setLocation({
            latitude: coords.latitude,
            longitude: coords.longitude,
          });
      },
      () => {
        if (!cancelled) setLocation(undefined);
      },
      { maximumAge: 300000, timeout: 12000 },
    );
    return () => {
      cancelled = true;
    };
  }, [open]);
  const { data, isFetching, isError } = api.cities.search.useQuery(
    { query, includeMovies: true, location: query ? undefined : location },
    { enabled: visible && !pending },
  );
  const nearby =
    !query && location ? (english ? " nearby" : " in der Nähe") : "";
  const items =
    !data || pending
      ? []
      : [
          ...data.movies.map((movie) => ({
            href: `/movie/${movie.id}`,
            icon: Film,
            name: movie.name,
            detail: ["Film", movie.tmdbMetadata?.releaseDate?.slice(0, 4)]
              .filter(Boolean)
              .join(" · "),
          })),
          ...data.cities.map((city) => ({
            href: listingPath("city", city.slug),
            icon: MapPin,
            name: city.name,
            detail: `${english ? "City" : "Stadt"}${nearby}`,
          })),
          ...data.cinemas.map((cinema) => ({
            href: listingPath("cinema", cinema.slug, null, cinema.id),
            icon: Building2,
            name: cinema.name,
            detail: `${english ? "Cinema" : "Kino"}${nearby} · ${cinema.city.name}`,
          })),
        ];
  const active = items[index] ? index : 0;
  function navigate(href: string) {
    const date = new URLSearchParams(window.location.search).get("date");
    setOpen(false);
    setIndex(0);
    setText("");
    router.push(date ? `${href}?date=${encodeURIComponent(date)}` : href);
  }
  const content = (
    <>
      <div className="focus-within:ring-ring flex items-center rounded-lg px-3 focus-within:ring-2 focus-within:ring-inset">
        <Search
          aria-hidden
          className="text-muted-foreground mr-2 size-4 shrink-0"
        />
        <Input
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setIndex(0);
          }}
          onKeyDown={(event) => {
            if (!visible || !items.length || event.nativeEvent.isComposing)
              return;
            if (event.key === "Enter") {
              event.preventDefault();
              const item = items[active];
              if (item) navigate(item.href);
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const next =
                (active + (event.key === "ArrowDown" ? 1 : -1) + items.length) %
                items.length;
              setIndex(next);
              document
                .getElementById(`${id}-${next}`)
                ?.scrollIntoView({ block: "nearest" });
            }
          }}
          placeholder={
            english
              ? "Search for a city, cinema or film…"
              : "Stadt, Kino oder Film suchen…"
          }
          aria-label={
            english
              ? "Search for a city, cinema or film"
              : "Stadt, Kino oder Film suchen"
          }
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={visible}
          aria-controls={visible ? id : undefined}
          aria-activedescendant={
            visible && items.length ? `${id}-${active}` : undefined
          }
          className="h-12 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
          autoFocus={!inline}
        />
      </div>
      {visible && (
        <>
          <div
            id={id}
            role="listbox"
            aria-label={english ? "Search results" : "Suchergebnisse"}
            className="max-h-72 overflow-y-auto border-t"
          >
            {items.map(({ href, icon: Icon, name, detail }, i) => (
              <button
                key={href}
                id={`${id}-${i}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={active === i}
                onClick={() => navigate(href)}
                onMouseMove={() => setIndex(i)}
                className="aria-selected:bg-accent flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm"
              >
                <Icon
                  aria-hidden
                  className="text-muted-foreground size-4 shrink-0"
                />
                {name}
                <span className="text-muted-foreground ml-auto text-xs">
                  {detail}
                </span>
              </button>
            ))}
          </div>
          {!items.length && (
            <p
              role="status"
              className="text-muted-foreground px-3 py-4 text-sm"
            >
              {pending || isFetching
                ? english
                  ? "Searching…"
                  : "Suche läuft…"
                : isError
                  ? english
                    ? "Search could not be loaded. Please try again."
                    : "Die Suche konnte nicht geladen werden. Bitte versuche es erneut."
                  : english
                    ? "No results found."
                    : "Keine Ergebnisse gefunden."}
            </p>
          )}
        </>
      )}
    </>
  );
  if (inline)
    return (
      <div className="border-input bg-background w-full max-w-xl overflow-hidden rounded-xl border shadow-sm">
        {content}
      </div>
    );
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => changeOpen(true)}
        aria-label={english ? "Open search" : "Suche öffnen"}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="border-input bg-background/60 text-muted-foreground hover:bg-accent hover:text-accent-foreground inline-flex h-10 w-10 items-center justify-center gap-2 rounded-lg border text-sm shadow-sm sm:h-9 sm:w-full sm:max-w-64 sm:px-3"
      >
        <Search aria-hidden className="size-4" />
        <span className="hidden flex-1 text-left sm:inline">
          {english ? "Search…" : "Suchen…"}
        </span>
        <kbd className="bg-muted hidden rounded border px-1.5 text-xs sm:inline-flex">
          ⌘K
        </kbd>
      </button>
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const previous = returnFocusRef.current;
            (previous?.isConnected && previous !== document.body
              ? previous
              : triggerRef.current
            )?.focus();
          }}
          className="top-[20%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-lg [&>button:last-child]:hidden"
        >
          <DialogTitle className="sr-only">
            {english ? "Search" : "Suche"}
          </DialogTitle>
          {content}
        </DialogContent>
      </Dialog>
    </>
  );
}
