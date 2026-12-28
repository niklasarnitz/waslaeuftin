import type { WalesVenue } from "./england-directory";

// Location review: 2026-12-28. This is not approval to ingest programmes.
// OSM coordinates: © OpenStreetMap contributors (ODbL),
// https://www.openstreetmap.org/copyright
// Node coordinates are cinema POIs; way coordinates are bounding-box centres
// of the cinema feature, NOT postcode centroids. coordinateSource identifies
// the feature whose geometry produced the point. Addresses/postcodes were
// checked directly on url, or addressSource when supplied. Exceptions and
// source disagreements are documented inline. ODEON address rechecks use
// CinemaTimes listings except for Llanelli, where we use the OSM feature.
// Postcodes.io is used only for nation checks, never venue coordinates.
// Recheck nation with https://api.postcodes.io/postcodes/<postcode-no-spaces>.

const city = (name: string) => ({
  name,
  slug: name.toLowerCase().replaceAll(" ", "_"),
  country: "UNITED_KINGDOM" as const,
  latitude: null,
  longitude: null,
});

export const walesVenues: readonly WalesVenue[] = [
  {
    provider: "MyVue",
    nativeId: "10075",
    name: "Vue Carmarthen",
    slug: "vue_carmarthen",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "Unit B, St Catherine's Walk, Carmarthen, Wales",
    postcode: "SA31 1GA",
    latitude: 51.8594348,
    longitude: -4.3093461,
    city: city("Carmarthen"),
    url: "https://www.myvue.com/cinema/carmarthen/whats-on",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/way/1410140828/full.json",
  },
  {
    provider: "MyVue",
    nativeId: "10067",
    name: "Vue Cwmbran",
    slug: "vue_cwmbran",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "Glyndwr Road, Cwmbran, Gwent, Wales",
    postcode: "NP44 1QS",
    latitude: 51.6546153,
    longitude: -3.0192251,
    city: city("Cwmbran"),
    url: "https://www.myvue.com/cinema/cwmbran/whats-on",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/node/529675184.json",
  },
  {
    provider: "MyVue",
    nativeId: "10066",
    name: "Vue Merthyr Tydfil",
    slug: "vue_merthyr_tydfil",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "Merthyr Tydfil Leisure Village, Merthyr Tydfil, Wales",
    postcode: "CF48 1UT",
    latitude: 51.7381115,
    longitude: -3.377241,
    city: city("Merthyr Tydfil"),
    url: "https://www.myvue.com/cinema/merthyr-tydfil/whats-on",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/node/2338054921.json",
  },
  {
    provider: "MyVue",
    nativeId: "10058",
    name: "Vue Swansea",
    slug: "vue_swansea",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "York Street, Swansea, Wales",
    postcode: "SA1 3LZ",
    latitude: 51.6186684,
    longitude: -3.9399466,
    city: city("Swansea"),
    url: "https://www.myvue.com/cinema/swansea/whats-on",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/way/510774380/full.json",
  },
  {
    provider: "Everyman",
    nativeId: "X11NU",
    name: "Everyman Cardiff",
    slug: "everyman_cardiff",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "Mermaid Quay, Cardiff, Wales",
    postcode: "CF10 5BZ",
    latitude: 51.4633796,
    longitude: -3.1646235,
    city: city("Cardiff"),
    url: "https://www.everymancinema.com/venues-list/x11nu-everyman-cardiff/",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/node/7400297104.json",
  },
  {
    provider: "Showcase",
    nativeId: "X06JS",
    name: "Showcase Cardiff Nantgarw",
    slug: "showcase_cardiff_nantgarw",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "Heol-Yr-Odyn, Park Nantgarw, Pontypridd, Wales",
    postcode: "CF15 7QX",
    latitude: 51.5655311,
    longitude: -3.2745505,
    city: city("Nantgarw"),
    url: "https://www.showcasecinemas.co.uk/cinemas/x06js-showcase-cardiff-nantgarw/",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/way/24515947/full.json",
  },
  {
    provider: "CineworldUK",
    nativeId: "X078M",
    name: "Cineworld Cardiff",
    slug: "cineworld_cardiff",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "Mary Ann Street, Cardiff, Wales",
    postcode: "CF10 2EN",
    latitude: 51.4789084,
    longitude: -3.173075,
    city: city("Cardiff"),
    url: "https://www.cineworld.co.uk/cinemas/x078m-cineworld-cinema-cardiff/",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/node/245780307.json",
  },
  {
    provider: "CineworldUK",
    nativeId: "X078T",
    name: "Cineworld Newport Spytty Park",
    slug: "cineworld_newport_spytty_park",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "Newport Retail Park, Newport, Wales",
    postcode: "NP19 4QQ",
    latitude: 51.5739244,
    longitude: -2.9430443,
    city: city("Newport"),
    url: "https://www.cineworld.co.uk/cinemas/x078t-cineworld-cinema-newport-wales-spytty-park/",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/node/9876886812.json",
  },
  {
    provider: "CineworldUK",
    nativeId: "X06XE",
    name: "Cineworld Llandudno Junction",
    slug: "cineworld_llandudno_junction",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "Junction Way Leisure Park, Llandudno Junction, Wales",
    postcode: "LL31 9XX",
    latitude: 53.2822694,
    longitude: -3.8084369,
    city: city("Llandudno Junction"),
    url: "https://www.cineworld.co.uk/cinemas/x06xe-cineworld-cinema-llandudno/",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/way/124872418/full.json",
  },
  {
    provider: "CineworldUK",
    nativeId: "X0VHP",
    name: "Cineworld Broughton",
    slug: "cineworld_broughton",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    // The operator incorrectly groups Broughton under England. CH4 0DE
    // resolves to Wales; do not infer nation from its Chester postal town.
    address: "Broughton Shopping Park, Broughton, Wales",
    postcode: "CH4 0DE",
    latitude: 53.1671623,
    longitude: -2.974786,
    city: city("Broughton"),
    url: "https://www.cineworld.co.uk/cinemas/x0vhp-cineworld-cinema-broughton/",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/way/574698798/full.json",
  },
  {
    provider: "OdeonUK",
    // First-party booking links use showtimeId=546-<performance>.
    nativeId: "546",
    name: "ODEON Luxe Bridgend",
    slug: "odeon_luxe_bridgend",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "Pen Y Cae Lane, Bridgend, Wales",
    // Operator postcode takes precedence over OSM's CF32 9SU.
    postcode: "CF32 9ST",
    latitude: 51.532371,
    longitude: -3.5745778,
    city: city("Bridgend"),
    url: "https://www.odeon.co.uk/cinemas/bridgend/",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/node/260610082.json",
  },
  {
    provider: "OdeonUK",
    // First-party booking links use showtimeId=954-<performance>.
    nativeId: "954",
    name: "ODEON Cardiff",
    slug: "odeon_cardiff",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "Red Dragon Centre, Hemingway Road, Cardiff, Wales",
    postcode: "CF10 4JY",
    latitude: 51.4666573,
    longitude: -3.1642245,
    city: city("Cardiff"),
    url: "https://www.odeon.co.uk/cinemas/cardiff/",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/node/167262094.json",
  },
  {
    provider: "OdeonUK",
    nativeId: "760",
    name: "ODEON Llanelli",
    slug: "odeon_llanelli",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "Eastgate, Island Place, Llanelli, Wales",
    // Current OSM cinema feature postcode; operator still publishes SA15 1SG,
    // which Postcodes.io cannot resolve.
    postcode: "SA15 3YF",
    latitude: 51.6827136,
    longitude: -4.1577312,
    city: city("Llanelli"),
    url: "https://www.odeon.co.uk/cinemas/llanelli/",
    addressSource:
      "https://www.openstreetmap.org/api/0.6/way/1202757348/full.json",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/way/1202757348/full.json",
  },
  {
    provider: "OdeonUK",
    // First-party booking links use showtimeId=920-<performance>.
    nativeId: "920",
    name: "ODEON Swansea",
    slug: "odeon_swansea",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "Parc Tawe, Swansea, Wales",
    postcode: "SA1 2BA",
    latitude: 51.6216581,
    longitude: -3.9395133,
    city: city("Swansea"),
    url: "https://www.odeon.co.uk/cinemas/swansea/",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/way/1112741480/full.json",
  },
  {
    provider: "OdeonUK",
    // First-party booking links use showtimeId=598-<performance>.
    nativeId: "598",
    name: "ODEON Wrexham Eagles Meadow",
    slug: "odeon_wrexham_eagles_meadow",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "Eagles Meadow, Wrexham, Wales",
    postcode: "LL13 8DG",
    latitude: 53.0442942,
    longitude: -2.9874298,
    city: city("Wrexham"),
    url: "https://www.odeon.co.uk/cinemas/wrexham-eagles-meadow/",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/node/444376971.json",
  },
  {
    provider: "Merlin",
    nativeId: "prestatyn",
    name: "Scala Cinema Prestatyn",
    slug: "scala_cinema_prestatyn",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "47 High Street, Prestatyn, Wales",
    postcode: "LL19 9AH",
    latitude: 53.3354501,
    longitude: -3.4046326,
    city: city("Prestatyn"),
    url: "https://prestatyn.merlincinemas.co.uk/",
    addressSource: "https://prestatyn.merlincinemas.co.uk/cinema-information",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/way/275385031/full.json",
  },
  {
    provider: "Merlin",
    nativeId: "rhyl",
    name: "Strand Cinema Rhyl",
    slug: "strand_cinema_rhyl",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "The Village, West Parade, Rhyl, Wales",
    postcode: "LL18 1HB",
    latitude: 53.32166515,
    longitude: -3.495282,
    city: city("Rhyl"),
    url: "https://rhyl.merlincinemas.co.uk/",
    addressSource: "https://rhyl.merlincinemas.co.uk/cinema-information",
    // Current OSM building has no cinema name/amenity. Its history identifies
    // Apollo (v1) and Vue Cinema (v2-v11):
    // https://www.openstreetmap.org/api/0.6/way/153271507/history.json
    // Merlin confirms Strand is the former Vue, not a new site:
    // https://rhyl.merlincinemas.co.uk/articles/rhyl-cinema-pre-christmas
    // This point is the building bounds midpoint, NOT Sky Tower car park.
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/way/153271507/full.json",
  },
  {
    provider: "Picturedrome",
    nativeId: "blackwood",
    name: "Maxime Cinema Blackwood",
    slug: "maxime_cinema_blackwood",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "196 High Street, Blackwood, Wales",
    // Operator footer takes precedence over OSM's NP12 1AA.
    postcode: "NP12 1AH",
    latitude: 51.6653558,
    longitude: -3.1948488,
    city: city("Blackwood"),
    url: "https://blackwood.picturedromecinemas.co.uk/",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/node/11460179698.json",
  },
  {
    provider: "Reel",
    nativeId: "port-talbot",
    name: "REEL Port Talbot",
    slug: "reel_port_talbot",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "Hollywood Park, Port Talbot, Wales",
    postcode: "SA12 6QW",
    latitude: 51.592655,
    longitude: -3.8123779,
    city: city("Port Talbot"),
    url: "https://reelcinemas.co.uk/cinemas/port-talbot",
    // OSM retains the former Apollo name at this cinema building. The
    // operator's venue page confirms REEL at Hollywood Park, SA12 6QW.
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/way/602194741/full.json",
  },
  {
    provider: "WelshIndependent",
    nativeId: "builth-wells",
    name: "Wyeside Arts Centre",
    slug: "wyeside_arts_centre",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "Castle Street, Builth Wells, Wales",
    postcode: "LD2 3BN",
    latitude: 52.1501331,
    longitude: -3.4002782,
    city: city("Builth Wells"),
    url: "https://www.wyeside.co.uk/",
    addressSource: "https://www.wyeside.co.uk/?locale=en",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/node/297503876.json",
  },
  {
    provider: "WelshIndependent",
    nativeId: "monmouth",
    name: "Savoy Theatre Monmouth",
    slug: "savoy_theatre_monmouth",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "Church Street, Monmouth, Wales",
    postcode: "NP25 3BU",
    latitude: 51.8128862,
    longitude: -2.7145239,
    city: city("Monmouth"),
    url: "https://monmouth-savoy.co.uk/",
    addressSource: "https://monmouth-savoy.co.uk/contact/",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/node/1759030011.json",
  },
  {
    provider: "WelshIndependent",
    nativeId: "cardigan",
    name: "Mwldan",
    slug: "mwldan_cardigan",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "Bath House Road, Cardigan, Wales",
    postcode: "SA43 1JY",
    latitude: 52.0858636,
    longitude: -4.6605045,
    city: city("Cardigan"),
    url: "https://mwldan.co.uk/events/all",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/way/525950587/full.json",
  },
  {
    provider: "WelshIndependent",
    nativeId: "haverfordwest",
    name: "Palace Cinema Haverfordwest",
    slug: "palace_cinema_haverfordwest",
    country: "UNITED_KINGDOM",
    nation: "Wales",
    address: "Upper Market Street, Haverfordwest, Wales",
    // Homepage JSON-LD and venue data take precedence over OSM's SA61 1QA.
    postcode: "SA61 1NH",
    latitude: 51.7999181,
    longitude: -4.9708298,
    city: city("Haverfordwest"),
    url: "https://www.haverfordwestcinema.co.uk/",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/way/304805192/full.json",
  },
];
