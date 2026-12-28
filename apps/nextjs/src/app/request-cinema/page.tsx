import { connection } from "next/server";

import RequestCinemaForm from "@waslaeuftin/app/request-cinema/RequestCinemaForm";
import { getEnglish } from "@waslaeuftin/lib/language-server";

export default async function RequestCinemaPage() {
  await connection();
  const english = await getEnglish();
  if (!process.env.GITHUB_TOKEN) {
    return (
      <main className="mx-auto max-w-xl space-y-4 p-6">
        <h1 className="text-3xl font-bold">
          {english ? "Request a cinema" : "Kino wünschen"}
        </h1>
        <p role="status">
          {english
            ? "The request form is currently unavailable. Please try again later or submit your request directly on GitHub."
            : "Das Wunschformular ist derzeit nicht verfügbar. Bitte versuche es später erneut oder erstelle deinen Wunsch direkt auf GitHub."}
        </p>
        <a
          className="text-primary inline-block hover:underline"
          href="https://github.com/niklasarnitz/waslaeuftin/issues/new"
        >
          {english
            ? "Request a cinema on GitHub (public)"
            : "Kinowunsch auf GitHub erstellen (öffentlich)"}
        </a>
      </main>
    );
  }
  return <RequestCinemaForm />;
}
