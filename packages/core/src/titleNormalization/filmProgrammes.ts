// Programme labels can suggest a search, never a TMDB identity. Each
// translated title still needs independent year, director and runtime checks.
export const filmProgrammes = [
  {
    label: "Cinema! Italia!",
    source: "https://www.cinema-italia.net/filme.php",
    aliases: [
      {
        title: "La vita da grandi - Das Leben als Erwachsene",
        originalTitle: "La vita da grandi",
        director: "Greta Scarano",
        productionYear: 2025,
        runtimeMinutes: 95,
      },
      {
        title: "Il bene comune - Gut für alle",
        originalTitle: "Il bene comune",
        director: "Rocco Papaleo",
        productionYear: 2026,
        runtimeMinutes: 103,
      },
    ],
  },
  { label: "Best of Rausch", retrospective: true },
  { label: "Forman & Friends", retrospective: true },
  { label: "Ukrainian Cinema", suffix: true },
];
