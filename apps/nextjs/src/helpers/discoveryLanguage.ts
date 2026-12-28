// Display labels only. Category keys, genre preferences and provider data stay
// unchanged so switching language never changes a saved selection.
const labels: Record<string, string> = {
  Alle: "All",
  "Für dich": "For you",
  Kinostarts: "New releases",
  "Neu vor Ort": "New locally",
  Angeheftet: "Pinned",
  Lieblingskino: "Favourite cinema",
  Merkliste: "Watchlist",
  Deutsch: "German",
  Englisch: "English",
  Abenteuer: "Adventure",
  Animation: "Animation",
  Dokumentarfilm: "Documentary",
  Familie: "Family",
  Fantasy: "Fantasy",
  Geschichte: "History",
  Komödie: "Comedy",
  Kriegsfilm: "War",
  Krimi: "Crime",
  Liebesfilm: "Romance",
  Musik: "Music",
  Mystery: "Mystery",
  "Science Fiction": "Science Fiction",
  "TV-Film": "TV Movie",
};

export const discoveryLabel = (value: string, english = false) =>
  english ? (labels[value] ?? value) : value;

export const discoveryGenres = (value: string | null, english = false) =>
  value
    ?.split(",")
    .map((genre) => discoveryLabel(genre.trim(), english))
    .join(", ") ?? null;
