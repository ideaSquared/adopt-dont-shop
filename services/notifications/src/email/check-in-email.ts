// Email template for a post-adoption check-in (#1907).
//
// The channel adapter mails follow_up notifications with this template
// instead of the generic title + message body: a short "how is it going?"
// note with one clear link to the check-in page. Everything interpolated is
// escaped; the link is the notification's actionUrl.

import { escapeHtml } from './escape-html.js';

const APP_NAME = "Adopt Don't Shop";

export type CheckInEmailInput = {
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
  const html = [
    `<p>${escapeHtml(greeting)}</p>`,
    `<p>${escapeHtml(input.message)}</p>`,
    input.actionUrl
      ? `<p><a href="${escapeHtml(input.actionUrl)}">Answer the check-in</a></p>`
      : '',
    `<p>${escapeHtml(closing)}</p>`,
    `<p>The ${escapeHtml(APP_NAME)} team</p>`,
  ].join('');
  return { subject: input.title, html, text };
};
