import { SelectInput } from '@adopt-dont-shop/lib.components';
import { formatDateTime } from '@adopt-dont-shop/lib.utils';
import type { Command, Field } from '@ideasquared/ops';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';

import { opsService } from '../services/opsService';
import type { FormValue } from '../utils/args';
import { humanise } from '../utils/labels';
import type { KnownRescue } from '../utils/recipe-guide';
import { RecipeField } from './RecipeField';

type PickerProps = {
  field: Field;
  id: string;
  value: FormValue | undefined;
  error?: string;
  onChange: (value: FormValue) => void;
};

// Radix cannot select an empty value, so the "enter another id" option needs a value of its own.
const OTHER_RESCUE = '__other__';

type RescuePickerProps = PickerProps & { rescues: readonly KnownRescue[] };

// A rescueId as a choice of the rescues this browser made, with a way out to any other id.
export const RescuePicker = ({ rescues, ...props }: RescuePickerProps) => {
  const [manual, setManual] = useState(false);
  if (manual) {
    return <RecipeField {...props} />;
  }
  return (
    <SelectInput
      label={humanise(props.field.name)}
      required={props.field.required}
      helperText={props.field.description}
      error={props.error}
      value={typeof props.value === 'string' ? props.value : ''}
      options={[
        ...rescues.map(rescue => ({
          value: rescue.rescueId,
          label: `${rescue.label} · ${formatDateTime(rescue.createdAt)} · ${rescue.rescueId.slice(0, 8)}`,
        })),
        { value: OTHER_RESCUE, label: 'Enter an id…' },
      ]}
      onChange={selected => {
        if (selected === OTHER_RESCUE) {
          setManual(true);
          props.onChange('');
          return;
        }
        props.onChange(String(selected));
      }}
    />
  );
};

const PetsSchema = z.object({ pets: z.array(z.object({ petId: z.string(), name: z.string() })) });

type PetPickerProps = PickerProps & { petList: Command; rescueId: FormValue | undefined };

// A petId as a choice of the chosen rescue's pets. Anything that stops the list loading leaves the
// plain text input, so the field still works.
export const PetPicker = ({ petList, rescueId, ...props }: PetPickerProps) => {
  const rescue = z.uuid().safeParse(rescueId);
  const pets = useQuery({
    queryKey: ['ops-pets', petList.id, rescue.data],
    enabled: rescue.success,
    queryFn: async () => {
      const response = await opsService.invoke({
        command: petList.id,
        args: { rescueIdFilter: rescue.data },
        mode: 'run',
      });
      return PetsSchema.parse(response.result).pets;
    },
  });

  if (pets.data === undefined) {
    return <RecipeField {...props} />;
  }
  return (
    <SelectInput
      label={humanise(props.field.name)}
      required={props.field.required}
      helperText={props.field.description}
      error={props.error}
      value={typeof props.value === 'string' ? props.value : ''}
      options={[
        { value: '', label: 'Any pet' },
        ...pets.data.map(pet => ({ value: pet.petId, label: pet.name })),
      ]}
      onChange={selected => props.onChange(String(selected))}
    />
  );
};
