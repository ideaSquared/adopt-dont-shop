import { describe, expect, it } from 'vitest';

import { down, up } from './017_drop_events.js';

type Call = { method: string; args: unknown[] };

function makePgm() {
  const calls: Call[] = [];
  const pgm = new Proxy(
    {},
    {
      get(_target, method: string) {
        if (method === 'func') {
          return (text: string) => ({ func: text });
        }
        return (...args: unknown[]) => {
          calls.push({ method, args });
        };
      },
    }
  );
  return { pgm, calls };
}

const indexOfCall = (calls: Call[], method: string, name: unknown): number =>
  calls.findIndex(call => call.method === method && call.args[0] === name);

describe('017_drop_events', () => {
  it('drops the attendees table before the events table it references', async () => {
    const { pgm, calls } = makePgm();

    await up(pgm as never);

    const attendees = indexOfCall(calls, 'dropTable', 'event_attendees');
    const events = indexOfCall(calls, 'dropTable', 'events');
    expect(attendees).toBeGreaterThanOrEqual(0);
    expect(events).toBeGreaterThan(attendees);
  });

  it('drops the enum types only after the table that uses them', async () => {
    const { pgm, calls } = makePgm();

    await up(pgm as never);

    const events = indexOfCall(calls, 'dropTable', 'events');
    expect(indexOfCall(calls, 'dropType', 'event_status')).toBeGreaterThan(events);
    expect(indexOfCall(calls, 'dropType', 'event_type')).toBeGreaterThan(events);
  });

  it('down recreates the types, then events, then attendees', async () => {
    const { pgm, calls } = makePgm();

    await down(pgm as never);

    const types = indexOfCall(calls, 'createType', 'event_type');
    const statuses = indexOfCall(calls, 'createType', 'event_status');
    const events = indexOfCall(calls, 'createTable', 'events');
    const attendees = indexOfCall(calls, 'createTable', 'event_attendees');
    expect(types).toBeGreaterThanOrEqual(0);
    expect(statuses).toBeGreaterThanOrEqual(0);
    expect(events).toBeGreaterThan(Math.max(types, statuses));
    expect(attendees).toBeGreaterThan(events);
  });

  it('down restores every index migrations 009 and 010 created', async () => {
    const { pgm, calls } = makePgm();

    await down(pgm as never);

    const indexNames = calls
      .filter(call => call.method === 'createIndex')
      .map(call => (call.args[2] as { name: string }).name)
      .sort();
    expect(indexNames).toEqual([
      'event_attendees_event_id_idx',
      'event_attendees_unique_user_per_event',
      'event_attendees_user_id_idx',
      'events_deleted_at_idx',
      'events_rescue_id_idx',
      'events_start_date_idx',
      'events_status_idx',
      'events_type_idx',
    ]);
  });
});
