import type { PetCard } from './feed';

const el = <K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  content?: string
): HTMLElementTagNameMap[K] => {
  const node = doc.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (content !== undefined) {
    node.textContent = content;
  }
  return node;
};

const placeholder = (doc: Document) => {
  const node = el(doc, 'span', 'media empty');
  node.setAttribute('aria-hidden', 'true');
  return node;
};

const photo = (doc: Document, pet: PetCard, url: string) => {
  const frame = el(doc, 'span', 'media');
  const img = doc.createElement('img');
  img.src = url;
  img.alt = `Photo of ${pet.name}`;
  img.loading = 'lazy';
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  // A broken image becomes the placeholder rather than a broken-image icon.
  img.addEventListener('error', () => frame.replaceWith(placeholder(doc)), { once: true });
  frame.append(img);
  return frame;
};

// A whole card is one link, so the pet's name, details and photo are one tab stop, in reading order.
export const renderCard = (doc: Document, pet: PetCard): HTMLLIElement => {
  const item = el(doc, 'li');
  const link = el(doc, 'a', 'card');
  link.href = pet.link;
  link.target = '_blank';
  link.rel = 'noopener';

  const body = el(doc, 'span', 'body');
  body.append(el(doc, 'span', 'name', pet.name));
  if (pet.details.length > 0) {
    body.append(el(doc, 'span', 'details', pet.details.join(' \u00b7 ')));
  }
  if (pet.description) {
    body.append(el(doc, 'span', 'desc', pet.description));
  }
  // "Meet <name>" only repeats the name for sighted users; a screen reader already has it.
  const cta = el(doc, 'span', 'cta', `Meet ${pet.name}`);
  cta.setAttribute('aria-hidden', 'true');
  body.append(cta, el(doc, 'span', 'sr', ' (opens in a new tab)'));

  link.append(pet.imageUrl ? photo(doc, pet, pet.imageUrl) : placeholder(doc), body);
  item.append(link);
  return item;
};

export const renderList = (doc: Document, pets: PetCard[]): HTMLUListElement => {
  const list = el(doc, 'ul');
  list.setAttribute('aria-label', 'Pets available for adoption');
  list.append(...pets.map((pet) => renderCard(doc, pet)));
  return list;
};
