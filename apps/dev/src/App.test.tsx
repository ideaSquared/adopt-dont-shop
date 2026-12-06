import { Toaster, toast } from '@adopt-dont-shop/lib.components';
import type { Catalog, Command, InvokeRequest, InvokeResponse } from '@ideasquared/ops';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@adopt-dont-shop/lib.api';

import { App } from './App';
import { opsService } from './services/opsService';
import { signInService } from './services/signInService';
import { renderWithProviders, screen, waitFor, within } from './test-utils/render';

vi.mock('./services/opsService', () => ({
  opsService: { catalog: vi.fn(), invoke: vi.fn() },
}));
vi.mock('./services/signInService', () => ({
  signInService: { signIn: vi.fn() },
}));

const RESCUE_ID = '44444444-4444-4444-8444-444444444444';

const command = (name: string, overrides: Partial<Command> = {}): Command => ({
  id: `demo.${name}`,
  group: 'demo',
  name,
  summary: `Summary of ${name}`,
  kind: 'write',
  fields: [],
  dryRun: true,
  ...overrides,
});

const catalog = (environment: string, commands: Command[]): Catalog => ({
  version: 1,
  product: 'adopt-dont-shop',
  environment,
  commands,
});

const STAGING = catalog('staging', [
  command('create-kit'),
  command('delete-kit'),
  command('create-pets', {
    fields: [{ name: 'rescueId', type: 'id', required: true, description: 'The rescue' }],
  }),
  command('get', { id: 'pets.get', group: 'pets', kind: 'read' }),
]);

const WITH_EMAIL = catalog('staging', [
  ...STAGING.commands,
  command('latest-email', {
    fields: [{ name: 'toEmail', type: 'string', required: true, description: 'Address' }],
  }),
]);

const FULL = catalog('dev', [
  command('create-rescue'),
  command('create-pets', {
    fields: [{ name: 'rescueId', type: 'id', required: true, description: 'The rescue' }],
  }),
  command('create-something-new', { summary: 'Makes something new.' }),
]);

const RESCUE = {
  rescueId: RESCUE_ID,
  ownerUserId: 'u-owner',
  ownerEmail: 'demo-owner@example.com',
  ownerPassword: 'pw-owner',
};

const KIT = {
  rescueId: RESCUE_ID,
  rescueName: 'Demo rescue',
  adopterUserId: 'u-adopter',
  adopterEmail: 'demo-adopter@example.com',
  adopterPassword: 'pw-adopter',
  rescueOwnerUserId: 'u-owner',
  rescueOwnerEmail: 'demo-owner@example.com',
  rescueOwnerPassword: 'pw-owner',
  adminUserId: 'u-admin',
  adminEmail: 'demo-admin@example.com',
  adminPassword: 'pw-admin',
  moderatorUserId: 'u-moderator',
  moderatorEmail: 'demo-moderator@example.com',
  moderatorPassword: 'pw-moderator',
};

// The ops service as /ops/v1 answers: a preview returns the dry run, a run returns the result.
const answer = (results: Record<string, unknown>) => async (request: InvokeRequest) =>
  ({
    command: request.command,
    mode: request.mode,
    result:
      request.mode === 'preview'
        ? {
            dryRun: 'preview-only',
            request: request.args,
            response: null,
            warnings: ['Creates real rows.'],
          }
        : results[request.command],
  }) satisfies InvokeResponse;

const invokeCalls = () => vi.mocked(opsService.invoke).mock.calls.map(([request]) => request);

// The sidebar shows one section at a time; the others stay mounted but hidden.
const show = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  const nav = await screen.findByRole('navigation', { name: 'Sections' });
  await user.click(within(nav).getByRole('button', { name }));
};

const createKit = async (user: ReturnType<typeof userEvent.setup>) => {
  await show(user, 'Full test kit');
  const card = await screen.findByRole('article', { name: 'Full test kit' });
  await user.click(within(card).getByRole('button', { name: 'Preview' }));
  await user.click(await within(card).findByRole('button', { name: 'Create' }));
  await within(card).findByRole('list', { name: 'Logins' });
  return card;
};

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(opsService.catalog).mockResolvedValue(STAGING);
  vi.mocked(opsService.invoke).mockImplementation(
    answer({ 'demo.create-kit': KIT, 'demo.delete-kit': { rescueId: RESCUE_ID } })
  );
});

afterEach(() => {
  // Toasts live in a module-level store: clear them so one test's never queue behind another's.
  toast.dismiss();
  vi.clearAllMocks();
});

