// Turns a stored key such as `small_mammal` into words: "Small mammal".
export const humanise = (value: string): string => {
  const spaced = value.replace(/_/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};
