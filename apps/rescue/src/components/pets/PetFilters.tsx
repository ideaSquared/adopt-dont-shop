import React, { useState, useEffect, useRef } from 'react';
import clsx from 'clsx';
import { Button, FormField, Input, SelectInput } from '@adopt-dont-shop/lib.components';
import * as styles from './PetFilters.css';

interface PetFiltersProps {
  filters: {
    search: string;
    type: string;
    status: string;
    size: string;
    breed: string;
    ageGroup: string;
    gender: string;
  };
  onFilterChange: (key: string, value: string) => void;
  onClearFilters: () => void;
}

const DEBOUNCE_MS = 300;

const FILTER_SELECTS = {
  type: {
    label: 'Pet Type',
    options: [
      { value: '', label: 'All Types' },
      { value: 'dog', label: 'Dogs' },
      { value: 'cat', label: 'Cats' },
      { value: 'rabbit', label: 'Rabbits' },
      { value: 'bird', label: 'Birds' },
      { value: 'other', label: 'Other' },
    ],
  },
  status: {
    label: 'Status',
    options: [
      { value: '', label: 'All Statuses' },
      { value: 'available', label: 'Available' },
      { value: 'pending', label: 'Pending' },
      { value: 'adopted', label: 'Adopted' },
      { value: 'foster', label: 'Foster' },
      { value: 'medical_hold', label: 'Medical Hold' },
      { value: 'behavioral_hold', label: 'Behavioural Hold' },
      { value: 'not_available', label: 'Not Available' },
    ],
  },
  size: {
    label: 'Size',
    options: [
      { value: '', label: 'All Sizes' },
      { value: 'small', label: 'Small' },
      { value: 'medium', label: 'Medium' },
      { value: 'large', label: 'Large' },
      { value: 'extra_large', label: 'Extra Large' },
    ],
  },
  ageGroup: {
    label: 'Age Group',
    options: [
      { value: '', label: 'All Ages' },
      { value: 'young', label: 'Young' },
      { value: 'adult', label: 'Adult' },
      { value: 'senior', label: 'Senior' },
    ],
  },
  gender: {
    label: 'Gender',
    options: [
      { value: '', label: 'All Genders' },
      { value: 'male', label: 'Male' },
      { value: 'female', label: 'Female' },
    ],
  },
} as const;

type FilterSelectField = keyof typeof FILTER_SELECTS;

const PetFilters: React.FC<PetFiltersProps> = ({ filters, onFilterChange, onClearFilters }) => {
  // Local state for text inputs so we can debounce them
  const [localSearch, setLocalSearch] = useState(filters.search);
  const [localBreed, setLocalBreed] = useState(filters.breed);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const breedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sync local state when filters are cleared externally
  useEffect(() => {
    setLocalSearch(filters.search);
  }, [filters.search]);

  useEffect(() => {
    setLocalBreed(filters.breed);
  }, [filters.breed]);

  const handleSearchChange = (value: string) => {
    setLocalSearch(value);
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
    }
    searchTimerRef.current = setTimeout(() => {
      onFilterChange('search', value);
    }, DEBOUNCE_MS);
  };

  const handleBreedChange = (value: string) => {
    setLocalBreed(value);
    if (breedTimerRef.current) {
      clearTimeout(breedTimerRef.current);
    }
    breedTimerRef.current = setTimeout(() => {
      onFilterChange('breed', value);
    }, DEBOUNCE_MS);
  };

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
      }
      if (breedTimerRef.current) {
        clearTimeout(breedTimerRef.current);
      }
    };
  }, []);
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const activeSecondaryCount = [
    filters.type,
    filters.status,
    filters.size,
    filters.breed,
    filters.ageGroup,
    filters.gender,
  ].filter(Boolean).length;

  const renderFilterSelect = (field: FilterSelectField) => (
    <div className={styles.filterGroup}>
      <FormField label={FILTER_SELECTS[field].label} htmlFor={`pet-filter-${field}`}>
        <SelectInput
          data-testid={`pet-filter-${field}`}
          options={[...FILTER_SELECTS[field].options]}
          value={filters[field]}
          onChange={next => onFilterChange(field, typeof next === 'string' ? next : '')}
          fullWidth
        />
      </FormField>
    </div>
  );

  return (
    <div className={styles.filtersContainer}>
      <div className={styles.filtersHeader}>
        <h3>Search & Filter Pets</h3>
      </div>

      <div className={styles.filtersGrid}>
        <div className={styles.filterGroup}>
          <FormField label="Search" htmlFor="pet-filter-search">
            <Input
              id="pet-filter-search"
              type="text"
              placeholder="Pet name, breed, or ID..."
              value={localSearch}
              onChange={e => handleSearchChange(e.target.value)}
            />
          </FormField>
        </div>

        <Button
          variant="outline"
          className={styles.moreFiltersToggle}
          aria-expanded={showMoreFilters}
          aria-controls="pet-secondary-filters"
          onClick={() => setShowMoreFilters(prev => !prev)}
        >
          {showMoreFilters ? 'Hide filters' : 'More filters'}
          {activeSecondaryCount > 0 ? ` (${activeSecondaryCount})` : ''}
        </Button>

        <div
          id="pet-secondary-filters"
          className={clsx(styles.secondaryFilters, showMoreFilters && styles.secondaryFiltersOpen)}
        >
          {renderFilterSelect('type')}

          {renderFilterSelect('status')}

          {renderFilterSelect('size')}

          <div className={styles.filterGroup}>
            <FormField label="Breed" htmlFor="pet-filter-breed">
              <Input
                id="pet-filter-breed"
                type="text"
                placeholder="Enter breed..."
                value={localBreed}
                onChange={e => handleBreedChange(e.target.value)}
              />
            </FormField>
          </div>

          {renderFilterSelect('ageGroup')}

          {renderFilterSelect('gender')}
        </div>
      </div>

      <div className={styles.filterActions}>
        <Button variant="outline" onClick={onClearFilters}>
          Clear Filters
        </Button>
      </div>
    </div>
  );
};

export default PetFilters;