describe('recipes', () => {
  it('lists the demo recipes that create something, for the environment the ops service is in', async () => {
    renderWithProviders(<App />);

    const recipes = await screen.findByRole('list', { name: 'Recipes' });
    expect(within(recipes).getByRole('button', { name: 'Full test kit' })).toBeInTheDocument();
    expect(within(recipes).getByRole('button', { name: 'Pets for a rescue' })).toBeInTheDocument();
    expect(within(recipes).queryByRole('button', { name: 'Delete kit' })).not.toBeInTheDocument();
    expect(within(recipes).queryByRole('button', { name: 'Get' })).not.toBeInTheDocument();
    expect(screen.getByText('staging')).toBeInTheDocument();
  });

  it('opens on the quick start and shows only the section chosen in the sidebar', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);

    expect(await screen.findByRole('heading', { name: 'Quick start' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Sections' });
    expect(within(nav).getByRole('button', { name: 'Quick start' })).toHaveAttribute(
      'aria-current',
      'true'
    );
    expect(screen.queryByRole('article', { name: 'Full test kit' })).not.toBeInTheDocument();

    await show(user, 'Full test kit');

    expect(screen.getByRole('article', { name: 'Full test kit' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Quick start' })).not.toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Pets for a rescue' })).not.toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: 'Full test kit' })).toHaveAttribute(
      'aria-current',
      'true'
    );
  });

  it("keeps a recipe's logins on screen after switching to another section and back", async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);
    await createKit(user);

    await show(user, 'Pets for a rescue');
    await show(user, 'Full test kit');

    const card = screen.getByRole('article', { name: 'Full test kit' });
    expect(within(card).getByText('pw-owner')).toBeInTheDocument();
  });

  it('links to the staging inbox, since staging sends no real email', async () => {
    renderWithProviders(<App />);

    expect(await screen.findByRole('link', { name: 'staging inbox' })).toHaveAttribute(
      'href',
      'https://staging-mail.adoptdontshop.app'
    );
  });

  it('says so when the environment has no recipes', async () => {
    vi.mocked(opsService.catalog).mockResolvedValue(catalog('prod', [command('get')]));
    renderWithProviders(<App />);

    expect(await screen.findByText(/offers no demo recipes on prod/)).toBeInTheDocument();
  });

  it('explains how to start the ops service when it cannot be reached', async () => {
    vi.mocked(opsService.catalog).mockRejectedValue(new Error('HTTP 502: Bad Gateway'));
    renderWithProviders(<App />);

    expect(await screen.findByText('Cannot reach the ops service')).toBeInTheDocument();
    expect(screen.getByText(/HTTP 502: Bad Gateway/)).toBeInTheDocument();
  });
});

describe('explaining each recipe', () => {
  it('says what a recipe creates, what it needs and when to use it', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);
    await show(user, 'Pets for a rescue');

    const card = await screen.findByRole('article', { name: 'Pets for a rescue' });
    expect(within(card).getByText(/search, filters, matching/)).toBeInTheDocument();
    expect(within(card).getByText(/Available pets tagged "demo"/)).toBeInTheDocument();
    expect(within(card).getByText(/A verified rescue made here/)).toBeInTheDocument();
    expect(within(card).getByText('demo.create-pets')).toBeInTheDocument();
  });

  it("falls back to the catalog's summary for a recipe it does not know", async () => {
    vi.mocked(opsService.catalog).mockResolvedValue(FULL);
    const user = userEvent.setup();
    renderWithProviders(<App />);
    await show(user, 'Create something new');

    const card = await screen.findByRole('article', { name: 'Create something new' });
    expect(within(card).getByText('Makes something new.')).toBeInTheDocument();
  });
});

