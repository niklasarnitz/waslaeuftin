import { filterGroups } from "@waslaeuftin/helpers/savedSearch";

export function ScreeningFilters({
  selected,
  toggle,
}: {
  selected: string[];
  toggle: (tag: string) => void;
}) {
  return (
    <>
      {filterGroups.map(({ name, tags }) => (
        <fieldset key={name} className="min-w-0">
          <legend className="text-muted-foreground mb-2 text-xs font-medium">
            {name}
          </legend>
          <div className="flex flex-wrap gap-1.5">
            {tags.map((tag) => {
              const active = selected.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggle(tag)}
                  className={`focus-visible:ring-ring min-h-8 rounded-full border px-3 text-xs font-semibold focus-visible:ring-2 focus-visible:outline-none ${active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-muted"}`}
                >
                  {tag === "70mm/35mm" ? "70mm / 35mm" : tag}
                </button>
              );
            })}
          </div>
        </fieldset>
      ))}
      <p className="text-muted-foreground text-xs leading-relaxed">
        SDH: Untertitel für Hörgeschädigte. GRETA: Hinweis zur App. Nur
        Vorstellungen mit allen gewählten Angaben werden angezeigt. Fehlende
        Angaben bedeuten nicht, dass ein Angebot fehlt.
      </p>
    </>
  );
}
