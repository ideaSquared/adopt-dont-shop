import { CheckboxInput, FormField, Input, SelectInput } from '@adopt-dont-shop/lib.components';
import type { Field } from '@ideasquared/ops';

import type { FormValue } from '../utils/args';
import { humanise } from '../utils/labels';

type RecipeFieldProps = {
  field: Field;
  id: string;
  value: FormValue | undefined;
  error?: string;
  onChange: (value: FormValue) => void;
};

// One request field of a recipe, drawn from the ops catalog's field type.
export const RecipeField = ({ field, id, value, error, onChange }: RecipeFieldProps) => {
  const label = humanise(field.name);

  if (field.type === 'boolean') {
    return (
      <CheckboxInput
        id={id}
        label={label}
        description={field.description}
        checked={value === true}
        error={error}
        onChange={event => onChange(event.target.checked)}
      />
    );
  }

  if (field.type === 'enum') {
    return (
      <SelectInput
        label={label}
        required={field.required}
        helperText={field.description}
        error={error}
        value={typeof value === 'string' ? value : ''}
        options={(field.values ?? []).map(option => ({ value: option, label: option }))}
        onChange={selected => onChange(String(selected))}
      />
    );
  }

  return (
    <FormField
      label={label}
      htmlFor={id}
      required={field.required}
      description={field.description}
      error={error}
    >
      <Input
        id={id}
        type={field.type === 'number' ? 'number' : 'text'}
        value={typeof value === 'string' ? value : ''}
        aria-invalid={error !== undefined}
        onChange={event => onChange(event.target.value)}
      />
    </FormField>
  );
};