describe('quick start', () => {
  beforeEach(() => {
    vi.mocked(opsService.catalog).mockResolvedValue(FULL);
    vi.mocked(opsService.invoke).mockImplementation(
      answer({ 'demo.create-rescue': RESCUE, 'demo.create-pets': { rescueId: RESCUE_ID } })
    );
  });

  it('generates a rescue in one click, with no preview, and shows its login', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);

    await user.click(await screen.findByRole('button', { name: 'Generate rescue' }));

    const result = await screen.findByRole('region', { name: 'Generate rescue result' });
    expect(within(result).getByText('pw-owner')).toBeInTheDocument();
    expect(invokeCalls()).toEqual([{ command: 'demo.create-rescue', args: {}, mode: 'run' }]);
    const created = screen.getByRole('region', { name: 'Created from this browser on dev' });
    expect(within(created).getByText('demo-owner@example.com')).toBeInTheDocument();
  });

  it('links to the created-logins panel once something has been created', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);

    await screen.findByRole('button', { name: 'Generate rescue' });
    expect(
      screen.queryByRole('link', { name: /jump to what you created/i })
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Generate rescue' }));

    expect(
      await screen.findByRole('link', { name: 'Jump to what you created (1)' })
    ).toHaveAttribute('href', '#created');
  });

  it('puts the short id first in the rescue option, where a narrow select keeps it visible', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);

    await user.click(await screen.findByRole('button', { name: 'Generate rescue' }));
    await show(user, 'Pets for a rescue');

    const card = screen.getByRole('article', { name: 'Pets for a rescue' });
    await waitFor(() =>
      expect(within(card).getByRole('combobox', { name: 'Rescue id' })).toHaveTextContent(
        new RegExp(`^${RESCUE_ID.slice(0, 8)} ·`)
      )
    );
  });

  it('offers only the presets the ops service has', async () => {
    renderWithProviders(<App />);

    await screen.findByRole('button', { name: 'Generate rescue' });
    expect(screen.queryByRole('button', { name: 'Generate adopter' })).not.toBeInTheDocument();
  });

  it('adds pets to the latest rescue, once there is one', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);

    const addPets = await screen.findByRole('button', { name: 'Add pets' });
    expect(addPets).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Generate rescue' }));
    await waitFor(() => expect(addPets).toBeEnabled());
    await user.click(addPets);

    await waitFor(() =>
      expect(invokeCalls()).toContainEqual({
        command: 'demo.create-pets',
        args: { rescueId: RESCUE_ID },
        mode: 'run',
      })
    );
  });

  it("fills a recipe's rescue id with the latest rescue", async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);

    await user.click(await screen.findByRole('button', { name: 'Generate rescue' }));
    await show(user, 'Pets for a rescue');

    const card = screen.getByRole('article', { name: 'Pets for a rescue' });
    await waitFor(() =>
      expect(within(card).getByRole('combobox', { name: 'Rescue id' })).toHaveTextContent(
        RESCUE_ID.slice(0, 8)
      )
    );
  });
});

