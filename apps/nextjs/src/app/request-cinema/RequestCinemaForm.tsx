"use client";

import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { useForm } from "react-hook-form";

import type { RequestCinemaFormData } from "@waslaeuftin/validators";
import { InputFormField } from "@waslaeuftin/components/input-form-field";
import { Button } from "@waslaeuftin/components/ui/button";
import { Form } from "@waslaeuftin/components/ui/form";
import { api } from "@waslaeuftin/trpc/react";
import { RequestCinemaSchema } from "@waslaeuftin/validators";

export default function RequestCinemaForm() {
  const form = useForm<RequestCinemaFormData>({
    resolver: zodResolver(RequestCinemaSchema),
    defaultValues: { cinemaName: "", city: "", cinemaHomepageUrl: "" },
  });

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
        form.setError("root", {
          message:
            "Der Kinowunsch konnte nicht gesendet werden. Bitte versuche es später erneut. Deine Eingaben bleiben erhalten.",
        });
      }
    } catch {
      form.setError("root", {
        message:
          "Beim Senden ist ein Fehler aufgetreten. Bitte versuche es erneut. Deine Eingaben bleiben erhalten.",
      });
    }
  };

  return (
    <div className="flex flex-col items-center justify-center space-y-4 p-4">
      <Form {...form}>
        <form onSubmit={form.handleSubmit(onValidData)} noValidate>
          <div className="flex flex-col space-y-4 py-4">
            <h1 className="text-3xl font-bold">Kino wünschen</h1>
            <p className="text-muted-foreground">
              Hier kannst du dir Kinos, die noch nicht bei waslaeuft.in
              verfügbar sind, wünschen.
            </p>
            <p className="text-muted-foreground text-sm">
              Dein Wunsch wird mit Kinoname, Stadt und Homepage öffentlich auf
              GitHub veröffentlicht. Bitte gib keine persönlichen Daten ein.
            </p>

            <InputFormField
              name="cinemaName"
              label="Kino Name"
              placeholder="Filmpalast Musterstadt"
              control={form.control}
              required
            />
            <InputFormField
              name="city"
              label="Stadt"
              placeholder="Musterstadt"
              control={form.control}
              required
            />
            <InputFormField
              name="cinemaHomepageUrl"
              label="Kino Homepage URL"
              placeholder="https://www.filmpalast-musterstadt.de"
              control={form.control}
              type="url"
              required
            />
            {form.formState.errors.root && (
              <p
                role="alert"
                className="text-sm text-red-600 dark:text-red-400"
              >
                {form.formState.errors.root.message}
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
              Kino wünschen
            </Button>
          </div>
        </form>
      </Form>
    </div>
  );
}
