import type { Command } from '@ideasquared/ops';

import type { CreatedRecord } from './created-store';
import { humanise } from './labels';

// Plain-language notes on each known demo recipe: what it makes and when to reach for it. The
// catalog's own summary is used for a recipe this list does not know, so a new one still shows.
// The default counts mirror services/ops (demo-rescue.ts DEFAULT_PETS, demo-pets.ts DEFAULT_COUNT).
export type RecipeGuide = {
  title: string;
  why: string;
  creates: readonly string[];
  needs: string | null;
};

const GUIDES: Readonly<Record<string, RecipeGuide>> = {
  'demo.create-kit': {
    title: 'Full test kit',
    why: 'Test a journey across apps, such as an adopter applying and the rescue reviewing it, with an admin and a moderator to hand.',
    creates: [
      'Adopter login for the client app',
      'Verified rescue with an owner login and sample pets, for the rescue app',
      'Admin login for the admin app',
      'Moderator login for the admin app',
    ],
    needs: null,
  },
  'demo.create-rescue': {
    title: 'Rescue',
    why: 'Test the rescue app as a rescue owner: listing pets, managing staff and reviewing applications.',
    creates: [
      'Verified rescue',
      'Owner login for the rescue app',
      'Sample pets (3 unless you set a count)',
    ],
    needs: null,
  },
  'demo.create-adopter': {
    title: 'Adopter',
    why: 'Test the client app as a member of the public: browsing, favouriting and applying for pets.',
    creates: ['Verified adopter login for the client app'],
    needs: null,
  },
  'demo.create-pets': {
    title: 'Pets for a rescue',
    why: 'Fill a rescue with more adoptable pets to test search, filters, matching and long lists.',
    creates: ['Available pets tagged "demo" (5 unless you set a count)'],
    needs: 'A verified rescue made here. The rescue id is filled in with your latest one.',
  },
  'demo.create-application': {
    title: 'Application',
    why: "Test application review in the rescue app, or the adopter's view of their application, at the stage you choose.",
    creates: [
      'New adopter login for the client app',
      "Application for one of the rescue's pets, submitted unless you choose a later stage",
    ],
    needs: 'A rescue with pets. The rescue id is filled in with your latest one.',
  },
};

export const guideFor = (command: Command): RecipeGuide =>
  GUIDES[command.id] ?? {
    title: humanise(command.name),
    why: command.summary,
    creates: [],
    needs: null,
  };

// One-click presets: run a recipe straight away with its default settings.
export type QuickAction = {
  command: string;
  title: string;
  description: string;
  needsRescue: boolean;
};

export const QUICK_ACTIONS: readonly QuickAction[] = [
  {
    command: 'demo.create-kit',
    title: 'Generate everything',
    description: 'One login per app: adopter, rescue owner, admin and moderator.',
    needsRescue: false,
  },
  {
    command: 'demo.create-rescue',
    title: 'Generate rescue',
    description: 'A verified rescue with an owner login and 3 pets.',
    needsRescue: false,
  },
  {
    command: 'demo.create-adopter',
    title: 'Generate adopter',
    description: 'A user who can sign in to the client app.',
    needsRescue: false,
  },
  {
    command: 'demo.create-pets',
    title: 'Add pets',
    description: 'Five more pets for your latest rescue.',
    needsRescue: true,
  },
  {
    command: 'demo.create-application',
    title: 'Generate application',
    description: 'A new adopter applies for a pet at your latest rescue.',
    needsRescue: true,
  },
];

export type KnownRescue = { rescueId: string; label: string; createdAt: string };

// The rescues this browser made (newest first), read from the delete command each record keeps.
const RESCUE_CLEANUPS = new Set(['demo.delete-rescue', 'demo.delete-kit']);

export const knownRescues = (records: readonly CreatedRecord[]): KnownRescue[] =>
  records.flatMap(record => {
    const rescueId = record.cleanup?.args.rescueId;
    return record.cleanup !== null &&
      RESCUE_CLEANUPS.has(record.cleanup.command) &&
      rescueId !== undefined
      ? [{ rescueId, label: record.label, createdAt: record.createdAt }]
      : [];
  });
