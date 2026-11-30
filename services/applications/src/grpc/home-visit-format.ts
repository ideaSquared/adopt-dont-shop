// Validation for a home visit's type, mode and video link (#1928).
//
// Pure functions shared by ScheduleHomeVisit (review-handlers.ts) and
// UpdateHomeVisit (home-visit-handlers.ts). Every failure is an
// INVALID_ARGUMENT HandlerError so the gateway answers 400.

import { HandlerError } from './adapter.js';

export const VISIT_TYPES = ['home_check', 'meet_and_greet'] as const;
export const VISIT_MODES = ['in_person', 'video'] as const;

export type VisitType = (typeof VISIT_TYPES)[number];
export type VisitMode = (typeof VISIT_MODES)[number];

export const DEFAULT_VISIT_TYPE: VisitType = 'home_check';
export const DEFAULT_VISIT_MODE: VisitMode = 'in_person';

// Matches the video_link varchar(2048) column (migration 018).
export const VIDEO_LINK_MAX_LENGTH = 2048;

export function parseVisitType(raw: string): VisitType {
  const match = VISIT_TYPES.find(t => t === raw);
  if (match === undefined) {
    throw new HandlerError('INVALID_ARGUMENT', `invalid visit_type '${raw}'`);
  }
  return match;
}

export function parseVisitMode(raw: string): VisitMode {
  const match = VISIT_MODES.find(m => m === raw);
  if (match === undefined) {
    throw new HandlerError('INVALID_ARGUMENT', `invalid mode '${raw}'`);
  }
  return match;
}

// A pasted link must be an absolute https URL with a host, no embedded
// credentials, no whitespace, and fit the column. No provider allow-list: the
// field is deliberately provider-agnostic.
export function parseVideoLink(raw: string): string {
  if (raw.length > VIDEO_LINK_MAX_LENGTH) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `video_link must be at most ${VIDEO_LINK_MAX_LENGTH} characters`
    );
  }
  if (/\s/.test(raw)) {
    throw new HandlerError('INVALID_ARGUMENT', 'video_link must not contain whitespace');
  }
  const url = parseUrl(raw);
  if (url === null || url.protocol !== 'https:' || url.hostname === '') {
    throw new HandlerError('INVALID_ARGUMENT', 'video_link must be an absolute https URL');
  }
  if (url.username !== '' || url.password !== '') {
    throw new HandlerError('INVALID_ARGUMENT', 'video_link must not contain credentials');
  }
  return raw;
}

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

// An empty string means "not supplied" (form posts send '' for blank fields).
function supplied(value: string | undefined): string | undefined {
  return value === undefined || value === '' ? undefined : value;
}

export type VisitFormat = {
  visitType: VisitType;
  mode: VisitMode;
  videoLink: string | null;
};

type FormatRequest = {
  visitType?: string | undefined;
  mode?: string | undefined;
  videoLink?: string | undefined;
};

// Resolves a schedule request. Returns null when none of the three fields was
// supplied, so a plain schedule/reschedule leaves the visit's format as it is.
// When any is supplied, the omitted ones take their defaults.
export function resolveScheduleFormat(req: FormatRequest): VisitFormat | null {
  const visitType = supplied(req.visitType);
  const mode = supplied(req.mode);
  const videoLink = supplied(req.videoLink);
  if (visitType === undefined && mode === undefined && videoLink === undefined) {
    return null;
  }
  const resolvedMode = mode === undefined ? DEFAULT_VISIT_MODE : parseVisitMode(mode);
  return {
    visitType: visitType === undefined ? DEFAULT_VISIT_TYPE : parseVisitType(visitType),
    mode: resolvedMode,
    videoLink: requireLinkForMode(resolvedMode, videoLink, null),
  };
}

// Resolves the mode + link an UpdateHomeVisit leaves on the row. An omitted
// mode keeps the current one; an omitted link keeps the current link while the
// mode stays video, and is cleared when the visit goes in_person.
export function resolveUpdateFormat(
  req: FormatRequest,
  current: { mode: string; videoLink: string | null }
): { mode: VisitMode; videoLink: string | null } {
  const requestedMode = supplied(req.mode);
  const mode = parseVisitMode(requestedMode ?? current.mode);
  return {
    mode,
    videoLink: requireLinkForMode(mode, supplied(req.videoLink), current.videoLink),
  };
}

function requireLinkForMode(
  mode: VisitMode,
  videoLink: string | undefined,
  currentLink: string | null
): string | null {
  if (mode === 'in_person') {
    if (videoLink !== undefined) {
      throw new HandlerError('INVALID_ARGUMENT', "video_link is only allowed when mode is 'video'");
    }
    return null;
  }
  const link = videoLink === undefined ? currentLink : parseVideoLink(videoLink);
  if (link === null) {
    throw new HandlerError('INVALID_ARGUMENT', "video_link is required when mode is 'video'");
  }
  return link;
}
