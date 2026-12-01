import { describe, expect, it } from 'vitest';

import {
  parseVideoLink,
  resolveScheduleFormat,
  resolveUpdateFormat,
  VIDEO_LINK_MAX_LENGTH,
} from './home-visit-format.js';

const invalidArgument = expect.objectContaining({ code: 'INVALID_ARGUMENT' });

describe('parseVideoLink', () => {
  it('accepts an absolute https URL', () => {
    expect(parseVideoLink('https://meet.example.org/room/abc?pwd=1')).toBe(
      'https://meet.example.org/room/abc?pwd=1'
    );
  });

  it.each([
    ['http', 'http://meet.example.org/a'],
    ['javascript', 'javascript:alert(1)'],
    ['relative', '/rooms/a'],
    ['scheme-less', 'meet.example.org/a'],
    ['credentialed', 'https://user:secret@meet.example.org/a'],
    ['username only', 'https://user@meet.example.org/a'],
    ['whitespace', 'https://meet.example.org/a b'],
    ['padded', ' https://meet.example.org/a'],
    ['host-less', 'https://'],
  ])('rejects a %s link', (_label, link) => {
    expect(() => parseVideoLink(link)).toThrowError(invalidArgument);
  });

  it('rejects a link over the length cap', () => {
    const long = `https://meet.example.org/${'a'.repeat(VIDEO_LINK_MAX_LENGTH)}`;
    expect(() => parseVideoLink(long)).toThrowError(invalidArgument);
  });
});

describe('resolveScheduleFormat', () => {
  it('returns null when nothing was supplied, so the visit keeps its format', () => {
    expect(resolveScheduleFormat({})).toBeNull();
    expect(resolveScheduleFormat({ visitType: '', mode: '', videoLink: '' })).toBeNull();
  });

  it('defaults the omitted fields to a home_check held in person', () => {
    expect(resolveScheduleFormat({ visitType: 'meet_and_greet' })).toEqual({
      visitType: 'meet_and_greet',
      mode: 'in_person',
      videoLink: null,
    });
  });

  it('requires a link for video and returns it', () => {
    expect(resolveScheduleFormat({ mode: 'video', videoLink: 'https://a.example/x' })).toEqual({
      visitType: 'home_check',
      mode: 'video',
      videoLink: 'https://a.example/x',
    });
    expect(() => resolveScheduleFormat({ mode: 'video' })).toThrowError(invalidArgument);
  });
});

describe('resolveUpdateFormat', () => {
  const inPerson = { mode: 'in_person', videoLink: null };
  const video = { mode: 'video', videoLink: 'https://a.example/old' };

  it('switches to video with a new link', () => {
    expect(
      resolveUpdateFormat({ mode: 'video', videoLink: 'https://a.example/new' }, inPerson)
    ).toEqual({ mode: 'video', videoLink: 'https://a.example/new' });
  });

  it('keeps the current link when only the mode is restated', () => {
    expect(resolveUpdateFormat({ mode: 'video' }, video)).toEqual({
      mode: 'video',
      videoLink: 'https://a.example/old',
    });
  });

  it('replaces the link of a video visit when only the link is supplied', () => {
    expect(resolveUpdateFormat({ videoLink: 'https://a.example/new' }, video)).toEqual({
      mode: 'video',
      videoLink: 'https://a.example/new',
    });
  });

  it('clears the link when the visit goes in person', () => {
    expect(resolveUpdateFormat({ mode: 'in_person' }, video)).toEqual({
      mode: 'in_person',
      videoLink: null,
    });
  });

  it('rejects going to video without any link', () => {
    expect(() => resolveUpdateFormat({ mode: 'video' }, inPerson)).toThrowError(invalidArgument);
  });

  it('rejects a link on an in-person visit', () => {
    expect(() => resolveUpdateFormat({ videoLink: 'https://a.example/x' }, inPerson)).toThrowError(
      invalidArgument
    );
  });
});