describe('choosing a rescue and a pet', () => {
  const OLDER_RESCUE_ID = '55555555-5555-4555-8555-555555555555';
  const PET_ID = '66666666-6666-4666-8666-666666666666';
  const OTHER_PET_ID = '77777777-7777-4777-8777-777777777777';

  const PETS_LIST = command('list', {
    id: 'pets.list',
    group: 'pets',
    kind: 'read',
    fields: [{ name: 'rescueIdFilter', type: 'string', required: false, description: 'Rescue' }],
  });
  const APPLICATION = command('create-application', {
    fields: [
      { name: 'rescueId', type: 'id', required: true, description: 'The rescue' },
      { name: 'petId', type: 'id', required: false, description: 'The pet' },
    ],
  });
  const WITH_LIST = catalog('dev', [command('create-rescue'), APPLICATION, PETS_LIST]);
  const WITHOUT_LIST = catalog('dev', [command('create-rescue'), APPLICATION]);

  const PETS = {
    pets: [
      { petId: PET_ID, name: 'Biscuit' },
      { petId: OTHER_PET_ID, name: 'Mochi' },
    ],
  };

  // Each generated rescue gets the next id, so the list holds two distinct rescues.
  const makeRescues = async (
    user: ReturnType<typeof userEvent.setup>,
    { refusePets = false }: { refusePets?: boolean } = {}
  ) => {
    const ids = [OLDER_RESCUE_ID, RESCUE_ID];
    vi.mocked(opsService.invoke).mockImplementation(async request => {
      if (request.command === 'pets.list' && refusePets) {
        throw new Error('pets.list refused');
      }
      return request.command === 'pets.list'
        ? { command: request.command, mode: request.mode, result: PETS }
        : {
            command: request.command,
            mode: request.mode,
            result:
              request.command === 'demo.create-rescue'
                ? { ...RESCUE, rescueId: ids.shift() ?? RESCUE_ID }
                : { applicationId: 'a-1' },
          };
    });
    const generate = await screen.findByRole('button', { name: 'Generate rescue' });
    const created = screen.getByRole('region', { name: 'Created from this browser on dev' });
    await user.click(generate);
    await waitFor(() => expect(within(created).getAllByText('Generate rescue')).toHaveLength(1));
    await user.click(generate);
    await waitFor(() => expect(within(created).getAllByText('Generate rescue')).toHaveLength(2));
    await show(user, 'Application');
    const card = screen.getByRole('article', { name: 'Application' });
    await waitFor(() =>
      expect(within(card).getByRole('combobox', { name: 'Rescue id' })).toHaveTextContent(
        RESCUE_ID.slice(0, 8)
      )
    );
    return card;
  };

  const choose = async (
    user: ReturnType<typeof userEvent.setup>,
    card: HTMLElement,
    field: string,
    option: string | RegExp
  ) => {
    await user.click(within(card).getByRole('combobox', { name: field }));
    await user.click(await screen.findByRole('option', { name: option }));
  };

  const previewArgs = async (user: ReturnType<typeof userEvent.setup>, card: HTMLElement) => {
    await user.click(within(card).getByRole('button', { name: 'Preview' }));
    await waitFor(() =>
      expect(invokeCalls().some(request => request.command === 'demo.create-application')).toBe(
        true
      )
    );
    return invokeCalls().find(request => request.command === 'demo.create-application')?.args;
  };

  beforeEach(() => {
    vi.mocked(opsService.catalog).mockResolvedValue(WITH_LIST);
  });

  it('defaults to the latest rescue and lets you pick an earlier one, labelled with its short id', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);
    const card = await makeRescues(user);

    const select = within(card).getByRole('combobox', { name: 'Rescue id' });
    expect(select).toHaveTextContent(RESCUE_ID.slice(0, 8));

    await choose(user, card, 'Rescue id', new RegExp(OLDER_RESCUE_ID.slice(0, 8)));

    expect(await previewArgs(user, card)).toEqual({ rescueId: OLDER_RESCUE_ID });
  });

  it('takes any other rescue id through Enter an id', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);
    const card = await makeRescues(user);

    await choose(user, card, 'Rescue id', 'Enter an id…');
    await user.type(within(card).getByLabelText(/Rescue id/), 'nope');
    await user.click(within(card).getByRole('button', { name: 'Preview' }));

    expect(await within(card).findByText('Must be a UUID')).toBeInTheDocument();
  });

  it("offers the chosen rescue's pets by name, and sends the one picked", async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);
    const card = await makeRescues(user);

    await waitFor(() =>
      expect(within(card).getByRole('combobox', { name: 'Pet id' })).toBeInTheDocument()
    );
    expect(invokeCalls()).toContainEqual({
      command: 'pets.list',
      args: { rescueIdFilter: RESCUE_ID },
      mode: 'run',
    });
    await choose(user, card, 'Pet id', 'Mochi');

    expect(await previewArgs(user, card)).toEqual({ rescueId: RESCUE_ID, petId: OTHER_PET_ID });
  });

  it('sends no pet when Any pet is chosen', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);
    const card = await makeRescues(user);

    await waitFor(() =>
      expect(within(card).getByRole('combobox', { name: 'Pet id' })).toBeInTheDocument()
    );
    await choose(user, card, 'Pet id', 'Biscuit');
    await choose(user, card, 'Pet id', 'Any pet');

    expect(await previewArgs(user, card)).toEqual({ rescueId: RESCUE_ID });
  });

  it('keeps a plain pet id input when the ops service offers no pet list', async () => {
    vi.mocked(opsService.catalog).mockResolvedValue(WITHOUT_LIST);
    const user = userEvent.setup();
    renderWithProviders(<App />);
    const card = await makeRescues(user);

    expect(within(card).getByRole('textbox', { name: /Pet id/ })).toBeInTheDocument();
    expect(invokeCalls().some(request => request.command === 'pets.list')).toBe(false);
  });

  it('keeps a plain pet id input when the pet list is refused', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);
    const card = await makeRescues(user, { refusePets: true });

    await waitFor(() =>
      expect(invokeCalls().filter(request => request.command === 'pets.list')).not.toHaveLength(0)
    );
    expect(within(card).getByRole('textbox', { name: /Pet id/ })).toBeInTheDocument();
  });

  it('keeps a plain rescue id input when this browser has made no rescue', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);
    await show(user, 'Application');

    const card = await screen.findByRole('article', { name: 'Application' });
    expect(within(card).getByRole('textbox', { name: /Rescue id/ })).toBeInTheDocument();
  });
});

