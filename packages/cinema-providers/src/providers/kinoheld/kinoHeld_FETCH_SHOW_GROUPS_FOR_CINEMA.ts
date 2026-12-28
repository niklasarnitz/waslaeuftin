import type { TypedDocumentNode } from "@apollo/client";
import { gql } from "@apollo/client";

import type { FetchShowGroupsResponse } from "@waslaeuftin/cinema-providers/internal/providers/kinoheld/FetchShowGroupsResponse";

interface FetchShowGroupsVariables {
  cinemaId: string;
  first: number;
  page: number;
}

export const FETCH_SHOW_GROUPS_FOR_CINEMA = gql`
  query FetchShowGroupsForCinema($cinemaId: ID, $first: Int, $page: Int) {
    showGroups(cinemaId: $cinemaId, first: $first, page: $page) {
      paginatorInfo {
        hasMorePages
      }
      data {
        cinema {
          urlSlug
          city {
            urlSlug
          }
        }
        movie {
          id
          title
          titleOriginal
          productionYear
          duration
          directors {
            name
          }
          actors {
            name
          }
          description
          shortDescription
          thumbnailImage {
            url
            isFallback
          }
          genres {
            name
          }
          contentRating {
            name
            minimumAge
          }
          trailers {
            format
            remoteVideoId
          }
        }
        shows {
          data {
            id
            beginning
            isBookable
            isReservable
            audioLanguage {
              name
            }
            subtitleLanguage {
              name
            }
            auditorium {
              name
            }
            urlSlug
            flags {
              name
            }
            deeplink
          }
        }
      }
    }
  }
` as TypedDocumentNode<FetchShowGroupsResponse, FetchShowGroupsVariables>;
