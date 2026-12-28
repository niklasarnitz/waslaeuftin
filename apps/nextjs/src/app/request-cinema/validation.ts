import type { Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";

import type { RequestCinemaFormData } from "@waslaeuftin/validators";
import { RequestCinemaSchema } from "@waslaeuftin/validators";

// Keep the shared schema (including trimming and URL restrictions) authoritative.
export function requestCinemaResolver(
  english: boolean,
): Resolver<RequestCinemaFormData> {
  const resolve = zodResolver(RequestCinemaSchema);
  return async (values, context, options) => {
    const result = await resolve(values, context, options);
    for (const [name, error] of Object.entries(result.errors)) {
      if (!error) continue;
      switch (error.type) {
        case "too_small":
        case "invalid_type":
          error.message = english
            ? "This field must not be empty."
            : "Die Eingabe darf nicht leer sein.";
          break;
        case "too_big":
          error.message = english
            ? "This value is too long."
            : "Die Eingabe ist zu lang.";
          break;
        case "invalid_format":
          error.message =
            name === "cinemaHomepageUrl"
              ? english
                ? "Please enter a valid HTTP or HTTPS address."
                : "Bitte eine gültige HTTP- oder HTTPS-Adresse eingeben."
              : english
                ? "Please enter a single line only."
                : "Bitte nur eine Zeile eingeben.";
          break;
      }
    }
    return result;
  };
}