describe('scenarios', () => {
  const WITH_APPLICATIONS = catalog('dev', [
    command('create-rescue'),
    command('create-application'),
  ]);
  const APPLICATION = {
    applicationId: 'app-1',
    adopterUserId: 'u-adopter',
    adopterEmail: 'demo-adopter@example.com',
    adopterPassword: 'pw-adopter',
  };

  beforeEach(() => {
    vi.mocked(opsService.catalog).mockResolvedValue(WITH_APPLICATIONS);
    vi.mocked(opsService.invoke).mockImplementation(
      answer({ 'demo.create-rescue': RESCUE, 'demo.create-application': APPLICATION })
    );
  });

  it('offers a scenario only when the ops service has every recipe it uses', async () => {
    vi.mocked(opsService.catalog).mockResolvedValue(FULL);
    renderWithProviders(<App />);

    await screen.findByRole('button', { name: 'Generate rescue' });
    expect(screen.queryByRole('heading', { name: 'Scenarios' })).not.toBeInTheDocument();
  });

  it('runs the recipes in order, feeding the rescue into each application', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);

    await show(user, 'Scenarios');
    await user.click(screen.getByRole('button', { name: 'Adopter with applications' }));

    await screen.findByRole('region', { name: 'Adopter with applications logins' });
    expect(invokeCalls()).toEqual([
      { command: 'demo.create-rescue', args: { petCount: 3 }, mode: 'run' },
      ...['submitted', 'under_review', 'approved'].map(stage => ({
        command: 'demo.create-application',
        args: { rescueId: RESCUE_ID, stage },
        mode: 'run',
      })),
    ]);
  });

  it('shows the logins from every step and records each step for removal', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);

    await show(user, 'Scenarios');
    await user.click(screen.getByRole('button', { name: 'Adopter with applications' }));

    const logins = await screen.findByRole('region', { name: 'Adopter with applications logins' });
    expect(within(logins).getByText('pw-owner')).toBeInTheDocument();
    expect(within(logins).getAllByText('pw-adopter')).toHaveLength(3);
    const created = screen.getByRole('region', { name: 'Created from this browser on dev' });
    expect(within(created).getAllByText(/Adopter with applications: /)).toHaveLength(4);
  });

  it('shows which step of how many is running', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    vi.mocked(opsService.invoke).mockImplementation(async request => {
      await held;
      return answer({ 'demo.create-rescue': RESCUE, 'demo.create-application': APPLICATION })(
        request
      );
    });
    const user = userEvent.setup();
    renderWithProviders(<App />);

    await show(user, 'Scenarios');
    await user.click(screen.getByRole('button', { name: 'Adopter with applications' }));

    expect(
      await screen.findByText(/Adopter with applications: step 1 of 4, demo.create-rescue/)
    ).toBeInTheDocument();
    release();
    await screen.findByRole('region', { name: 'Adopter with applications logins' });
  });

  it('stops at the first failure, shows the ops error and keeps the steps already made', async () => {
    vi.mocked(opsService.invoke).mockImplementation(async request => {
      if (request.args.stage === 'under_review') {
        throw new Error('Rescue has no available pet');
      }
      return answer({ 'demo.create-rescue': RESCUE, 'demo.create-application': APPLICATION })(
        request
      );
    });
    const user = userEvent.setup();
    renderWithProviders(<App />);

    await show(user, 'Scenarios');
    await user.click(screen.getByRole('button', { name: 'Adopter with applications' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('stopped at step 3 of 4');
    expect(alert).toHaveTextContent('Rescue has no available pet');
    expect(invokeCalls()).toHaveLength(3);
    const created = screen.getByRole('region', { name: 'Created from this browser on dev' });
    expect(within(created).getAllByText(/Adopter with applications: /)).toHaveLength(2);
  });
});

describe('creating', () => {
  it('previews first, shows the warnings, and creates only when asked', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);
    await show(user, 'Full test kit');

    const card = await screen.findByRole('article', { name: 'Full test kit' });
    await user.click(within(card).getByRole('button', { name: 'Preview' }));

    expect(await within(card).findByText('Creates real rows.')).toBeInTheDocument();
    expect(invokeCalls()).toEqual([{ command: 'demo.create-kit', args: {}, mode: 'preview' }]);

    await user.click(within(card).getByRole('button', { name: 'Create' }));

    await waitFor(() =>
      expect(invokeCalls()).toContainEqual({ command: 'demo.create-kit', args: {}, mode: 'run' })
    );
  });

  it('shows every login the recipe made, with its password', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);

    const card = await createKit(user);
    const logins = within(card).getByRole('list', { name: 'Logins' });

    expect(within(logins).getAllByRole('listitem')).toHaveLength(4);
    expect(within(logins).getByText('demo-owner@example.com')).toBeInTheDocument();
    expect(within(logins).getByText('pw-owner')).toBeInTheDocument();
    expect(within(card).getByText(RESCUE_ID)).toBeInTheDocument();
  });

  it('copies every login at once as one line each', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);

    const card = await createKit(user);
    await user.click(within(card).getByRole('button', { name: 'Copy all logins' }));

    await waitFor(async () =>
      expect(await navigator.clipboard.readText()).toBe(
        [
          'Adopter (client app): demo-adopter@example.com / pw-adopter',
          'Rescue owner (rescue app): demo-owner@example.com / pw-owner',
          'Admin (admin app): demo-admin@example.com / pw-admin',
          'Moderator (admin app): demo-moderator@example.com / pw-moderator',
        ].join('\n')
      )
    );
  });

  it('offers no copy-all button when the recipe made a single login', async () => {
    vi.mocked(opsService.invoke).mockImplementation(
      answer({
        'demo.create-kit': {
          adopterEmail: 'demo-adopter@example.com',
          adopterPassword: 'pw-adopter',
        },
      })
    );
    const user = userEvent.setup();
    renderWithProviders(<App />);

    const card = await createKit(user);

    const logins = within(card).getByRole('list', { name: 'Logins' });
    expect(within(logins).getAllByRole('listitem')).toHaveLength(1);
    expect(within(card).queryByRole('button', { name: 'Copy all logins' })).not.toBeInTheDocument();
  });

  it('checks the fields before asking the ops service', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);
    await show(user, 'Pets for a rescue');

    const card = await screen.findByRole('article', { name: 'Pets for a rescue' });
    await user.click(within(card).getByRole('button', { name: 'Preview' }));
    expect(await within(card).findByText('Required')).toBeInTheDocument();

    await user.type(within(card).getByLabelText(/Rescue id/), 'nope');
    await user.click(within(card).getByRole('button', { name: 'Preview' }));
    expect(await within(card).findByText('Must be a UUID')).toBeInTheDocument();
    expect(opsService.invoke).not.toHaveBeenCalled();

    await user.clear(within(card).getByLabelText(/Rescue id/));
    await user.type(within(card).getByLabelText(/Rescue id/), RESCUE_ID);
    await user.click(within(card).getByRole('button', { name: 'Preview' }));
    await waitFor(() =>
      expect(invokeCalls()).toEqual([
        { command: 'demo.create-pets', args: { rescueId: RESCUE_ID }, mode: 'preview' },
      ])
    );
  });

  it("shows the ops service's reason when it refuses", async () => {
    vi.mocked(opsService.invoke).mockRejectedValue(new Error('rescue is not verified'));
    const user = userEvent.setup();
    renderWithProviders(<App />);
    await show(user, 'Full test kit');

    const card = await screen.findByRole('article', { name: 'Full test kit' });
    await user.click(within(card).getByRole('button', { name: 'Preview' }));

    expect(await within(card).findByText('rescue is not verified')).toBeInTheDocument();
  });
});

