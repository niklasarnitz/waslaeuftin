"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Check, Copy, Star, Trophy, Users } from "lucide-react";

import type { RouterInputs, RouterOutputs } from "@waslaeuftin/api";
import { filmGenres } from "@waslaeuftin/helpers/discovery";
import {
  matchedLanguage,
  matchesFormat,
} from "@waslaeuftin/helpers/programmePreferences";
import { useCinemaPreferences } from "@waslaeuftin/hooks/useCinemaPreferences";
import { useRecommendationPreferences } from "@waslaeuftin/hooks/useRecommendationPreferences";
import { useShortlist } from "@waslaeuftin/hooks/useShortlist";
import { useWatchlist } from "@waslaeuftin/hooks/useWatchlist";
import { api } from "@waslaeuftin/trpc/react";

import { dateLabel, field, primary, Screening, secondary } from "../Screening";

type Access = RouterInputs["polls"]["read"];
type Poll = RouterOutputs["polls"]["read"];
const choices = ["yes", "maybe", "no"] as const;
type Choice = (typeof choices)[number];
const labels = { yes: "Ja", maybe: "Vielleicht", no: "Nein" };
const colors = {
  yes: "bg-emerald-700 text-white",
  maybe: "bg-amber-300 text-amber-950",
  no: "bg-rose-700 text-white",
};

function CopyLink({ url, label }: { url: string; label: string }) {
  const [state, setState] = useState("");
  return (
    <div>
      <button
        type="button"
        className={`${secondary} inline-flex items-center gap-2`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            setState("copied");
            setTimeout(() => setState(""), 2200);
          } catch {
            setState("manual");
          }
        }}
      >
        {state === "copied" ? (
          <Check className="size-4" />
        ) : (
          <Copy className="size-4" />
        )}
        {state === "copied" ? "Kopiert" : label}
      </button>
      {state === "manual" && (
        <input
          readOnly
          aria-label={label}
          className={field}
          value={url}
          onFocus={(e) => e.target.select()}
        />
      )}
    </div>
  );
}

