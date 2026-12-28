import { cache } from "react";
import { cookies, headers } from "next/headers";

export function prefersEnglish(preference?: string, acceptLanguage = "") {
  if (preference === "en" || preference === "de") return preference === "en";
  let best = 0;
  let english = false;
  for (const entry of acceptLanguage.toLowerCase().split(",")) {
    const [tag, quality] = entry.trim().split(/;\s*q=/);
    const language = tag?.split("-")[0];
    const weight = Number(quality ?? 1);
    if (
      (language === "en" || language === "de") &&
      weight > best &&
      weight <= 1
    ) {
      best = weight;
      english = language === "en";
    }
  }
  return english;
}

export const getEnglish = cache(async () =>
  prefersEnglish(
    (await cookies()).get("language")?.value,
    (await headers()).get("accept-language") ?? "",
  ),
);
