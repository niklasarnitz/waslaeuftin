import { connection } from "next/server";

import RequestCinemaForm from "@waslaeuftin/app/request-cinema/RequestCinemaForm";

export default async function RequestCinemaPage() {
  await connection();
  if (!process.env.GITHUB_TOKEN) {
    return (
      <main className="mx-auto max-w-xl space-y-4 p-6">
        <h1 className="text-3xl font-bold">Kino wünschen</h1>
        <p role="status">
          Das Wunschformular ist derzeit nicht verfügbar. Bitte versuche es
          später erneut oder erstelle deinen Wunsch direkt auf GitHub.
        </p>
        <a
          className="text-primary inline-block hover:underline"
          href="https://github.com/niklasarnitz/waslaeuftin/issues/new"
        >
          Kinowunsch auf GitHub erstellen (öffentlich)
        </a>
      </main>
    );
  }
  return <RequestCinemaForm />;
}
