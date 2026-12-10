import { isRecord } from './guards';
import { toSafeUrl } from './safe-url';
import { resolveTheme, type Theme } from './theme';

export type PetCard = {
  id: string;
  name: string;
  details: string[];
  description: string | null;
  imageUrl: string | null;
  link: string;
};

export type Feed = { theme: Theme; pets: PetCard[] };

const MAX_NAME = 80;
const MAX_DETAIL = 40;
const MAX_DESCRIPTION = 300;

const text = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed.slice(0, max);
};

// Enum values arrive as `small_mammal`; only those get their underscores turned into spaces.
const label = (value: unknown): string | null =>
  text(value, MAX_DETAIL)?.replace(/_/g, ' ') ?? null;

const ageLabel = (age: unknown): string | null => {
  if (!isRecord(age)) {
    return null;
  }
  const group = label(age.group);
  if (group) {
    return group;
  }
  const years = typeof age.years === 'number' ? age.years : 0;
  const months = typeof age.months === 'number' ? age.months : 0;
  if (years > 0) {
    return `${years} ${years === 1 ? 'year' : 'years'}`;
  }
  return months > 0 ? `${months} ${months === 1 ? 'month' : 'months'}` : null;
};

const toCard = (raw: unknown, base: string): PetCard | null => {
  if (!isRecord(raw)) {
    return null;
  }
  const id = text(raw.id, 100);
  const name = text(raw.name, MAX_NAME);
  const link = toSafeUrl(raw.link, base);
  if (!id || !name || !link) {
    return null;
  }
  return {
    id,
    name,
    details: [
      text(raw.breed, MAX_DETAIL),
      label(raw.type),
      ageLabel(raw.age),
      label(raw.size),
    ].filter((d): d is string => d !== null),
    description: text(raw.description, MAX_DESCRIPTION),
    imageUrl: toSafeUrl(raw.imageUrl, base),
    link,
  };
};

// Reads `{ success, data: { theme, pets } }` from the widget feed. Anything that is not that shape
// is `null`; a pet that cannot be shown safely (no name, no http(s) link) is dropped, not guessed.
export const parseFeed = (json: unknown, base: string): Feed | null => {
  if (!isRecord(json) || !isRecord(json.data) || !Array.isArray(json.data.pets)) {
    return null;
  }
  return {
    theme: resolveTheme(json.data.theme),
    pets: json.data.pets.map((pet) => toCard(pet, base)).filter((c): c is PetCard => c !== null),
  };
};
