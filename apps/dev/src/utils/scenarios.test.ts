import type { Catalog, InvokeRequest, InvokeResponse } from '@ideasquared/ops';
import { describe, expect, it, vi } from 'vitest';

import { availableScenarios, runScenario, SCENARIOS, type Scenario } from './scenarios';

const RESCUE_ID = '44444444-4444-4444-8444-444444444444';

const scenario = (id: string): Scenario => {
  const found = SCENARIOS.find(candidate => candidate.id === id);
  if (found === undefined) {
    throw new Error(`no scenario ${id}`);
  }
  return found;
};

// An ops service that answers each recipe with a canned result.
const opsAnswering =
  (results: Record<string, unknown>) =>
  async (request: InvokeRequest): Promise<InvokeResponse> => ({
    command: request.command,
    mode: request.mode,
    result: results[request.command],
  });

const RESULTS = {
  'demo.create-rescue': { rescueId: RESCUE_ID },
  'demo.create-application': { applicationId: 'a-1' },
};

describe('the scenarios', () => {
  it('makes a busy rescue: ten pets, then one application per stage', async () => {
    const invoke = vi.fn(opsAnswering(RESULTS));

    await runScenario(scenario('busy-rescue'), invoke, {});

    expect(invoke.mock.calls.map(([request]) => request)).toEqual([
      { command: 'demo.create-rescue', args: { petCount: 10 }, mode: 'run' },
      ...['submitted', 'under_review', 'home_visit_scheduled', 'approved', 'rejected'].map(
        stage => ({
          command: 'demo.create-application',
          args: { rescueId: RESCUE_ID, stage },
          mode: 'run',
        })
      ),
    ]);
  });

  it('applies three times at one rescue for an adopter with applications', async () => {
    const invoke = vi.fn(opsAnswering(RESULTS));

    await runScenario(scenario('adopter-with-applications'), invoke, {});

    expect(
      invoke.mock.calls.map(([request]) => [request.command, request.args.stage ?? null])
    ).toEqual([
      ['demo.create-rescue', null],
      ['demo.create-application', 'submitted'],
      ['demo.create-application', 'under_review'],
      ['demo.create-application', 'approved'],
    ]);
  });
});

describe('running a scenario', () => {
  it('reports each step as it starts and completes, in order', async () => {
    const events: string[] = [];

    const outcome = await runScenario(
      scenario('adopter-with-applications'),
      opsAnswering(RESULTS),
      {
        onStart: (index, step) => events.push(`start ${index + 1} ${step.command}`),
        onStepDone: done => events.push(`done ${done.command}`),
      }
    );

    expect(events.slice(0, 4)).toEqual([
      'start 1 demo.create-rescue',
      'done demo.create-rescue',
      'start 2 demo.create-application',
      'done demo.create-application',
    ]);
    expect(outcome.failure).toBeNull();
    expect(outcome.completed).toHaveLength(4);
  });

  it('stops at the first failure and keeps what was already made', async () => {
    const invoke = vi.fn(async (request: InvokeRequest): Promise<InvokeResponse> => {
      if (request.args.stage === 'under_review') {
        throw new Error('Rescue has no available pet');
      }
      return opsAnswering(RESULTS)(request);
    });

    const outcome = await runScenario(scenario('busy-rescue'), invoke, {});

    expect(invoke).toHaveBeenCalledTimes(3);
    expect(outcome.completed.map(done => done.command)).toEqual([
      'demo.create-rescue',
      'demo.create-application',
    ]);
    expect(outcome.failure).toEqual({
      stepNumber: 3,
      command: 'demo.create-application',
      message: 'Rescue has no available pet',
    });
  });

  it('fails the step that needs a rescue id the first recipe did not return', async () => {
    const outcome = await runScenario(
      scenario('busy-rescue'),
      opsAnswering({ 'demo.create-rescue': {} }),
      {}
    );

    expect(outcome.completed).toHaveLength(1);
    expect(outcome.failure?.stepNumber).toBe(2);
  });
});

describe('offering scenarios', () => {
  const catalog = (ids: string[]): Pick<Catalog, 'commands'> => ({
    commands: ids.map(id => ({
      id,
      group: 'demo',
      name: id.replace('demo.', ''),
      summary: '',
      kind: 'write',
      fields: [],
      dryRun: true,
    })),
  });

  it('offers a scenario only when the catalog has every recipe it uses', () => {
    expect(
      availableScenarios(catalog(['demo.create-rescue', 'demo.create-application'])).map(s => s.id)
    ).toEqual(['busy-rescue', 'adopter-with-applications']);
    expect(availableScenarios(catalog(['demo.create-rescue']))).toEqual([]);
  });
});
