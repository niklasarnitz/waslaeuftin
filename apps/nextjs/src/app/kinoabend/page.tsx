"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { UsersRound, X } from "lucide-react";

import {
  clearShortlist,
  MAX_SHORTLIST,
  toggleShowing,
  useShortlist,
} from "@waslaeuftin/hooks/useShortlist";
import { useEnglish } from "@waslaeuftin/lib/language";
import { api } from "@waslaeuftin/trpc/react";

import { pollError } from "./language";
import { field, primary, Screening, secondary } from "./Screening";

export default function Planner() {
  const english = useEnglish();
  const ids = useShortlist();
  // Keep an untouched default responsive to language changes without replacing
  // anything the visitor has typed or changing titles on existing polls.
  const [draftTitle, setTitle] = useState<string>();
  const title =
    draftTitle ?? (english ? "Our cinema night" : "Unser Kinoabend");
  const [last, setLast] = useState("");
  const router = useRouter();
  const mine = api.polls.mine.useQuery(undefined, {
    gcTime: 0,
    refetchInterval: 15000,
  });
  useEffect(() => {
    try {
      const link = localStorage.getItem("kinoabend:last");
      if (link && /^\/kinoabend\/[a-f0-9-]{36}#[a-f0-9-]{36}$/.test(link))
        setLast(link);
    } catch {
      /* Storage is optional. */
    }
  }, []);
  const query = api.polls.preview.useQuery(ids, {
    enabled: !!ids.length,
    refetchInterval: 60000,
  });
  const create = api.polls.create.useMutation({
    onSuccess: ({ id, owner }) => {
      const link = `/kinoabend/${id}${owner ? `#${owner}` : ""}`;
      try {
        if (owner) localStorage.setItem("kinoabend:last", link);
      } catch {
        /* The organizer can copy the link instead. */
      }
      clearShortlist();
      router.push(link);
    },
  });
  return (
    <>
      <div className="space-y-2">
        <h2 className="text-2xl font-bold tracking-tight">
          {english ? "Go to the cinema together" : "Zusammen ins Kino"}
        </h2>
        <p className="text-muted-foreground text-sm">
          {english
            ? `Collect up to ${MAX_SHORTLIST} screenings from the programme. Then share a link and vote with friends. No sign-up required.`
            : `Sammle bis zu ${MAX_SHORTLIST} Vorstellungen im Programm. Teile dann einen Link und stimme mit Freunden ab. Ohne Anmeldung.`}
        </p>
      </div>
      {mine.data && (
        <section className="space-y-2">
          <h3 className="font-bold">
            {english ? "My cinema nights" : "Meine Kinoabende"}
          </h3>
          <p className="text-muted-foreground text-sm">
            {english
              ? "New polls and votes are linked to your account."
              : "Neue Abstimmungen und Stimmen werden mit deinem Konto verbunden."}
          </p>
          {mine.data.map((poll) => (
            <Link
              key={poll.id}
              href={`/kinoabend/${poll.id}`}
              className="bg-card hover:bg-muted block rounded-xl border p-3"
            >
              <span className="block font-semibold wrap-anywhere">
                {poll.title}
              </span>
              <span className="text-muted-foreground text-sm">
                {poll.organizer
                  ? english
                    ? "Manage"
                    : "Verwalten"
                  : english
                    ? "Participated"
                    : "Teilgenommen"}{" "}
                ·{" "}
                {poll.chosenId
                  ? english
                    ? "Screening chosen"
                    : "Termin festgelegt"
                  : english
                    ? "Open"
                    : "Offen"}
              </span>
            </Link>
          ))}
        </section>
      )}
      {mine.isError && (
        <button className={secondary} onClick={() => void mine.refetch()}>
          {english
            ? "Reload my cinema nights"
            : "Meine Kinoabende erneut laden"}
        </button>
      )}
      {last && (
        <Link
          className="text-primary inline-block text-sm font-semibold hover:underline"
          href={last}
        >
          {english ? "Manage last poll →" : "Letzte Abstimmung verwalten →"}
        </Link>
      )}
      {!ids.length ? (
        <section className="bg-muted/30 space-y-4 rounded-2xl border px-5 py-10 text-center">
          <UsersRound className="text-primary mx-auto size-9" />
          <h3 className="text-lg font-bold">
            {english
              ? "No screenings selected yet"
              : "Noch keine Termine ausgewählt"}
          </h3>
          <p className="text-muted-foreground text-sm">
            {english
              ? "Open “Info” or the screen name next to a showtime, then tap “+ Cinema night”."
              : "Tippe neben der Uhrzeit auf „Infos“ oder den Saalnamen und dann auf „+ Kinoabend“."}
          </p>
          <Link className={`${primary} inline-flex`} href="/">
            {english ? "View programme" : "Zum Programm"}
          </Link>
        </section>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate({ title, showingIds: ids });
          }}
        >
          <label className="block space-y-2 text-sm font-semibold">
            <span>{english ? "Poll title" : "Titel der Abstimmung"}</span>
            <input
              className={field}
              value={title}
              required
              maxLength={80}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <h3 className="font-bold">
            {english ? "Your selection" : "Deine Auswahl"} · {ids.length}/
            {MAX_SHORTLIST}
          </h3>
          {query.isPending && (
            <p role="status">
              {english ? "Loading screenings…" : "Lade Termine…"}
            </p>
          )}
          {query.isError && (
            <button
              type="button"
              className={secondary}
              onClick={() => void query.refetch()}
            >
              {english ? "Reload screenings" : "Termine erneut laden"}
            </button>
          )}
          {query.data &&
            ids.map((id) => {
              const s = query.data.find((row) => row.id === id);
              return (
                <article
                  key={id}
                  className="bg-card flex justify-between gap-2 rounded-2xl border p-4"
                >
                  {s ? (
                    <Screening s={s} />
                  ) : (
                    <p>
                      {english
                        ? "Screening no longer available"
                        : "Vorstellung nicht mehr verfügbar"}
                    </p>
                  )}
                  <button
                    type="button"
                    className="hover:bg-muted grid size-9 shrink-0 place-items-center rounded-full border"
                    aria-label={
                      english
                        ? `Remove ${s?.movie ?? "screening"}`
                        : `${s?.movie ?? "Termin"} entfernen`
                    }
                    onClick={() => toggleShowing(id)}
                  >
                    <X className="size-4" />
                  </button>
                </article>
              );
            })}
          {query.data &&
            (query.data.length !== ids.length ||
              query.data.some((s) => s.status)) && (
              <p role="alert">
                {english
                  ? "Remove unavailable screenings before sharing."
                  : "Entferne nicht verfügbare Termine vor dem Teilen."}
              </p>
            )}
          <div className="flex flex-wrap items-center gap-3">
            <button
              className={primary}
              disabled={
                !title.trim() ||
                !query.isSuccess ||
                query.data.length !== ids.length ||
                query.data.some((s) => s.status) ||
                create.isPending
              }
            >
              {english ? "Create poll" : "Abstimmung erstellen"}
            </button>
            <Link href="/" className={secondary}>
              {english ? "More screenings" : "Weitere Termine"}
            </Link>
          </div>
          {create.isError && (
            <p role="alert">{pollError(create.error.message, english)}</p>
          )}
          <p className="text-muted-foreground text-sm">
            {english
              ? "Everyone with the invitation link can see names and votes. The poll expires 24 hours after the last or chosen screening and is then deleted."
              : "Alle mit dem Einladungslink sehen Namen und Stimmen. Die Abstimmung läuft 24 Stunden nach dem letzten oder festgelegten Termin ab und wird anschließend gelöscht."}
          </p>
        </form>
      )}
    </>
  );
}
