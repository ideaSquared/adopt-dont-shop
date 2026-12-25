// For the rescue app's settings page: the widget drawn with example pets, by the same code and
// styles that ship in widget.js, so what a rescue sees is what its visitors get.
import type { PetCard } from './feed';
import { renderList } from './render';
import { adoptStyles } from './styles';
import {
  applyTheme,
  contrastRatio,
  DEFAULT_COLOURS,
  MIN_TEXT_CONTRAST,
  resolveTheme,
} from './theme';

export type WidgetColours = { primary: string; background: string; text: string };

// What the widget uses until a rescue saves its own colours.
export const DEFAULT_WIDGET_COLOURS: WidgetColours = DEFAULT_COLOURS;

const EXAMPLE_PETS: PetCard[] = [
  {
    id: 'example-1',
    name: 'Biscuit',
    details: ['Beagle', 'dog', '2 years', 'medium'],
    description: 'Loves long walks and even longer naps.',
    imageUrl: null,
    link: '#',
  },
  {
    id: 'example-2',
    name: 'Mittens',
    details: ['Domestic shorthair', 'cat', '4 years', 'small'],
    description: 'A quiet companion who enjoys a sunny windowsill.',
    imageUrl: null,
    link: '#',
  },
];

export type ContrastProblems = {
  // The text is unreadable on the background: the widget ignores both and uses the defaults.
  text: boolean;
  // The main colour is unreadable on the background: links use the text colour instead.
  primary: boolean;
};

export const findContrastProblems = (colours: WidgetColours): ContrastProblems => {
  const shown = resolveTheme(colours);
  return {
    text: contrastRatio(colours.text, colours.background) < MIN_TEXT_CONTRAST,
    primary: shown.accent !== shown.primary,
  };
};

// Draws into `host`'s shadow root, creating it the first time.
export const renderWidgetPreview = (host: HTMLElement, colours: WidgetColours): void => {
  const doc = host.ownerDocument;
  const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  const container = doc.createElement('div');
  container.className = 'ads';
  applyTheme(container, resolveTheme(colours));
  container.append(renderList(doc, EXAMPLE_PETS));
  root.replaceChildren(container);
  adoptStyles(root);
};
