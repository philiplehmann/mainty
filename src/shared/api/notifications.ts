/** `POST /notifications/seen`: everything up to this moment counts as read. */
export interface NotificationsSeenResponse {
  seenAt: string;
}
