import { afterEach, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { EnglishContext } from "@waslaeuftin/lib/language";

let english = false;
let issueNumber: string | null = "123";
const originalToken = process.env.GITHUB_TOKEN;

mock.module("@waslaeuftin/lib/language-server", () => ({
  getEnglish: async () => english,
}));
mock.module("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined }),
  useSearchParams: () =>
    new URLSearchParams(issueNumber ? { "issue-number": issueNumber } : {}),
}));
mock.module("next/server", () => ({ connection: async () => undefined }));
mock.module("@waslaeuftin/trpc/react", () => ({
  api: {
    github: {
      requestMovie: {
        useMutation: () => ({ mutateAsync: async () => undefined }),
      },
    },
  },
}));

const { default: Legal, generateMetadata } = await import("./page");
const { default: NotFound } = await import("../not-found");
const { default: ErrorPage } = await import("../error");
const { default: GlobalError } = await import("../global-error");
const { default: RequestCinemaPage } = await import("../request-cinema/page");
const { default: RequestCinemaForm } =
  await import("../request-cinema/RequestCinemaForm");
const { default: Success } = await import("../request-cinema/success/page");

afterEach(() => {
  english = false;
  issueNumber = "123";
  if (originalToken === undefined) delete process.env.GITHUB_TOKEN;
  else process.env.GITHUB_TOKEN = originalToken;
});

describe.each([false, true])(
  "secondary web pages (English: %s)",
  (useEnglish) => {
    test("legal policy preserves contact details, retention periods and anchors", async () => {
      english = useEnglish;
      const html = renderToStaticMarkup(await Legal());
      expect(html).toContain(
        useEnglish ? "Legal information" : "Rechtliche Informationen",
      );
      for (const id of ["datenschutz", "fehlerdiagnose", "impressum"])
        expect(html).toContain(`id="${id}"`);
      for (const text of [
        "Niklas Arnitz",
        "Postfach 1173",
        "76448 Durmersheim",
        "arnitz(DOT)email",
        "Hetzner",
        "Umami",
        "Bugsink",
        "14",
        "30",
      ])
        expect(html).toContain(text);
      expect(html).toContain(
        useEnglish ? "28 December 2026" : "28. Dezember 2026",
      );
      expect(html).toContain(useEnglish ? "180 days" : "180 Tagen");
      expect(html).toContain(
        useEnglish ? "recovery code" : "Wiederherstellung",
      );
      expect(html).toContain(useEnglish ? "Article 21 GDPR" : "Art. 21 DSGVO");
      expect(html).toContain(useEnglish ? "Do Not Track" : "Do-Not-Track");
      expect(html).toContain(
        "Global Privacy Control".replaceAll(" ", useEnglish ? " " : "-"),
      );
      expect(html).toContain(
        useEnglish
          ? "not sent to the Sentry cloud service"
          : "Sentry-Cloud-Dienst",
      );
      const metadata = await generateMetadata();
      expect(metadata.title).toBe(
        useEnglish
          ? "Legal information | wasläuft.in"
          : "Rechtliche Informationen | wasläuft.in",
      );
      expect(metadata.alternates?.canonical).toBe("/legal");
    });

    test("not-found localises navigation without changing destinations", async () => {
      english = useEnglish;
      const html = renderToStaticMarkup(await NotFound());
      expect(html).toContain(
        useEnglish ? "Page not found" : "Seite nicht gefunden",
      );
      expect(html).toContain(
        useEnglish ? "Browse cities" : "Städte durchsuchen",
      );
      expect(html).toContain('href="/"');
      expect(html).toContain('href="/city/berlin"');
    });

    test("request form localises fields, publication disclosure and required labels", () => {
      const html = renderToStaticMarkup(
        <EnglishContext value={useEnglish}>
          <RequestCinemaForm />
        </EnglishContext>,
      );
      expect(html).toContain(useEnglish ? "Request a cinema" : "Kino wünschen");
      expect(html).toContain(useEnglish ? "Cinema name" : "Kino Name");
      expect(html).toContain(
        useEnglish ? "Cinema website URL" : "Kino Homepage URL",
      );
      expect(html).toContain(
        useEnglish
          ? "published publicly on GitHub"
          : "öffentlich auf GitHub veröffentlicht",
      );
      expect(html).toContain(
        useEnglish
          ? "Please do not enter any personal data"
          : "Bitte gib keine persönlichen Daten ein",
      );
      expect(html.match(/\(required\)|\(Pflichtfeld\)/g)).toHaveLength(3);
      expect(html).toContain(useEnglish ? "(required)" : "(Pflichtfeld)");
      expect(html).toContain('type="url"');
    });

    test("unavailable request form localises its public GitHub alternative", async () => {
      english = useEnglish;
      delete process.env.GITHUB_TOKEN;
      const html = renderToStaticMarkup(await RequestCinemaPage());
      expect(html).toContain(
        useEnglish ? "currently unavailable" : "derzeit nicht verfügbar",
      );
      expect(html).toContain(useEnglish ? "(public)" : "(öffentlich)");
      expect(html).toContain(
        'href="https://github.com/niklasarnitz/waslaeuftin/issues/new"',
      );
    });

    test("success localises the confirmation and preserves the issue URL", () => {
      const html = renderToStaticMarkup(
        <EnglishContext value={useEnglish}>
          <Success />
        </EnglishContext>,
      );
      expect(html).toContain(
        useEnglish ? "Cinema request saved" : "Kinowunsch gespeichert",
      );
      expect(html).toContain(
        useEnglish
          ? "Thank you for your request"
          : "Vielen Dank für deinen Wunsch",
      );
      expect(html).toContain(
        'href="https://github.com/niklasarnitz/waslaeuftin/issues/123"',
      );
      issueNumber = null;
      const withoutIssue = renderToStaticMarkup(
        <EnglishContext value={useEnglish}>
          <Success />
        </EnglishContext>,
      );
      expect(withoutIssue).not.toContain("github.com");
    });

    test("error boundary localises recovery controls", () => {
      const html = renderToStaticMarkup(
        <EnglishContext value={useEnglish}>
          <ErrorPage
            error={new Error("private details")}
            reset={() => undefined}
          />
        </EnglishContext>,
      );
      expect(html).toContain(
        useEnglish ? "Something went wrong" : "Etwas ist schiefgelaufen",
      );
      expect(html).toContain(useEnglish ? "Try again" : "Erneut versuchen");
      expect(html).not.toContain("private details");
    });
  },
);

test("global error renders safely without browser globals or a language provider", () => {
  const html = renderToStaticMarkup(
    <GlobalError error={new Error("private details")} />,
  );
  expect(html).toContain('<html lang="de">');
  expect(html).toContain("Seite neu laden");
  expect(html).toContain('href="/"');
  expect(html).not.toContain("private details");
});
