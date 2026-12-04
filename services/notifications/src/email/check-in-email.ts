// Email template for a post-adoption check-in (#1907).
//
// The channel adapter mails follow_up notifications with this template
// instead of the generic title + message body: a short "how is it going?"
// note with one clear link to the check-in page. Everything interpolated is
// escaped by the shared layout; the link is the notification's actionUrl.

import { renderEmailLayout } from './layout.js';

const APP_NAME = "Adopt Don't Shop";

export type CheckInEmailInput = {
  // Client app origin, for the footer's privacy policy and terms links.
  siteUrl: string;
  // The notification's title and message, already written for the adopter.
  title: string;
  message: string;
  // The check-in page. Without one the email still goes out, without a button.
  actionUrl?: string;
  recipientName?: string;
};

export type RenderedCheckInEmail = { subject: string; html: string; text: string };

export const renderCheckInEmail = (input: CheckInEmailInput): RenderedCheckInEmail => {
  const greeting = input.recipientName ? `Hello ${input.recipientName},` : 'Hello,';
  const closing =
    'If you are finding things hard, answering lets the rescue know so they can help.';
  const text = [
    greeting,
    '',
    input.message,
    ...(input.actionUrl ? ['', `Answer the check-in: ${input.actionUrl}`] : []),
    '',
    closing,
    '',
    `The ${APP_NAME} team`,
  ].join('\n');
  const html = renderEmailLayout({
    siteUrl: input.siteUrl,
    heading: input.title,
    paragraphs: [greeting, input.message],
    action: input.actionUrl ? { label: 'Answer the check-in', url: input.actionUrl } : undefined,
    footnotes: [closing],
  });
  return { subject: input.title, html, text };
};
