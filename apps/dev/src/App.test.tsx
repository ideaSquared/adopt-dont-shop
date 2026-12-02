import type { Catalog, Command, InvokeRequest, InvokeResponse } from '@ideasquared/ops';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

const createKit = async (user: ReturnType<typeof userEvent.setup>) => {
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
  vi.clearAllMocks();
});

describe('recipes', () => {
  it('lists the demo recipes that create something, for the environment the ops service is in', async () => {
    renderWithProviders(<App />);

    expect(await screen.findByRole('article', { name: 'Full test kit' })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Pets for a rescue' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Delete kit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Get' })).not.toBeInTheDocument();
    expect(screen.getByText('staging')).toBeInTheDocument();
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
    renderWithProviders(<App />);

    const card = await screen.findByRole('article', { name: 'Pets for a rescue' });
    expect(within(card).getByText(/search, filters, matching/)).toBeInTheDocument();
    expect(within(card).getByText(/Available pets tagged "demo"/)).toBeInTheDocument();
    expect(within(card).getByText(/A verified rescue made here/)).toBeInTheDocument();
    expect(within(card).getByText('demo.create-pets')).toBeInTheDocument();
  });

  it("falls back to the catalog's summary for a recipe it does not know", async () => {
    vi.mocked(opsService.catalog).mockResolvedValue(FULL);
    renderWithProviders(<App />);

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
    const card = await screen.findByRole('article', { name: 'Application' });
    const rescueSelect = () => within(card).getByRole('combobox', { name: 'Rescue id' });
    await user.click(generate);
    await waitFor(() => expect(rescueSelect()).toHaveTextContent(OLDER_RESCUE_ID.slice(0, 8)));
    await user.click(generate);
    await waitFor(() => expect(rescueSelect()).toHaveTextContent(RESCUE_ID.slice(0, 8)));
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
    renderWithProviders(<App />);

    const card = await screen.findByRole('article', { name: 'Application' });
    expect(within(card).getByRole('textbox', { name: /Rescue id/ })).toBeInTheDocument();
  });
});

describe('creating', () => {
  it('previews first, shows the warnings, and creates only when asked', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);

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

  it('checks the fields before asking the ops service', async () => {
    const user = userEvent.setup();
    renderWithProviders(<App />);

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

  it('remembers what was created after a reload, without the passwords', async () => {
    const user = userEvent.setup();
    const first = renderWithProviders(<App />);
    await createKit(user);
    first.unmount();

    expect(window.localStorage.getItem('ads-dev:created:staging')).not.toContain('pw-');

    renderWithProviders(<App />);
    const created = await screen.findByRole('region', {
      name: 'Created from this browser on staging',
    });
    expect(await within(created).findByText('demo-adopter@example.com')).toBeInTheDocument();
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
});
