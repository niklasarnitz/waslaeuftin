// Captured 2026-12-27 from https://waslaeuft.in/api/homepage for 2026-12-28,
// radiusKm=50. Only rawMovieName and showing ID were taken from the schedule.
// Labels were assigned before evaluation using German TMDB search and
// https://www.themoviedb.org/movie/{id}?language=de-DE, not stored matches.
// Null means several films share the title and the listing cannot select one.
const listings: [
  showingId: number,
  title: string,
  expectedTmdbId: number | null,
][] = [
  // Berlin (lat=52.52&lng=13.405)
  [83662319, "Latte Igel und der magische Wasserstein", 586954],
  [83559677, "Blue Velvet", null],
  // Caine stars in the 1969 film, not the 2003 remake.
  [83559647, "Michael Caine: The Italian Job", 10536],
  [83559673, "Miracolo a Milano [Das Wunder von Mailand]", 43379],
  [83652789, "Die Teufel - Director's Cut", 31767],
  [81894006, "La Haine", 406],
  [83716619, "NO GOOD MEN (OmU)", null],
  [82925345, "LA BOLA NEGRA OmU", 1422041],
  [83630882, "Sinn und Sinnlichkeit", null],
  [83894546, "Lebewohl, meine Konkubine", 10997],
  [83927746, "The Miracle Club", 830721],
  [72808738, "In Liebe, eure Hilde", 1070319],
  [82390800, "20 JAHRE LIEBE BRAUCHT KEINE FERIEN (BEST OF CINEMA)", 1581],
  [82608529, "I AM MARTIN PARR", 1371557],
  [81482881, "Bob Trevino Likes It", 1169789],
  // Munich (lat=48.137&lng=11.575)
  [83729451, "Hamnet", 858024],
  [83729453, "Marty Supreme", 1317288],
  [83740091, "Ach, diese Lücke, diese entsetzliche Lücke", 1356484],
  [83740416, "No Other Choice", null],
  [83680223, "Violent Night - Eine tödliche Bescherung", 1078446],
];

// Years from film detail pages, not local release dates or screening years.
const films: [
  id: number,
  year: number,
  title: string,
  originalTitle?: string,
][] = [
  [586954, 2019, "Latte Igel und der magische Wasserstein"],
  [793, 1986, "Blue Velvet"],
  [691340, 1970, "Blue Velvet"],
  [9654, 2003, "The Italian Job"],
  [10536, 1969, "Charlie staubt Millionen ab", "The Italian Job"],
  [43379, 1951, "Das Wunder von Mailand", "Miracolo a Milano"],
  [31767, 1971, "Die Teufel", "The Devils"],
  [406, 1995, "Hass", "La Haine"],
  [1241574, 2026, "No Good Men", "Kabul Jan"],
  [454578, 1995, "No Good Men", "終わらないセックス"],
  [1422041, 2026, "La bola negra"],
  [1503762, 2026, "Sinn und Sinnlichkeit", "Sense and Sensibility"],
  [4584, 1995, "Sinn und Sinnlichkeit", "Sense and Sensibility"],
  [10997, 1993, "Lebewohl, meine Konkubine", "霸王别姬"],
  [830721, 2023, "The Miracle Club"],
  [1070319, 2024, "In Liebe, eure Hilde"],
  [1581, 2006, "Liebe braucht keine Ferien", "The Holiday"],
  [1371557, 2024, "I Am Martin Parr"],
  [1169789, 2025, "Bob Trevino Likes It"],
  [858024, 2025, "Hamnet"],
  [1317288, 2025, "Marty Supreme"],
  [1356484, 2026, "Ach, diese Lücke, diese entsetzliche Lücke"],
  [639988, 2025, "No Other Choice", "어쩔수가없다"],
  [1764385, 2026, "No Other Choice"],
  [314002, 2012, "No Other Choice", "La badil"],
  [899112, 2022, "Violent Night"],
  [
    1078446,
    2026,
    "Violent Night - Eine Tödliche Bescherung",
    "Violent Night 2",
  ],
];

// Leading cast from the two TMDB film pages, served only on details requests.
export const decemberCast = new Map([
  [9654, ["Mark Wahlberg", "Charlize Theron", "Edward Norton"]],
  [10536, ["Michael Caine", "Noël Coward", "Benny Hill"]],
]);

export const decemberLabels = {
  cases: listings.map(([showingId, title, expectedTmdbId]) => ({
    showingId,
    title,
    expectedTmdbId,
  })),
  candidates: films.map(([id, year, title, original_title = title]) => ({
    id,
    title,
    original_title,
    release_date: `${year}-01-01`,
  })),
};