describe('signing in', () => {
  const openTab = () => {
    const tab = { location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    return tab;
  };

  it('signs in as the account and opens the app it belongs to', async () => {
    vi.mocked(signInService.signIn).mockResolvedValue();
    const tab = openTab();
    const user = userEvent.setup();
    renderWithProviders(<App />);

    const card = await createKit(user);
    await user.click(within(card).getByRole('button', { name: 'Sign in to the rescue app' }));

    expect(signInService.signIn).toHaveBeenCalledWith('demo-owner@example.com', 'pw-owner');
    await waitFor(() => expect(tab.location.href).toBe('http://localhost:3002/'));
  });

  it('closes the tab it opened when the sign-in fails', async () => {
    vi.mocked(signInService.signIn).mockRejectedValue(new Error('Invalid credentials'));
    const tab = openTab();
    const user = userEvent.setup();
    renderWithProviders(<App />);

    const card = await createKit(user);
    await user.click(within(card).getByRole('button', { name: 'Sign in to the client app' }));

    await waitFor(() => expect(tab.close).toHaveBeenCalled());
    expect(tab.location.href).toBe('');
  });
});

describe('cleaning up', () => {
  it('lists what this browser created and removes it with the matching delete command', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);

    await createKit(user);
    const created = screen.getByRole('region', { name: 'Created from this browser on staging' });
    expect(within(created).getByText('demo-admin@example.com')).toBeInTheDocument();

    await user.click(within(created).getByRole('button', { name: 'Remove' }));

    await waitFor(() =>
      expect(invokeCalls()).toContainEqual({
        command: 'demo.delete-kit',
        args: { rescueId: RESCUE_ID, userIds: 'u-adopter,u-admin,u-moderator' },
        mode: 'run',
      })
    );
    expect(await within(created).findByText('Nothing yet.')).toBeInTheDocument();
  });

  it('remembers what was created after a reload, and signs in to it again in one click', async () => {
    vi.mocked(signInService.signIn).mockResolvedValue();
    vi.spyOn(window, 'open').mockReturnValue(null);
    const user = userEvent.setup();
    const first = renderWithProviders(<App />);
    await createKit(user);
    first.unmount();

    renderWithProviders(<App />);
    const created = await screen.findByRole('region', {
      name: 'Created from this browser on staging',
    });
    await user.click(
      await within(created).findByRole('button', {
        name: 'Sign in as demo-owner@example.com to the rescue app',
      })
    );

    expect(signInService.signIn).toHaveBeenCalledWith('demo-owner@example.com', 'pw-owner');
  });

  it('still lists records saved before passwords were kept, with no sign-in for them', async () => {
    window.localStorage.setItem(
      'ads-dev:created:staging',
      JSON.stringify([
        {
          id: 'old',
          label: 'Old kit',
          createdAt: '2026-01-01T10:00:00.000Z',
          emails: ['demo-old@example.com'],
          cleanup: null,
        },
      ])
    );
    renderWithProviders(<App />);

    const created = await screen.findByRole('region', {
      name: 'Created from this browser on staging',
    });
    expect(within(created).getByText('demo-old@example.com')).toBeInTheDocument();
    expect(within(created).queryByRole('button', { name: /Sign in/ })).not.toBeInTheDocument();
  });

  it('keeps the record when the delete command fails', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);
    await createKit(user);
    vi.mocked(opsService.invoke).mockRejectedValue(new Error('not a demo rescue'));

    const created = screen.getByRole('region', { name: 'Created from this browser on staging' });
    await user.click(within(created).getByRole('button', { name: 'Remove' }));

    await waitFor(() =>
      expect(within(created).getByRole('button', { name: 'Remove' })).toBeEnabled()
    );
    expect(within(created).getByText('demo-admin@example.com')).toBeInTheDocument();
  });

  describe('removing everything', () => {
    const seed = (records: { id: string; label: string; rescueId: string | null }[]) =>
      window.localStorage.setItem(
        'ads-dev:created:staging',
        JSON.stringify(
          records.map(({ id, label, rescueId }) => ({
            id,
            label,
            createdAt: '2026-01-01T10:00:00.000Z',
            emails: [],
            cleanup:
              rescueId === null
                ? null
                : { command: 'demo.delete-kit', args: { rescueId, userIds: 'u-1' } },
          }))
        )
      );

    const renderCreated = async () => {
      renderWithProviders(
        <>
          <App />
          <Toaster />
        </>
      );
      return screen.findByRole('region', { name: 'Created from this browser on staging' });
    };

    it('is offered only when there are two or more records', async () => {
      seed([{ id: 'a', label: 'Kit A', rescueId: 'r-a' }]);
      const created = await renderCreated();

      expect(within(created).getByText('Kit A')).toBeInTheDocument();
      expect(
        within(created).queryByRole('button', { name: 'Remove everything' })
      ).not.toBeInTheDocument();
    });

    it('removes nothing until it is confirmed', async () => {
      const user = userEvent.setup();
      seed([
        { id: 'a', label: 'Kit A', rescueId: 'r-a' },
        { id: 'b', label: 'Kit B', rescueId: 'r-b' },
      ]);
      const created = await renderCreated();

      await user.click(within(created).getByRole('button', { name: 'Remove everything' }));
      await user.click(await screen.findByRole('button', { name: 'Cancel' }));

      expect(invokeCalls()).toEqual([]);
      expect(within(created).getByText('Kit A')).toBeInTheDocument();
    });

    it('removes records one at a time, newest first, forgetting those with no cleanup', async () => {
      const user = userEvent.setup();
      seed([
        { id: 'new', label: 'Kit new', rescueId: 'r-new' },
        { id: 'mid', label: 'Pets mid', rescueId: null },
        { id: 'old', label: 'Kit old', rescueId: 'r-old' },
      ]);
      const created = await renderCreated();

      await user.click(within(created).getByRole('button', { name: 'Remove everything' }));
      await user.click(await screen.findByRole('button', { name: 'Remove all' }));

      expect(await within(created).findByText('Nothing yet.')).toBeInTheDocument();
      expect(invokeCalls().map(request => request.args.rescueId)).toEqual(['r-new', 'r-old']);
      expect(await screen.findByText('Removed 3, 0 failed')).toBeInTheDocument();
    });

    it('keeps the records that fail and reports them', async () => {
      const user = userEvent.setup();
      seed([
        { id: 'a', label: 'Kit A', rescueId: 'r-a' },
        { id: 'b', label: 'Kit B', rescueId: 'r-b' },
        { id: 'c', label: 'Kit C', rescueId: 'r-c' },
      ]);
      const deleted = answer({ 'demo.delete-kit': {} });
      vi.mocked(opsService.invoke).mockImplementation(async request => {
        if (request.args.rescueId === 'r-b') {
          throw new Error('not a demo rescue');
        }
        return deleted(request);
      });
      const created = await renderCreated();

      await user.click(within(created).getByRole('button', { name: 'Remove everything' }));
      await user.click(await screen.findByRole('button', { name: 'Remove all' }));

      expect(await screen.findByText('Removed 2, 1 failed')).toBeInTheDocument();
      expect(within(created).getByText('Kit B')).toBeInTheDocument();
      expect(within(created).queryByText('Kit A')).not.toBeInTheDocument();
      expect(within(created).queryByText('Kit C')).not.toBeInTheDocument();
    });

    it('disables the individual Remove buttons while it runs', async () => {
      const user = userEvent.setup();
      seed([
        { id: 'a', label: 'Kit A', rescueId: 'r-a' },
        { id: 'b', label: 'Kit B', rescueId: 'r-b' },
      ]);
      const deleted = answer({ 'demo.delete-kit': {} });
      let finish: () => void = () => undefined;
      vi.mocked(opsService.invoke).mockImplementation(
        request =>
          new Promise<InvokeResponse>(resolve => {
            finish = () => resolve(deleted(request));
          })
      );
      const created = await renderCreated();

      await user.click(within(created).getByRole('button', { name: 'Remove everything' }));
      await user.click(await screen.findByRole('button', { name: 'Remove all' }));

      await waitFor(() =>
        within(created)
          .getAllByRole('button', { name: 'Remove' })
          .forEach(button => expect(button).toBeDisabled())
      );
      finish();
      await waitFor(() => expect(invokeCalls()).toHaveLength(2));
      finish();
      expect(await within(created).findByText('Nothing yet.')).toBeInTheDocument();
    });
  });
});

