"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { useForm } from "react-hook-form";

import type { RequestCinemaFormData } from "@waslaeuftin/validators";
import { requestCinemaResolver } from "@waslaeuftin/app/request-cinema/validation";
import { InputFormField } from "@waslaeuftin/components/input-form-field";
import { Button } from "@waslaeuftin/components/ui/button";
import { Form } from "@waslaeuftin/components/ui/form";
import { useEnglish } from "@waslaeuftin/lib/language";
import { api } from "@waslaeuftin/trpc/react";

export default function RequestCinemaForm() {
  const english = useEnglish();
  const form = useForm<RequestCinemaFormData>({
    resolver: requestCinemaResolver(english),
    defaultValues: { cinemaName: "", city: "", cinemaHomepageUrl: "" },
  });

  useEffect(() => {
    // Reword existing validation errors without resetting values or showing
    // errors on fields the user has not tried to submit yet.
    const invalidFields = (
      ["cinemaName", "city", "cinemaHomepageUrl"] as const
    ).filter((name) => form.getFieldState(name).error);
    if (invalidFields.length > 0) void form.trigger(invalidFields);
  }, [english, form]);

  const { mutateAsync: createMovieRequest } =
    api.github.requestMovie.useMutation();

  const router = useRouter();

  const onValidData = async (data: RequestCinemaFormData) => {
    form.clearErrors("root");
    try {
      const issue = await createMovieRequest(data);

      if (issue) {
        router.push(`/request-cinema/success?issue-number=${issue.number}`);
      } else {
        form.setError("root", { type: "not-sent" });
      }
    } catch {
      form.setError("root", { type: "send-error" });
    }
  };

  return (
    <div className="flex flex-col items-center justify-center space-y-4 p-4">
      <Form {...form}>
        <form onSubmit={form.handleSubmit(onValidData)} noValidate>
          <div className="flex flex-col space-y-4 py-4">
            <h1 className="text-3xl font-bold">
              {english ? "Request a cinema" : "Kino wünschen"}
            </h1>
            <p className="text-muted-foreground">
              {english
                ? "Request cinemas that are not yet available on waslaeuft.in."
                : "Hier kannst du dir Kinos, die noch nicht bei waslaeuft.in verfügbar sind, wünschen."}
            </p>
            <p className="text-muted-foreground text-sm">
              {english
                ? "Your request, including the cinema name, city and website, will be published publicly on GitHub. Please do not enter any personal data."
                : "Dein Wunsch wird mit Kinoname, Stadt und Homepage öffentlich auf GitHub veröffentlicht. Bitte gib keine persönlichen Daten ein."}
            </p>

            <InputFormField
              name="cinemaName"
              label={english ? "Cinema name" : "Kino Name"}
              placeholder={
                english ? "Example Cinema" : "Filmpalast Musterstadt"
              }
              control={form.control}
              required
            />
            <InputFormField
              name="city"
              label={english ? "City" : "Stadt"}
              placeholder={english ? "Example City" : "Musterstadt"}
              control={form.control}
              required
            />
            <InputFormField
              name="cinemaHomepageUrl"
              label={english ? "Cinema website URL" : "Kino Homepage URL"}
              placeholder={
                english
                  ? "https://www.example.com"
                  : "https://www.filmpalast-musterstadt.de"
              }
              control={form.control}
              type="url"
              required
            />
            {form.formState.errors.root && (
              <p
                role="alert"
                className="text-sm text-red-600 dark:text-red-400"
              >
                {form.formState.errors.root.type === "not-sent"
                  ? english
                    ? "Your cinema request could not be sent. Please try again later. Your entries have been kept."
                    : "Der Kinowunsch konnte nicht gesendet werden. Bitte versuche es später erneut. Deine Eingaben bleiben erhalten."
                  : english
                    ? "An error occurred while sending your request. Please try again. Your entries have been kept."
                    : "Beim Senden ist ein Fehler aufgetreten. Bitte versuche es erneut. Deine Eingaben bleiben erhalten."}
              </p>
            )}
            <Button
              type="submit"
              className="flex-1"
              disabled={form.formState.isSubmitting}
            >
              {form.formState.isSubmitting && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              {english ? "Request a cinema" : "Kino wünschen"}
            </Button>
          </div>
        </form>
      </Form>
    </div>
  );
}
