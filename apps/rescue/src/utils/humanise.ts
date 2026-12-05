/**
 * Turns a stored value (`pending`, `medical_hold`, `scheduledAt`) into text a
 * person can read ("Pending", "Medical hold", "Scheduled at").
 */
export const humanise = (value: string): string => {
  const words = value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
