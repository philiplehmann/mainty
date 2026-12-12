/** What a successful DELETE answers. */
export interface DeletedResponse {
  deleted: true;
}

/** The body of the errors the API answers with on purpose. */
export interface ErrorResponse {
  error: string;
}