describe('latest email', () => {
  const EMAIL_RESULT = {
    subject: 'Verify your email',
    links: ['https://staging.example.com/verify?token=abc&x=1', 'https://staging.example.com/help'],
    queuedAt: '2026-01-01T10:00:00.000Z',
  };

  const withEmail = (response: (request: InvokeRequest) => Promise<InvokeResponse>) => {
    vi.mocked(opsService.catalog).mockResolvedValue(WITH_EMAIL);
    vi.mocked(opsService.invoke).mockImplementation(request =>
      request.command === 'demo.latest-email'
        ? response(request)
        : answer({ 'demo.create-kit': KIT })(request)
    );
  };

  const emailFor = (address: string) => ({
    command: 'demo.latest-email',
    args: { toEmail: address },
    mode: 'run',
  });

  it('shows the links of the latest email queued for a login, opening in a new tab', async () => {
    const user = userEvent.setup();
    withEmail(
      async request =>
        ({ command: request.command, mode: 'run', result: EMAIL_RESULT }) satisfies InvokeResponse
    );
    renderWithProviders(<App />);
    const card = await createKit(user);

    await user.click(
      within(card).getByRole('button', { name: 'Latest email for demo-adopter@example.com' })
    );

    const link = await within(card).findByRole('link', {
      name: 'https://staging.example.com/verify?token=abc&x=1',
    });
    expect(link).toHaveAttribute('href', 'https://staging.example.com/verify?token=abc&x=1');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
    expect(within(card).getByText('Verify your email')).toBeInTheDocument();
    expect(invokeCalls()).toContainEqual(emailFor('demo-adopter@example.com'));
  });

  it('says so when no email has been queued for the address', async () => {
    const user = userEvent.setup();
    withEmail(async () => {
      throw new ApiError('no email has been queued for that address', 404);
    });
    renderWithProviders(<App />);
    const card = await createKit(user);

    await user.click(
      within(card).getByRole('button', { name: 'Latest email for demo-admin@example.com' })
    );

    expect(await within(card).findByText('No email queued for this address')).toBeInTheDocument();
  });

  it("shows the ops service's reason when it fails otherwise", async () => {
    const user = userEvent.setup();
    withEmail(async () => {
      throw new Error('queued emails can only be read where email delivery is switched off');
    });
    renderWithProviders(<App />);
    const card = await createKit(user);

    await user.click(
      within(card).getByRole('button', { name: 'Latest email for demo-admin@example.com' })
    );

    expect(await within(card).findByText(/email delivery is switched off/)).toBeInTheDocument();
  });

  it('can also be read from the created list', async () => {
    const user = userEvent.setup();
    withEmail(
      async request =>
        ({ command: request.command, mode: 'run', result: EMAIL_RESULT }) satisfies InvokeResponse
    );
    renderWithProviders(<App />);
    await createKit(user);

    const created = screen.getByRole('region', { name: 'Created from this browser on staging' });
    await user.click(
      within(created).getByRole('button', { name: 'Latest email for demo-moderator@example.com' })
    );

    expect(
      await within(created).findByRole('link', { name: 'https://staging.example.com/help' })
    ).toBeInTheDocument();
  });

  it('is not offered when the ops service has no such command', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);
    const card = await createKit(user);

    expect(within(card).queryByRole('button', { name: /Latest email/ })).not.toBeInTheDocument();
    const created = screen.getByRole('region', { name: 'Created from this browser on staging' });
    expect(within(created).queryByRole('button', { name: /Latest email/ })).not.toBeInTheDocument();
  });
});
