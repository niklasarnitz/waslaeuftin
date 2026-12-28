"use client";

import { useEffect, useState } from "react";
import { captureException } from "@sentry/nextjs";

import { browserEnglish } from "@waslaeuftin/lib/language";

export default function GlobalError({ error }: { error: Error }) {
  const [english, setEnglish] = useState(false);
  useEffect(() => {
    setEnglish(browserEnglish());
  }, []);
  useEffect(() => {
    captureException(error);
  }, [error]);

  return (
    <html lang={english ? "en" : "de"}>
      <body>
        <main
          style={{
            maxWidth: 640,
            margin: "80px auto",
            padding: 24,
            fontFamily: "sans-serif",
            textAlign: "center",
          }}
        >
          <h1>
            {english ? "Something went wrong" : "Etwas ist schiefgelaufen"}
          </h1>
          <p>
            {english
              ? "An unexpected error occurred. Please reload the page or return to the homepage."
              : "Ein unerwarteter Fehler ist aufgetreten. Bitte lade die Seite neu oder kehre zur Startseite zurück."}
          </p>
          <button type="button" onClick={() => window.location.reload()}>
            {english ? "Reload page" : "Seite neu laden"}
          </button>
          {" · "}
          {/* Recover with a full navigation even if the app router has failed. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/">{english ? "Back to home" : "Zur Startseite"}</a>
        </main>
      </body>
    </html>
  );
}
