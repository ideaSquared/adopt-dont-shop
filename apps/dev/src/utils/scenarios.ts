import type { Command } from '@ideasquared/ops';

export type StepResult = { command: string; result: unknown };

export type ScenarioStep = {
  command: string;
  title: string;
  // The step's request args, from what the earlier steps returned.
  args: (earlier: readonly StepResult[]) => Record<string, unknown>;
};

export type Scenario = {
  id: string;
  title: string;
  description: string;
  steps: readonly ScenarioStep[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// The rescue the first recipe made, for the steps that work on it.
const rescueIdFrom = (earlier: readonly StepResult[]): string => {
  const found = earlier
    .map(step => (isRecord(step.result) ? step.result.rescueId : undefined))
    .find((id): id is string => typeof id === 'string' && id !== '');
  if (found === undefined) {
    throw new Error('An earlier step did not return a rescue id');
  }
  return found;
};

const createRescue = (petCount: number): ScenarioStep => ({
  command: 'demo.create-rescue',
  title: `Create a rescue with ${petCount} pets`,
  args: () => ({ petCount }),
});

// The stage values are those of services/ops/src/demo-application.ts.
const applyAt = (stage: string): ScenarioStep => ({
  command: 'demo.create-application',
  title: `Apply, ${stage.replace(/_/g, ' ')}`,
  args: earlier => ({ rescueId: rescueIdFrom(earlier), stage }),
});

export const SCENARIOS: readonly Scenario[] = [
  {
    id: 'busy-rescue',
    title: 'Busy rescue',
    description: 'A rescue with 10 pets and an application at every stage, rejected one included.',
    steps: [
      createRescue(10),
      ...['submitted', 'under_review', 'home_visit_scheduled', 'approved', 'rejected'].map(applyAt),
    ],
  },
  {
    id: 'adopter-with-applications',
    title: 'Adopter with applications',
    description: 'A rescue with three applications: submitted, under review and approved.',
    steps: [createRescue(3), ...['submitted', 'under_review', 'approved'].map(applyAt)],
  },
];

// Only the scenarios whose recipes the ops service has.
export const availableScenarios = (catalog: { commands: readonly Pick<Command, 'id'>[] }) => {
  const offered = new Set(catalog.commands.map(command => command.id));
  return SCENARIOS.filter(scenario => scenario.steps.every(step => offered.has(step.command)));
};

export type StepDone = {
  command: string;
  title: string;
  args: Record<string, unknown>;
  result: unknown;
};

export type ScenarioFailure = { stepNumber: number; command: string; message: string };

export type ScenarioOutcome = { completed: readonly StepDone[]; failure: ScenarioFailure | null };

type Invoke = (request: {
  command: string;
  args: Record<string, unknown>;
  mode: 'run';
}) => Promise<{ result: unknown }>;

type Hooks = {
  onStart?: (index: number, step: ScenarioStep) => void;
  onStepDone?: (done: StepDone) => void;
};

// Runs the steps one after another, each fed by the results before it, and stops at the first
// failure. Every completed step is reported at once, so it is recorded even if a later one fails.
export const runScenario = (
  scenario: Scenario,
  invoke: Invoke,
  hooks: Hooks
): Promise<ScenarioOutcome> =>
  scenario.steps.reduce<Promise<ScenarioOutcome>>(
    async (previous, step, index) => {
      const outcome = await previous;
      if (outcome.failure !== null) {
        return outcome;
      }
      try {
        hooks.onStart?.(index, step);
        const args = step.args(outcome.completed);
        const response = await invoke({ command: step.command, args, mode: 'run' });
        const done = { command: step.command, title: step.title, args, result: response.result };
        hooks.onStepDone?.(done);
        return { completed: [...outcome.completed, done], failure: null };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'The step failed';
        return {
          completed: outcome.completed,
          failure: { stepNumber: index + 1, command: step.command, message },
        };
      }
    },
    Promise.resolve({ completed: [], failure: null })
  );
