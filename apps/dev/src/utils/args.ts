import type { Field } from '@ideasquared/ops';
import { z } from 'zod';

export type FormValue = string | boolean;
export type FormValues = Record<string, FormValue | undefined>;

export type ParsedArgs =
  | { success: true; args: Record<string, unknown> }
  | { success: false; errors: Record<string, string> };

const isEmpty = (value: FormValue | undefined): boolean => value === undefined || value === '';

// The schema for one field's value, once an empty optional value has been left out.
const schemaFor = (field: Field): z.ZodType => {
  switch (field.type) {
    case 'id':
      return z.uuid({ error: 'Must be a UUID' });
    case 'number':
      return z.coerce.number({ error: 'Must be a whole number' }).int('Must be a whole number');
    case 'boolean':
      return z.boolean();
    case 'enum':
      return z.enum((field.values ?? []) as [string, ...string[]], {
        error: 'Choose one of the listed values',
      });
    case 'string':
      return z.string();
  }
};

// Turns the recipe form's values into the request the ops contract takes.
export const parseArgs = (fields: readonly Field[], values: FormValues): ParsedArgs => {
  const results = fields.map(field => {
    const value = values[field.name];
    if (isEmpty(value)) {
      return field.required ? { field, error: 'Required' } : { field };
    }
    const parsed = schemaFor(field).safeParse(value);
    return parsed.success
      ? { field, value: parsed.data }
      : { field, error: parsed.error.issues[0]?.message ?? 'Invalid value' };
  });
  const errors = Object.fromEntries(
    results.flatMap(r => ('error' in r && r.error !== undefined ? [[r.field.name, r.error]] : []))
  );
  if (Object.keys(errors).length > 0) {
    return { success: false, errors };
  }
  return {
    success: true,
    args: Object.fromEntries(results.flatMap(r => ('value' in r ? [[r.field.name, r.value]] : []))),
  };
};
