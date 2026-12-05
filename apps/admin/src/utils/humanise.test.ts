import { describe, it, expect } from 'vitest';
import { humanise } from './humanise';

describe('humanise', () => {
  it.each([
    ['support_agent', 'Support agent'],
    ['small_mammal', 'Small mammal'],
    ['pending_verification', 'Pending verification'],
    ['dog', 'Dog'],
    ['', ''],
  ])('turns %s into %s', (key, label) => {
    expect(humanise(key)).toBe(label);
  });
});
