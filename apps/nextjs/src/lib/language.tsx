"use client";

import { createContext, useContext, useEffect } from "react";
import { useRouter } from "next/navigation";

import { syncPushLanguage } from "@waslaeuftin/helpers/browserPush";

export const EnglishContext = createContext(false);
export const useEnglish = () => useContext(EnglishContext);

// The global error boundary replaces the root layout and its context.
export function browserEnglish() {
  const preference = document.cookie.match(
    /(?:^|;\s*)language=(en|de)(?:;|$)/,
  )?.[1];
  return preference
    ? preference === "en"
    : (navigator.languages
        .find((tag) => /^(en|de)\b/i.test(tag))
        ?.toLowerCase()
        .startsWith("en") ?? false);
}

export function LanguageSwitch() {
  const english = useEnglish();
  const router = useRouter();
  useEffect(() => {
    // Best effort; retry on the next visit if the browser is offline.
    void syncPushLanguage().catch(() => undefined);
  }, [english]);
  return (
    <button
      type="button"
      lang={english ? "de" : "en"}
      className="text-muted-foreground hover:text-foreground min-h-9 text-sm underline-offset-4 hover:underline"
      onClick={() => {
        document.cookie = `language=${english ? "de" : "en"}; Path=/; Max-Age=31536000; SameSite=Lax`;
        router.refresh();
      }}
    >
      {english ? "Deutsch" : "English"}
    </button>
  );
}
