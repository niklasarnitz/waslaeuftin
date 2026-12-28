// Published identities, never provider → TMDB ID mappings. A lookup supplies
// search terms; the returned film still has to corroborate the reference.
export const filmReferences: {
  listing: string;
  original: string;
  year: number;
  director: string;
  sources: string[];
  // A mixed listing is evidence of ambiguity, never an alias for a match.
  mixedListing?: true;
  search?: string;
  releaseYear?: number;
  // Only listed roles documented for this work may be reconciled.
  credits?: Record<string, { role: string; director?: string }>;
  versions?: { theatrical: number; extended: number };
  documentaryMinutes?: number;
  distributor?: { minutes: number; cast: string[] };
}[] = [
  {
    listing: "La clinique de l'amour!",
    original: "La Clinique de l'amour!",
    year: 2012,
    director: "Artus de Penguern",
    credits: { "Gábor Rassov": { role: "Writer" } },
    sources: ["https://en.unifrance.org/movie/33411/the-love-clinic"],
  },
  {
    listing: "Boy",
    original: "Glasskår",
    director: "Søren Green",
    year: 2024,
    sources: [
      "https://www.yorck.de/filme/boy",
      "https://www.levelk.dk/films/boy-bruises-of-yesterday-9478",
    ],
  },
  {
    // Cineman uses the documentary's title with the feature's credits.
    listing: "Natascha Kampusch - 3096 Tage Gefangenschaft",
    original: "3096 Tage",
    director: "Sherry Hormann",
    year: 2013,
    mixedListing: true,
    sources: [
      "https://www.cineman.ch/movie/2013/3096Tage/",
      "https://constantin.film/watch/3096-tage",
      "https://securitel.de/produktion/natascha-kampusch/",
    ],
  },
  {
    listing: "Die fünfte Jahreszeit",
    original: "Fasl-e panjom",
    year: 1997,
    director: "Rafi Pitts",
    distributor: {
      minutes: 80,
      cast: ["Roya Nonahali", "Ali Sarkhani", "Golab Adineh"],
    },
    sources: [
      "https://www.ezef.de/filme/die-funfte-jahreszeit/681",
      "https://trigon-film.org/en/films/fasl-e-panjom-season-five",
    ],
  },
  {
    listing: "Der Wolkenatlas",
    original: "Cloud Atlas",
    year: 2012,
    director: "Tom Tykwer, Lana Wachowski, Lilly Wachowski",
    sources: [
      "https://www.filmportal.de/film/cloud-atlas_c3543fec63e54ec5b7fe64c7f5c82263",
    ],
  },
  {
    listing: "6 Tage, 7 Nächte",
    original: "Six Days Seven Nights",
    year: 1998,
    director: "Ivan Reitman",
    sources: [
      "https://www.procinema.ch/de/statistics/filmdb/1001645.html",
      "https://www.disneyplus.com/de-de/browse/entity-dacd6364-77c1-47de-8d54-c202ad0307fc",
    ],
  },
  {
    listing: "De Foegi isch en Souhund",
    original: "F. est un salaud",
    year: 1998,
    director: "Marcel Gisler",
    sources: [
      "https://live.cinematheque.ch/films/de-fgi-isch-en-souhund",
      "https://www.procinema.ch/de/statistics/filmdb/1001691.html",
    ],
  },
  {
    listing: "Arthur et la guerre des deux mondes",
    original: "Arthur 3: la guerre des deux mondes",
    year: 2010,
    director: "Luc Besson",
    sources: [
      "https://www.cnc.fr/professionnels/visas-et-classification/120254",
      "https://www.dfi.dk/viden-om-film/filmdatabasen/film/arthur-3-de-verdener",
    ],
  },
  {
    listing: "Puppy Love",
    original: "Puppylove",
    year: 2013,
    director: "Delphine Lehericey",
    sources: [
      "https://boxproductions.ch/en/puppylove",
      "https://pro.festivalscope.com/film/puppy-love",
    ],
  },
  {
    listing: "Alles bestens",
    original: "Tout va bien, on s'en va",
    year: 2000,
    director: "Claude Mouriéras",
    sources: [
      "https://www.filmdienst.de/film/details/513738/alles-bestens-wir-verschwinden",
    ],
  },
  {
    listing: "Harry Potter 3: Der Gefangene von Azkaban",
    original: "Harry Potter and the Prisoner of Azkaban",
    year: 2004,
    director: "Alfonso Cuarón",
    sources: [
      "https://www.cinema.de/film/harry-potter-und-der-gefangene-von-askaban,1341410.html",
    ],
  },
  {
    listing: "Kleine Geschichten",
    original: "Historias mínimas",
    year: 2002,
    director: "Carlos Sorin",
    sources: [
      "https://trigon-film.s3.amazonaws.com/production/media/films/historias-minimas/mediendossierde.pdf",
    ],
  },
  {
    listing: "Pauline und Paulette",
    original: "Pauline & Paulette",
    year: 2001,
    director: "Lieven Debrauwer",
    sources: [
      "https://fest.afi.com/2001/international-competition-2001/pauline-and-paulette",
      "https://cineuropa.org/en/film/1892",
    ],
  },
  {
    listing: "Win Win - Chinesisch im Jura",
    original: "Win Win",
    year: 2012,
    releaseYear: 2013,
    director: "Claudio Tonetti",
    sources: [
      "https://frenetic.ch/media/films/889/pro/win-win-presskit-de.pdf",
      "https://www.outside-thebox.ch/de/win-win",
    ],
  },
  {
    listing: "Amore Carne",
    original: "Amore carne",
    year: 2011,
    releaseYear: 2013,
    director: "Pippo Delbono",
    sources: [
      "https://www.visionsdureel.ch/en/film/2012/amore-carne/",
      "https://www.cinematografo.it/film/amore-carne-d80u8o32",
    ],
  },
  {
    listing: "Nichnasti pa'am lagan",
    original: "פעם נכנסתי לגן",
    search: "Once I Entered in a Garden",
    year: 2012,
    releaseYear: 2013,
    director: "Avi Mograbi",
    documentaryMinutes: 97,
    sources: [
      "https://www.cinemas-du-grutli.ch/films/5813-dans-un-jardin-je-suis-entre",
      "https://cineuropa.org/en/film/228683",
    ],
  },
  {
    listing: "A Chinese Ghost Story",
    original: "倩女幽魂",
    year: 1987,
    director: "Tony Ching Siu-tung",
    credits: {
      "Siu-Tung Ching": { role: "Director", director: "Tony Ching Siu-tung" },
    },
    sources: [
      "https://www.filmarchive.gov.hk/en/web/hkfa/pe-event-2016-9-1-24.html",
    ],
  },
  {
    listing: "The Big Hit",
    original: "The Big Hit",
    year: 1998,
    director: "Kirk Wong Chi-Keung",
    credits: {
      "Kirk Wong": { role: "Director", director: "Kirk Wong Chi-Keung" },
    },
    sources: [
      "https://www.filmarchive.gov.hk/en/web/hkfa/2024/pe-event-2024-ckc-fs-film03.html",
      "https://www.scmp.com/lifestyle/entertainment/article/3350298/why-these-1980s-hong-kong-crime-movies-produced-tsui-hark-are-hidden-gems",
    ],
  },
  {
    listing: "Leviathan",
    original: "Левиафан",
    year: 2014,
    director: "Andrei Zvyagintsev",
    credits: {
      "Andrey Zvyagintsev": {
        role: "Director",
        director: "Andrei Zvyagintsev",
      },
    },
    sources: ["https://sonyclassics.com/leviathan/"],
  },
  {
    listing: "Jäger des Augenblicks",
    original: "Jäger des Augenblicks",
    year: 2012,
    director: "Philipp Manderla, Christian Lonk, Malte Roeper",
    documentaryMinutes: 102,
    credits: { "Malte Röper": { role: "Director", director: "Malte Roeper" } },
    sources: ["https://www.kino-zeit.de/jaeger-des-augenblicks-2012"],
  },
  {
    listing: "Les autres filles",
    original: "Les autres filles",
    year: 2000,
    director: "Caroline Vignal",
    credits: { "Jean-Stéphane Brosse": { role: "Composer" } },
    sources: ["https://www.unifrance.org/film/16024/les-autres-filles"],
  },
  {
    listing: "Das Weisse Rauschen",
    original: "Das weisse Rauschen",
    year: 2001,
    director: "Hans Weingartner",
    credits: { "Tobias Amann": { role: "Co-director" } },
    sources: [
      "https://en.khm.de/studentische_arbeiten/id.10331.the-white-sound",
    ],
  },
  {
    listing: "Vous n'avez encore rien vu",
    original: "Vous n'avez encore rien vu",
    year: 2012,
    director: "Alain Resnais",
    credits: { "Bruno Podalydès": { role: "Embedded production" } },
    sources: [
      "https://cdn.festival-cannes.com/media/uploads/2023/03/75760.pdf",
    ],
  },
  {
    listing: "Le grand méchant loup",
    original: "Le Grand Méchant Loup",
    year: 2013,
    director: "Bruno Lavaine, Nicolas Charlet",
    credits: {
      "Nicolas & Bruno": {
        role: "Collective",
        director: "Nicolas Charlet, Bruno Lavaine",
      },
    },
    sources: [
      "https://medias.unifrance.org/medias/72/150/104008/presse/le-grand-mechant-loup-dossier-de-presse-francais.pdf",
      "https://www.unifrance.org/film/34075/le-grand-mechant-loup",
    ],
  },
  {
    listing: "Rammstein - Live in Mexico City",
    original: "Rammstein: Live in Mexico City",
    year: 2026,
    director: "Paul Dugdale",
    versions: { theatrical: 114, extended: 142 },
    sources: [
      "https://www.filmwelt-gruenstadt.de/detail/130987/Rammstein%3A_Live_in_Mexico_City",
      "https://shop.rammstein.de/de/catalog/rammstein-live-in-mexico-city-blu-ray-digipak.html",
    ],
  },
];