export default function PollPage() {
  const { id } = useParams<{ id: string }>();
  const [access, setAccess] = useState<Access>();
  const [temporary, setTemporary] = useState(false);
  useEffect(() => {
    const key = `kinoabend:voter:${id}`;
    let voter = crypto.randomUUID().toString();
    try {
      voter = localStorage.getItem(key) ?? voter;
      localStorage.setItem(key, voter);
    } catch {
      setTemporary(true);
    }
    const update = () =>
      setAccess({ id, voter, owner: location.hash.slice(1) || undefined });
    update();
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, [id]);
  const query = api.polls.read.useQuery(access ?? { id, voter: "" }, {
    enabled: access?.id === id,
    gcTime: 0,
    retry: false,
    refetchInterval: 15000,
  });
  const utils = api.useUtils();
  const vote = api.polls.vote.useMutation({
    onSuccess: () => utils.polls.read.invalidate({ id }),
  });
  if (query.isError && (!query.data || query.error.data?.code === "NOT_FOUND"))
    return (
      <section className="space-y-3">
        <h2 className="text-xl font-bold">
          {query.error.data?.code === "NOT_FOUND"
            ? "Abstimmung abgelaufen oder nicht gefunden"
            : "Abstimmung nicht verfügbar"}
        </h2>
        <Link href="/kinoabend" className="text-primary">
          Neuen Kinoabend planen
        </Link>
      </section>
    );
  if (!query.data || !access || access.id !== id)
    return <p role="status">Abstimmung wird geladen…</p>;
  return (
    <>
      {query.isError && (
        <p role="alert">
          Aktualisierung fehlgeschlagen. Deine Eingaben bleiben erhalten.{" "}
          <button className={secondary} onClick={() => void query.refetch()}>
            Erneut versuchen
          </button>
        </p>
      )}
      {temporary && !query.data.pollSync && (
        <p role="alert">
          Speicher blockiert. Du kannst deine Stimme nur bis zum Neuladen
          ändern.
        </p>
      )}
      <Ballot
        key={JSON.stringify([
          id,
          query.data.version,
          query.data.pollSync,
          query.data.ballots.find((b) => b.mine),
          query.data.favoriteId,
        ])}
        poll={query.data}
        access={access}
        vote={vote}
      />
    </>
  );
}

function Ballot({
  poll,
  access,
  vote,
}: {
  poll: Poll;
  access: Access;
  vote: ReturnType<typeof api.polls.vote.useMutation>;
}) {
  const { id, owner, voter } = access;
  const { rows, ballots, version, chosenId } = poll;
  const mine = ballots.find((b) => b.mine);
  const [name, setName] = useState(mine?.name ?? "");
  const [answers, setAnswers] = useState<Record<number, Choice>>(() => {
    const saved: Record<number, Choice> = {};
    if (mine)
      for (const choice of choices)
        for (const row of mine[choice]) saved[row] = choice;
    return saved;
  });
  const active = rows.filter((s) => !s.status);
  const { preferences, exclusions } = useCinemaPreferences();
  const { favorites, source } = useRecommendationPreferences();
  const { movies } = useWatchlist();
  const [favorite, setFavorite] = useState(poll.favoriteId);
  const favoriteId =
    active.find((s) => s.id === favorite && answers[s.id] !== "no")?.id ?? null;
  const personal = active
    .filter(
      (s) =>
        !chosenId &&
        answers[s.id] !== "no" &&
        !exclusions.some((c) => c.id === s.cinemaId),
    )
    .map((s) => {
      const saved =
        source === "include" &&
        movies.some(
          (m) =>
            m.movieId === s.movieId ||
            (s.tmdbId !== null && m.tmdbId === s.tmdbId),
        );
      const reasons = [
        saved && "Merkliste",
        ...filmGenres(s.genres).filter((g) => favorites.includes(g)),
        preferences.pinnedIds.includes(s.cinemaId) && "Lieblingskino",
        matchedLanguage(s, preferences),
        matchesFormat(s, preferences) && preferences.format,
      ].filter(Boolean);
      return { id: s.id, reasons };
    })
    .filter((s) => s.reasons.length)
    .sort((a, b) => b.reasons.length - a.reasons.length)[0];
  const shortlist = useShortlist();
  const extra = shortlist.filter((i) => !rows.some((s) => s.id === i));
  const [editing, setEditing] = useState(false);
  const additions = api.polls.preview.useQuery(extra, {
    enabled: editing && extra.length > 0,
  });
  const [title, setTitle] = useState(poll.title);
  const options = [
    ...active,
    ...(additions.data ?? []).filter((s) => !s.status),
  ];
  const [selection, setSelected] = useState(active.map((s) => s.id));
  const selected = selection.filter((id) => options.some((s) => s.id === id));
  const utils = api.useUtils();
  const refresh = () => utils.polls.read.invalidate({ id });
  const link = api.polls.link.useMutation({ onSuccess: refresh });
  const manage = api.polls.manage.useMutation({ onSuccess: refresh });
  const submit = (action: RouterInputs["polls"]["manage"]["action"]) => {
    if (poll.organizer) manage.mutate({ id, owner, version, action });
  };
  const invite = `${location.origin}/kinoabend/${id}`;
  const available = active.map((s) => s.id);
  const count = (i: number, c: Choice) =>
    ballots.filter((b) => b[c].includes(i)).length;
  const best = Math.max(0, ...available.map((i) => count(i, "yes")));
  const answersFor = (choice: Choice) =>
    available.filter((i) => answers[i] === choice);
  const error = manage.error ?? vote.error ?? link.error;
  return (
    <>
      <header className="space-y-3">
        <p className="text-primary text-xs font-bold tracking-wider uppercase">
          {chosenId ? "Termin festgelegt" : "Abstimmung offen"} ·{" "}
          {ballots.length} {ballots.length === 1 ? "Stimme" : "Stimmen"}
        </p>
        <h2 className="text-2xl font-bold tracking-tight wrap-anywhere">
          {poll.title}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <CopyLink url={invite} label="Einladungslink kopieren" />
          {poll.organizer && (
            <button className={secondary} onClick={() => setEditing(!editing)}>
              {editing ? "Schließen" : "Verwalten"}
            </button>
          )}
        </div>
        {poll.duplicateName && (
          <div className="bg-muted space-y-2 rounded-lg p-3 text-sm wrap-anywhere">
            <p>
              Gehören beide Stimmen dir? Wähle nur dann eine aus. Die andere
              wird gelöscht.
            </p>
            <div className="flex flex-wrap gap-2">
              {(["account", "local"] as const).map((keep) => (
                <button
                  key={keep}
                  className={secondary}
                  disabled={link.isPending}
                  onClick={() => link.mutate({ id, voter, keep })}
                >
                  {keep === "account"
                    ? `Kontostimme (${mine?.name})`
                    : `Lokale Stimme (${poll.duplicateName})`}{" "}
                  behalten
                </button>
              ))}
            </div>
          </div>
        )}
        {poll.canLink && (
          <div className="space-y-2 text-sm">
            <p>
              Gehören die lokale Stimme oder der Verwaltungslink dir? Verbinde
              sie nur dann mit deinem Konto.
            </p>
            <button
              className={secondary}
              disabled={link.isPending}
              onClick={() => link.mutate(access)}
            >
              Mit Konto verbinden
            </button>
          </div>
        )}
        {(poll.accountOwner || poll.linkedVote) && (
          <p className="text-primary text-sm">
            {poll.accountOwner && poll.linkedVote
              ? "Verwaltung und Stimme"
              : poll.accountOwner
                ? "Verwaltung"
                : "Stimme"}{" "}
            mit Konto verbunden
          </p>
        )}
        {owner && !poll.ownerLink && (
          <p role="alert">Der Verwaltungslink ist ungültig.</p>
        )}
        {poll.ownerLink && (
          <p className="text-muted-foreground text-xs">
            Diese Adresse ist privat. Teile nur den Einladungslink.
          </p>
        )}
      </header>
      {editing && poll.organizer && (
        <section className="bg-muted/50 space-y-3 rounded-2xl p-4 text-sm">
          {poll.ownerLink && (
            <CopyLink
              url={`${invite}#${owner}`}
              label="Privaten Verwaltungslink kopieren"
            />
          )}
          {chosenId ? (
            <button
              className={primary}
              disabled={manage.isPending}
              onClick={() => submit({ kind: "reopen" })}
            >
              Abstimmung wieder öffnen
            </button>
          ) : (
            <>
              <label className="block font-semibold">
                Titel
                <input
                  className={field}
                  value={title}
                  maxLength={80}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <p>
                Weitere Termine im Programm sammeln und hier auswählen. Stimmen
                für entfernte Termine und alle privaten Favoriten werden
                gelöscht.
              </p>
              {options.map((s) => (
                <label key={s.id} className="flex items-start gap-2">
                  <input
                    className="mt-1 size-4 shrink-0"
                    type="checkbox"
                    checked={selected.includes(s.id)}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...selected, s.id]
                          : selected.filter((i) => i !== s.id),
                      )
                    }
                  />
                  {dateLabel.format(s.dateTime)} · {s.movie} · {s.venue}
                </label>
              ))}
              {active.length !== rows.length && (
                <p>Nicht verfügbare Termine werden beim Speichern entfernt.</p>
              )}
              <button
                className={primary}
                disabled={
                  !title.trim() ||
                  !selected.length ||
                  selected.length > 12 ||
                  manage.isPending
                }
                onClick={() =>
                  submit({ kind: "edit", title, showingIds: selected })
                }
              >
                Änderungen speichern ({selected.length}/12)
              </button>
            </>
          )}
        </section>
      )}
      {poll.missing.length > 0 && (
        <p role="alert">
          {poll.missing.includes(chosenId ?? 0)
            ? "Der gewählte Termin ist nicht mehr verfügbar."
            : `${poll.missing.length} Termine nicht mehr verfügbar.`}
        </p>
      )}
      {!chosenId && !!active.length && (
        <div className="flex items-end gap-3">
          <label className="min-w-0 flex-1 text-sm font-semibold">
            Dein Name
            <input
              className={`${field} mt-1`}
              value={name}
              placeholder="Spitzname"
              maxLength={40}
              onChange={(e) => {
                vote.reset();
                setName(e.target.value);
              }}
            />
          </label>
          <button
            className={`${secondary} min-h-11`}
            onClick={() => {
              vote.reset();
              setAnswers(
                Object.fromEntries(available.map((i) => [i, "yes" as const])),
              );
            }}
          >
            Alle passen
          </button>
        </div>
      )}
      {rows
        .filter((s) => !chosenId || chosenId === s.id)
        .map((s) => {
          const leading =
            !s.status && !chosenId && best > 0 && count(s.id, "yes") === best;
          return (
            <article
              key={s.id}
              className={`bg-card space-y-3 rounded-2xl border p-4 ${leading || chosenId ? "border-primary/60 ring-primary/15 ring-1" : ""}`}
            >
              {poll.suggestionId === s.id ? (
                <div className="bg-primary/10 rounded-xl p-3 text-xs">
                  <p className="text-primary mb-1 flex items-center gap-2 text-sm font-bold">
                    <Users className="size-4" />
                    Unser Gruppentipp
                  </p>
                  Niemand hat abgesagt. Bei gleich vielen Zusagen zählen eure
                  Favoriten, danach der frühere Start.
                </div>
              ) : (
                leading && (
                  <p className="text-primary flex items-center gap-1 text-xs font-bold">
                    <Trophy className="size-4" />
                    Meiste Zusagen · {best} von {ballots.length}
                  </p>
                )
              )}
              <Screening s={s} />
              {personal?.id === s.id && (
                <p className="text-primary text-xs font-semibold">
                  Für dich · {personal.reasons.join(" · ")}
                </p>
              )}
              {!chosenId && !s.status && (
                <div
                  role="group"
                  aria-label={`${s.movie} ${dateLabel.format(s.dateTime)}`}
                  className="grid grid-cols-3 gap-2"
                >
                  {choices.map((choice) => (
                    <button
                      key={choice}
                      aria-pressed={answers[s.id] === choice}
                      className={`min-h-11 rounded-xl text-sm font-semibold ${answers[s.id] === choice ? colors[choice] : "hover:bg-muted border"}`}
                      onClick={() => {
                        vote.reset();
                        if (choice === "no" && favorite === s.id)
                          setFavorite(null);
                        setAnswers({ ...answers, [s.id]: choice });
                      }}
                    >
                      {labels[choice]}
                    </button>
                  ))}
                </div>
              )}
              {!chosenId &&
                !s.status &&
                answers[s.id] &&
                answers[s.id] !== "no" && (
                  <button
                    className="text-primary flex min-h-10 items-center gap-2 text-sm font-semibold hover:underline"
                    aria-pressed={favoriteId === s.id}
                    onClick={() => {
                      vote.reset();
                      setFavorite(favoriteId === s.id ? null : s.id);
                    }}
                  >
                    <Star
                      className="size-4"
                      fill={favoriteId === s.id ? "currentColor" : "none"}
                    />
                    {favoriteId === s.id
                      ? "Privaten Favoriten entfernen"
                      : "Als privaten Favoriten wählen"}
                  </button>
                )}
              {!!ballots.length && (
                <details className="text-sm">
                  <summary className="text-muted-foreground cursor-pointer">
                    {choices
                      .map((c) => `${count(s.id, c)} ${labels[c]}`)
                      .join(" · ")}
                  </summary>
                  {choices.map((c) => (
                    <p className="mt-1 wrap-anywhere" key={c}>
                      {labels[c]}:{" "}
                      {ballots
                        .filter((b) => b[c].includes(s.id))
                        .map((b) => b.name)
                        .join(", ") || "–"}
                    </p>
                  ))}
                </details>
              )}
              {poll.organizer && !chosenId && !s.status && (
                <button
                  className="text-primary text-sm font-semibold hover:underline"
                  disabled={manage.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        `${s.movie} am ${dateLabel.format(s.dateTime)} festlegen und Abstimmung schließen?`,
                      )
                    )
                      submit({ kind: "choose", showingId: s.id });
                  }}
                >
                  Diesen Termin festlegen
                </button>
              )}
            </article>
          );
        })}
      {!chosenId && !!active.length && (
        <div className="space-y-2">
          <p className="text-muted-foreground text-xs leading-relaxed">
            Optional: Beim Abstimmen speichern wir deinen Stern für den
            Gruppentipp. Wir zeigen keine einzelnen Favoriten. Der Tipp
            erscheint ab zwei Stimmen, wenn alle einen Stern setzen und ein
            Termin ohne Nein bleibt.
          </p>
          <button
            className={`${primary} w-full`}
            disabled={
              vote.isPending ||
              !name.trim() ||
              available.some((i) => !answers[i])
            }
            onClick={() =>
              vote.mutate({
                id,
                voter,
                linkedVote: poll.linkedVote,
                version,
                name,
                favoriteId,
                yes: answersFor("yes"),
                maybe: answersFor("maybe"),
                no: answersFor("no"),
              })
            }
          >
            {mine ? "Stimme ändern" : "Abstimmen"}
          </button>
          {vote.isSuccess && (
            <p role="status" className="text-primary text-sm font-semibold">
              Stimme gespeichert.
            </p>
          )}
          <p className="text-muted-foreground text-xs">
            Gib deinen Namen ein und wähle für jeden Termin eine Antwort. Alle
            mit dem Link sehen Namen und Stimmen.{" "}
            {poll.linkedVote || (poll.pollSync && !mine)
              ? "Deine Stimme wird mit deinem Konto abgeglichen."
              : "Du kannst deine Stimme in diesem Browser ändern."}
          </p>
        </div>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error.message}
        </p>
      )}
      <p className="text-muted-foreground text-xs">
        Keine Reservierung. Die Abstimmung läuft am{" "}
        {dateLabel.format(poll.expiresAt)} Uhr ab und wird anschließend
        gelöscht.
      </p>
    </>
  );
}
