/// <reference types="node" />
import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// Vanilla-extract is stubbed under vitest, so these read the style sources. Each control below is
// something a finger taps on a phone; it must be at least `vars.size.touchTarget` (44px) high and
// wide. Measured at 390x844 before the change: the logo link was 32px high, the favourite and
// "View full details" buttons 40px wide, the profile meter's dismiss button 28px wide and its
// "Finish your profile" link 24px high, and the Discovery "Show Filters" button and "Favourites"
// link 42px and 40px high.
const TAP_TARGETS: ReadonlyArray<{ file: string; exportName: string; dimensions: string[] }> = [
  { file: 'components/navigation/AppNavbar.css.ts', exportName: 'logo', dimensions: ['minHeight'] },
  {
    file: 'components/PetCard.css.ts',
    exportName: 'favoriteButton',
    dimensions: ['width', 'height'],
  },
  {
    file: 'components/swipe/SwipeCard.css.ts',
    exportName: 'infoButton',
    dimensions: ['width', 'height'],
  },
  {
    file: 'components/profile/ProfileCompletionMeter.css.ts',
    exportName: 'dismissButton',
    dimensions: ['minWidth', 'minHeight'],
  },
  {
    file: 'components/profile/ProfileCompletionMeter.css.ts',
    exportName: 'compactLink',
    dimensions: ['minHeight'],
  },
  {
    file: 'components/discovery/DiscoveryPage.css.ts',
    exportName: 'filterButton',
    dimensions: ['minHeight'],
  },
  {
    file: 'components/discovery/DiscoveryPage.css.ts',
    exportName: 'actionLinkPrimary',
    dimensions: ['minHeight'],
  },
  {
    file: 'components/rescue/RecruitmentCtas.css.ts',
    exportName: 'ctaLink',
    dimensions: ['minHeight'],
  },
  {
    file: 'pages/RecruitmentApplicationPage.css.ts',
    exportName: 'backLink',
    dimensions: ['minHeight'],
  },
];

const blockOf = (source: string, exportName: string): string =>
  source.match(new RegExp(`export const ${exportName} = [\\s\\S]*?\\n\\}\\);`))?.[0] ?? '';

describe('phone tap targets', () => {
  it.each(TAP_TARGETS)('$exportName in $file is at least the touch-target size', target => {
    const source = readFileSync(path.resolve(__dirname, target.file), 'utf8');
    const block = blockOf(source, target.exportName);

    expect(block).not.toBe('');
    target.dimensions.forEach(dimension => {
      expect(block).toMatch(new RegExp(`${dimension}: vars\\.size\\.touchTarget`));
    });
  });
});
