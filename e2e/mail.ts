import { expect } from "@playwright/test";

/** Mailpit, which catches the app's email in the e2e stack (compose.test.yaml). */
const mailpit = "http://localhost:28025";

type Summary = { ID: string; Subject: string; Created: string };

/**
 * The first link in the newest email to `to` whose subject contains
 * `subject`, waiting for it to arrive.
 */
export async function linkFromEmail(
  to: string,
  subject: string,
): Promise<string> {
  let id: string | undefined;
  await expect
    .poll(
      async () => {
        const response = await fetch(
          `${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`,
        );
        const { messages } = (await response.json()) as {
          messages: Summary[];
        };
        id = messages.find((message) => message.Subject.includes(subject))?.ID;
        return id;
      },
      { message: `an email to ${to} about "${subject}"` },
    )
    .toBeTruthy();
  const message = (await fetch(`${mailpit}/api/v1/message/${id}`).then(
    (response) => response.json(),
  )) as { Text: string };
  const link = message.Text.match(/https?:\/\/\S+/)?.[0];
  if (!link) throw new Error(`No link in the email to ${to}.`);
  return link;
}

/** How many emails `to` has received. */
export async function emailCount(to: string): Promise<number> {
  const response = await fetch(
    `${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`,
  );
  return ((await response.json()) as { messages_count: number }).messages_count;
}
