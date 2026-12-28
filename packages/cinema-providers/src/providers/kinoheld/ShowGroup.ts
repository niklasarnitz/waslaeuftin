export interface ShowGroup {
  uuid: string;
  urlSlug: string;
  movie: {
    id?: string | null;
    title: string;
    titleOriginal?: string | null;
    productionYear?: string | null;
    duration?: number | null;
    directors?: ({ name?: string | null } | null)[] | null;
    actors?: ({ name?: string | null } | null)[] | null;
    description?: string | null;
    shortDescription?: string | null;
    thumbnailImage?: { url?: string | null; isFallback?: boolean } | null;
    genres?: { name?: string | null }[] | null;
    contentRating?: { name?: string | null; minimumAge?: number | null } | null;
    trailers?:
      | ({ format?: string | null; remoteVideoId?: string | null } | null)[]
      | null;
  };
  cinema: {
    urlSlug: string;
    city: {
      urlSlug: string;
    };
  };
  shows: {
    data: ({
      id: string;
      name: string;
      urlSlug: string;
      beginning: string;
      isBookable?: boolean;
      isReservable?: boolean;
      auditorium: {
        name: string | null;
      } | null;
      audioLanguage: {
        name: string | null;
      } | null;
      subtitleLanguage: {
        name: string | null;
      } | null;
      movie: {
        title: string;
      };
      deeplink: string | null;
      flags:
        | ({
            category: string;
            isCinemaSpecific: boolean;
            description: string;
            code: string;
            name: string;
          } | null)[]
        | null;
    } | null)[];
  };
}
