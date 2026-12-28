import "@waslaeuftin/styles/globals.css";

import type { Metadata } from "next";
import { Libre_Franklin, Rubik } from "next/font/google";
import Link from "next/link";
import moment from "moment-timezone";
import { NuqsAdapter } from "nuqs/adapters/next/app";

import { AccountSyncProvider } from "@waslaeuftin/components/AccountSync";
import { Analytics } from "@waslaeuftin/components/Analytics";
import { SystemThemeListener } from "@waslaeuftin/components/ThemeToggle";
import { TrackerrProvider } from "@waslaeuftin/components/Trackerr";
import { SITE_URL } from "@waslaeuftin/helpers/seo";
import { EnglishContext, LanguageSwitch } from "@waslaeuftin/lib/language";
import { getEnglish } from "@waslaeuftin/lib/language-server";
import { applyTheme } from "@waslaeuftin/lib/theme";
import { TRPCReactProvider } from "@waslaeuftin/trpc/react";

const rubik = Rubik({
  subsets: ["latin"],
  display: "swap",
  preload: false,
  variable: "--font-rubik",
});

const libre_franklin = Libre_Franklin({
  subsets: ["latin"],
  display: "swap",
  preload: false,
  variable: "--font-libre_franklin",
});

export async function generateMetadata(): Promise<Metadata> {
  return {
    metadataBase: new URL(SITE_URL),
    title: "wasläuft․in",
    description: (await getEnglish())
      ? "Find films, local cinemas and showtimes near you, today and in the days ahead."
      : "wasläuft․in ist ein Projekt, das es zum Ziel hat, eine Überblicksseite für deine Stadt bereitzustellen, auf der du siehst, welche Filme heute und in der Zukunft in deiner Stadt laufen.",
    other: {
      "apple-itunes-app": "app-id=6781673099",
    },
  };
}

moment().tz("Europe/Berlin");
moment.tz.setDefault("Europe/Berlin");

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const english = await getEnglish();
  return (
    <html lang={english ? "en-GB" : "de"} suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{ __html: `(${applyTheme.toString()})();` }}
        />
      </head>
      <body className={libre_franklin.variable + " " + rubik.variable}>
        <EnglishContext value={english}>
          <SystemThemeListener />
          <NuqsAdapter>
            <TRPCReactProvider>
              <AccountSyncProvider>
                <TrackerrProvider>{children}</TrackerrProvider>
              </AccountSyncProvider>
            </TRPCReactProvider>
          </NuqsAdapter>
          <footer className="border-border/70 bg-background/80 mt-4 border-t py-4 backdrop-blur">
            <div className="mx-auto flex w-full max-w-[1200px] flex-wrap items-center justify-center gap-x-4 gap-y-2 px-4 md:justify-end md:px-6">
              <Link
                href="/request-cinema"
                className="text-muted-foreground hover:text-foreground text-sm font-light"
              >
                {english ? "Suggest a cinema" : "Kino wünschen"}
              </Link>
              <Link
                href="/legal"
                className="text-muted-foreground hover:text-foreground text-sm font-light"
              >
                {english ? "Legal" : "Rechtliches"}
              </Link>
              <Link
                href="https://github.com/niklasarnitz/waslaeuftin"
                className="text-muted-foreground hover:text-foreground text-sm font-light"
              >
                GitHub
              </Link>
              <LanguageSwitch />
            </div>
          </footer>
        </EnglishContext>
        <Analytics />
      </body>
    </html>
  );
}
