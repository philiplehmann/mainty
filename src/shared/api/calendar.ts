/** `GET /calendar-link` and `POST /calendar-link/rotate` */
export interface CalendarLinkResponse {
  /** The member's private calendar subscription URL. */
  url: string;
}
