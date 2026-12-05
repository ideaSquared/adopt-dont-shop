import type { ChangeEvent, JSX } from 'react';
import { Input } from '../../ui/Input';
import { CheckboxInput } from '../CheckboxInput';
import { DateInput } from '../DateInput';
import { FormField } from '../FormField';
import { SelectInput } from '../SelectInput';

import * as styles from './FilterPanel.css';

export type FilterConfig = {
  name: string;
  label: string;
  type: 'text' | 'date' | 'select' | 'checkbox';
  placeholder?: string;
  options?: { value: string; label: string }[];
};

type GenericFiltersProps<T> = {
  filters: T;
  onFilterChange: {
    (name: string, value: string): void;
    (name: string, value: boolean): void;
  };
  filterConfig: FilterConfig[];
};

type FilterRecord = Record<string, string | boolean | number | undefined>;
const GenericFilters = <T extends FilterRecord>({
  filters,
  onFilterChange,
  filterConfig,
}: GenericFiltersProps<T>): JSX.Element => {
  const handleChange =
    (name: string, type: 'text' | 'date' | 'checkbox') => (e: ChangeEvent<HTMLInputElement>) => {
      if (type === 'checkbox') {
        onFilterChange(name, (e.target as HTMLInputElement).checked);
      } else {
        onFilterChange(name, e.target.value);
      }
    };

  const handleSelectChange = (name: string) => (value: string | string[]) => {
    onFilterChange(name, value as string);
  };

  return (
    <div className={styles.filtersContainer} role='search' aria-label='Filter options'>
      {filterConfig.map(({ name, label, type, placeholder, options }) => {
        const inputId = `filter-${name}`;
        const value = filters[name];
        return (
          <div key={name}>
            {type === 'text' && (
              <Input
                id={inputId}
                label={label}
                value={typeof value === 'string' || typeof value === 'number' ? String(value) : ''}
                onChange={handleChange(name, type)}
                placeholder={placeholder || ''}
                type='text'
              />
            )}
            {type === 'date' && (
              <FormField label={label} htmlFor={inputId}>
                <DateInput
                  id={inputId}
                  value={
                    typeof value === 'string' || typeof value === 'number' ? String(value) : ''
                  }
                  onChange={handleChange(name, type)}
                />
              </FormField>
            )}
            {type === 'select' && options && (
              <SelectInput
                label={label}
                value={typeof value === 'string' || typeof value === 'number' ? String(value) : ''}
                onChange={handleSelectChange(name)}
                options={options}
                className={styles.filterSelect}
              />
            )}
            {type === 'checkbox' && (
              <CheckboxInput
                id={inputId}
                label={label}
                checked={!!value}
                onChange={handleChange(name, type)}
              />
            )}
          </div>
        );
      })}
    </div>
  );
};

export default GenericFilters;
