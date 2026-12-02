export type CleanupStep = { command: string; args: Record<string, string> };

type Values = Record<string, unknown>;

const strings = (values: unknown[]): string[] | null =>
  values.every((value): value is string => typeof value === 'string' && value !== '')
    ? values
    : null;

const step = (command: string, names: string[], values: unknown[]): CleanupStep | null => {
  const found = strings(values);
  return found === null
    ? null
    : { command, args: Object.fromEntries(names.map((name, i) => [name, found[i]])) };
};

// The delete command that undoes each demo recipe, and the ids it takes from the recipe's
// request and result. The delete commands refuse anything a demo command did not make.
const CLEANUP: Readonly<Record<string, (args: Values, result: Values) => CleanupStep | null>> = {
  'demo.create-kit': (_args, r) => {
    const userIds = strings([r.adopterUserId, r.adminUserId, r.moderatorUserId]);
    return userIds === null
      ? null
      : step('demo.delete-kit', ['rescueId', 'userIds'], [r.rescueId, userIds.join(',')]);
  },
  'demo.create-rescue': (_args, r) => step('demo.delete-rescue', ['rescueId'], [r.rescueId]),
  'demo.create-adopter': (_args, r) => step('demo.delete-adopter', ['userId'], [r.userId]),
  'demo.create-pets': (_args, r) => step('demo.delete-pets', ['rescueId'], [r.rescueId]),
  // The result has no rescue id; the request it was made with does.
  'demo.create-application': (args, r) =>
    step(
      'demo.delete-application',
      ['applicationId', 'rescueId'],
      [r.applicationId, args.rescueId]
    ),
};

export const cleanupFor = (command: string, args: Values, result: unknown): CleanupStep | null => {
  const undo = CLEANUP[command];
  if (undo === undefined || typeof result !== 'object' || result === null) {
    return null;
  }
  return undo(args, result as Values);
};
