import { describe, expect, it } from 'vitest';

import { createSession } from './seed-api-client.mjs';
import { createGenerator, remainingStatusHops } from './seed-generate.mjs';
import * as personas from './seed-personas.mjs';

const BASE = 'http://gateway.test';

// A fake gateway: `routes` maps "METHOD /path" (query string stripped) to a
// handler returning [status, body]. Every call is recorded.
const fakeGateway = routes => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const { pathname, search } = new URL(url);
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: pathname, search, body, headers: init.headers ?? {} });
    const handler =
      routes[`${method} ${pathname}`] ??
      (pathname === '/api/v1/csrf-token' ? () => [200, { csrfToken: 'csrf-1' }] : undefined);
    if (!handler) {
      throw new Error(`fake gateway: no route for ${method} ${pathname}`);
    }
    const [status, json, setCookies = []] = handler({ body, search });
    return new Response(json === undefined ? null : JSON.stringify(json), {
      status,
      headers: setCookies.map(c => ['set-cookie', c]),
    });
  };
  return { fetchImpl, calls };
};

// Each rescue's staff, as the admin Staff tab reads them: the personas flagged `admin` already are.
// `rescueIdOf` is how the surrounding test names its rescues.
const staffListRoutes = rescueIdOf =>
  Object.fromEntries(
    personas.RESCUES.map(rescue => [
      `GET /api/v1/rescues/${encodeURIComponent(rescueIdOf(rescue))}/staff`,
      () => [
        200,
        {
          data: personas.STAFF.filter(s => s.rescue === rescue.key).map(s => ({
            userId: `user-${s.email}`,
            email: s.email,
            isAdmin: !!s.admin,
          })),
        },
      ],
    ])
  );

// Routes for a stack where every persona already exists and is in its final
// state — what a second `pnpm db:seed` sees.
const fullySeededRoutes = () => ({
  'POST /api/v1/auth/login': () => [200, {}, ['accessToken=at; HttpOnly']],
  'GET /api/v1/admin/rescues': ({ search }) => {
    const name = new URLSearchParams(search).get('search');
    const { postcode, plan } = personas.RESCUES.find(r => r.name === name) ?? {};
    return [
      200,
      { data: [{ rescue_id: `rescue-${name}`, name, postcode, plan, status: 'verified' }] },
    ];
  },
  'GET /api/v1/pets': ({ search }) => {
    const name = new URLSearchParams(search).get('search');
    const pet = personas.PETS.find(p => p.name === name);
    return [
      200,
      { data: [{ pet_id: `pet-${name}`, name, status: pet.status, featured: !!pet.featured }] },
    ];
  },
  ...staffListRoutes(rescue => `rescue-${rescue.name}`),
  'POST /api/v1/pets/pet-Buddy/favorite': () => [409, { error: 'already favourited' }],
  'POST /api/v1/pets/pet-Luna/favorite': () => [409, { error: 'already favourited' }],
  'GET /api/v1/applications': () => [
    200,
    // The gateway reports an under-review application as status 'submitted'
    // with stage 'reviewing' (applications-view.ts STATUS_VIEW).
    {
      data: [
        { id: 'app-1', petId: 'pet-Luna', status: 'submitted', stage: 'reviewing', version: 3 },
      ],
    },
  ],
  'POST /api/v1/chats/enquiries': () => [200, { chat: { chatId: 'chat-1' } }],
  'GET /api/v1/chats/chat-1/messages': () => [200, { data: [{ messageId: 'm-1' }] }],
  ...Object.fromEntries(
    personas.HELP_ARTICLES.map(article => [
      `GET /api/v1/cms/content/slug/${article.slug}`,
      () => [
        200,
        { success: true, content: { contentId: `cms-${article.slug}`, status: 'published' } },
      ],
    ])
  ),
});

describe('remainingStatusHops', () => {
  it('walks a fresh (available) pet through the status machine to its seeded status', () => {
    expect(remainingStatusHops('available', 'available')).toEqual([]);
    expect(remainingStatusHops('available', 'pending')).toEqual(['pending']);
    expect(remainingStatusHops('available', 'adopted')).toEqual(['pending', 'adopted']);
    expect(remainingStatusHops('available', 'not_available')).toEqual(['not_available']);
  });

  it('resumes a pet a previous run left part-way along its path', () => {
    expect(remainingStatusHops('pending', 'adopted')).toEqual(['adopted']);
  });

  it('does nothing once the pet is already in its seeded status', () => {
    expect(remainingStatusHops('adopted', 'adopted')).toEqual([]);
  });

  it('returns null when the pet was moved off its path, so the seed leaves it alone', () => {
    expect(remainingStatusHops('not_available', 'adopted')).toBeNull();
  });

  it('rejects a seeded status it has no path to', () => {
    expect(() => remainingStatusHops('available', 'deceased')).toThrow(/no seed status path/);
  });
});

describe('createSession', () => {
  it('sends the CSRF double-submit header and the cookies the gateway set', async () => {
    const { fetchImpl, calls } = fakeGateway({
      'POST /api/v1/auth/login': () => [200, {}, ['accessToken=at-1; Path=/; HttpOnly']],
      'POST /api/v1/pets': () => [201, { data: {} }],
    });
    const session = createSession(BASE, fetchImpl);

    await session.post('/api/v1/auth/login', { email: 'a@b.c', password: 'x' });
    await session.post('/api/v1/pets', { name: 'Rex' });

    const create = calls.find(c => c.path === '/api/v1/pets');
    expect(create.headers['x-csrf-token']).toBe('csrf-1');
    expect(create.headers.cookie).toContain('accessToken=at-1');
  });

  it('throws with the status and body when a call fails', async () => {
    const { fetchImpl } = fakeGateway({
      'GET /api/v1/pets': () => [500, { error: 'internal_error' }],
    });
    const session = createSession(BASE, fetchImpl);

    await expect(session.get('/api/v1/pets')).rejects.toThrow(
      /GET \/api\/v1\/pets failed: 500 .*internal_error/
    );
  });
});

describe('createGenerator', () => {
  it('stops with a pointer to the SQL bootstrap when the super_admin cannot log in', async () => {
    const { fetchImpl } = fakeGateway({
      'POST /api/v1/auth/login': () => [401, { error: 'unauthenticated' }],
    });
    const generator = createGenerator({ baseUrl: BASE, password: 'pw', fetchImpl });

    await expect(generator.run(personas)).rejects.toThrow(/services\/auth `pnpm db:seed`/);
  });

  it('creates nothing when every persona already exists (a re-run is a no-op)', async () => {
    const { fetchImpl, calls } = fakeGateway(fullySeededRoutes());
    const generator = createGenerator({ baseUrl: BASE, password: 'pw', fetchImpl });

    const { petIds } = await generator.run(personas);

    expect(Object.keys(petIds)).toEqual(personas.PETS.map(p => p.name));
    const writes = calls
      .filter(c => c.method !== 'GET')
      .map(c => c.path)
      .filter(path => !path.endsWith('/favorite') && path !== '/api/v1/chats/enquiries');
    // Only logins: no account, rescue, pet, status, application or message writes.
    expect(new Set(writes)).toEqual(new Set(['/api/v1/auth/login']));
  });

  it('puts an existing rescue still on the free plan onto its seeded plan', async () => {
    const routes = {
      ...fullySeededRoutes(),
      'GET /api/v1/admin/rescues': ({ search }) => {
        const name = new URLSearchParams(search).get('search');
        const { key, postcode } = personas.RESCUES.find(r => r.name === name);
        return [
          200,
          {
            data: [
              { rescue_id: `rescue-${key}`, name, postcode, plan: 'free', status: 'verified' },
            ],
          },
        ];
      },
      ...Object.fromEntries(
        personas.RESCUES.map(r => [
          `PATCH /api/v1/admin/rescues/rescue-${r.key}/plan`,
          () => [200, {}],
        ])
      ),
      ...staffListRoutes(r => `rescue-${r.key}`),
    };
    const { fetchImpl, calls } = fakeGateway(routes);
    const generator = createGenerator({ baseUrl: BASE, password: 'pw', fetchImpl });

    await generator.run(personas);

    const patches = calls.filter(c => c.method === 'PATCH');
    expect(patches.map(c => [c.path, c.body])).toEqual(
      personas.RESCUES.map(r => [`/api/v1/admin/rescues/rescue-${r.key}/plan`, { plan: r.plan }])
    );
    expect(personas.RESCUES.map(r => r.plan)).not.toContain('free');
  });

  it('moves an existing rescue off a stale postcode so the rescue service re-geocodes it', async () => {
    const routes = {
      ...fullySeededRoutes(),
      'GET /api/v1/admin/rescues': ({ search }) => {
        const name = new URLSearchParams(search).get('search');
        const { key, plan } = personas.RESCUES.find(r => r.name === name);
        return [
          200,
          {
            data: [
              { rescue_id: `rescue-${key}`, name, postcode: 'M1 1AA', plan, status: 'verified' },
            ],
          },
        ];
      },
      ...Object.fromEntries(
        personas.RESCUES.map(r => [`PATCH /api/v1/rescue/rescue-${r.key}`, () => [200, {}]])
      ),
      ...staffListRoutes(r => `rescue-${r.key}`),
    };
    const { fetchImpl, calls } = fakeGateway(routes);
    const generator = createGenerator({ baseUrl: BASE, password: 'pw', fetchImpl });

    await generator.run(personas);

    const patches = calls.filter(c => c.method === 'PATCH');
    expect(patches.map(c => c.path)).toEqual(
      personas.RESCUES.map(r => `/api/v1/rescue/rescue-${r.key}`)
    );
    for (const [i, rescue] of personas.RESCUES.entries()) {
      expect(patches[i].body).toEqual({
        postcode: rescue.postcode,
        city: rescue.city,
        address: rescue.address,
      });
    }
  });

  it('flags a seeded featured pet that an earlier run left unfeatured', async () => {
    const routes = {
      ...fullySeededRoutes(),
      'GET /api/v1/pets': ({ search }) => {
        const name = new URLSearchParams(search).get('search');
        const pet = personas.PETS.find(p => p.name === name);
        return [
          200,
          { data: [{ pet_id: `pet-${name}`, name, status: pet.status, featured: false }] },
        ];
      },
      ...Object.fromEntries(
        personas.PETS.map(p => [`PATCH /api/v1/pets/pet-${p.name}`, () => [200, {}]])
      ),
    };
    const { fetchImpl, calls } = fakeGateway(routes);
    const generator = createGenerator({ baseUrl: BASE, password: 'pw', fetchImpl });

    await generator.run(personas);

    const featuredNames = personas.PETS.filter(p => p.featured).map(p => p.name);
    expect(featuredNames.length).toBeGreaterThan(0);
    const patches = calls.filter(c => c.method === 'PATCH' && c.path.startsWith('/api/v1/pets/'));
    expect(patches.map(c => c.path)).toEqual(featuredNames.map(n => `/api/v1/pets/pet-${n}`));
    expect(patches.every(c => c.body.featured === true)).toBe(true);
  });

  it('registers and verifies a missing adopter through the public sign-up flow', async () => {
    const created = new Set();
    const routes = {
      ...fullySeededRoutes(),
      'POST /api/v1/auth/login': ({ body }) =>
        body.email === 'emily.davis@yahoo.com' && !created.has(body.email)
          ? [401, { error: 'unauthenticated' }]
          : [200, {}, ['accessToken=at; HttpOnly']],
      'POST /api/v1/auth/register': () => [201, {}],
      'GET /api/v1/test/auth-token': () => [200, { verificationToken: 'verify-1' }],
      'POST /api/v1/auth/verify-email': ({ body }) => {
        created.add('emily.davis@yahoo.com');
        return [200, { verified: body.verificationToken === 'verify-1' }];
      },
    };
    const { fetchImpl, calls } = fakeGateway(routes);
    const generator = createGenerator({ baseUrl: BASE, password: 'pw', fetchImpl });

    await generator.run(personas);

    const register = calls.find(c => c.path === '/api/v1/auth/register');
    expect(register.body).toMatchObject({
      email: 'emily.davis@yahoo.com',
      password: 'pw',
      termsAccepted: true,
      privacyPolicyAccepted: true,
    });
    const verify = calls.find(c => c.path === '/api/v1/auth/verify-email');
    expect(verify.body).toEqual({ verificationToken: 'verify-1' });
  });

  it('creates a missing pet as its rescue staff and walks it to its seeded status', async () => {
    const routes = {
      ...fullySeededRoutes(),
      'GET /api/v1/pets': ({ search }) => {
        const name = new URLSearchParams(search).get('search');
        if (name === 'Max') {
          return [200, { data: [] }];
        }
        const pet = personas.PETS.find(p => p.name === name);
        return [
          200,
          { data: [{ pet_id: `pet-${name}`, name, status: pet.status, featured: !!pet.featured }] },
        ];
      },
      'POST /api/v1/pets': () => [201, { data: { pet_id: 'pet-Max', status: 'available' } }],
      'POST /api/v1/pets/pet-Max/status': () => [200, {}],
    };
    const { fetchImpl, calls } = fakeGateway(routes);
    const generator = createGenerator({ baseUrl: BASE, password: 'pw', fetchImpl });

    await generator.run(personas);

    const create = calls.find(c => c.method === 'POST' && c.path === '/api/v1/pets');
    expect(create.body).toMatchObject({
      name: 'Max',
      rescue_id: 'rescue-Paws Rescue',
      type: 'dog',
      breed: 'Jack Russell Terrier',
    });
    const hops = calls.filter(c => c.path === '/api/v1/pets/pet-Max/status').map(c => c.body);
    expect(hops.map(h => h.toStatus)).toEqual(['pending', 'adopted']);
  });

  it('sends each seeded pet its breed by name, as the rescue app does', async () => {
    const routes = {
      ...fullySeededRoutes(),
      'GET /api/v1/pets': () => [200, { data: [] }],
      'POST /api/v1/pets': ({ body }) => [
        201,
        { data: { pet_id: `pet-${body.name}`, status: 'available' } },
      ],
      ...Object.fromEntries(
        personas.PETS.map(p => [`POST /api/v1/pets/pet-${p.name}/status`, () => [200, {}]])
      ),
      ...Object.fromEntries(
        personas.PETS.map(p => [`PATCH /api/v1/pets/pet-${p.name}`, () => [200, {}]])
      ),
    };
    const { fetchImpl, calls } = fakeGateway(routes);
    const generator = createGenerator({ baseUrl: BASE, password: 'pw', fetchImpl });

    await generator.run(personas);

    const breeds = calls
      .filter(c => c.method === 'POST' && c.path === '/api/v1/pets')
      .map(c => [c.body.name, c.body.breed]);
    expect(breeds).toEqual([
      ['Buddy', 'Labrador Retriever'],
      ['Luna', 'Domestic Shorthair'],
      ['Max', 'Jack Russell Terrier'],
      ['Bella', 'Staffordshire Bull Terrier'],
    ]);
  });

  it('starts the review of a freshly submitted application as the rescue reviewer', async () => {
    const routes = {
      ...fullySeededRoutes(),
      'GET /api/v1/applications': () => [200, { data: [] }],
      'POST /api/v1/applications': ({ body }) => [
        201,
        {
          data: {
            id: 'app-9',
            petId: body.petId,
            status: 'submitted',
            stage: 'pending',
            version: 2,
          },
        },
      ],
      'POST /api/v1/applications/app-9/review': () => [200, {}],
    };
    const { fetchImpl, calls } = fakeGateway(routes);
    const generator = createGenerator({ baseUrl: BASE, password: 'pw', fetchImpl });

    await generator.run(personas);

    const submit = calls.find(c => c.method === 'POST' && c.path === '/api/v1/applications');
    expect(submit.body).toEqual({ petId: 'pet-Luna' });
    const review = calls.find(c => c.path === '/api/v1/applications/app-9/review');
    expect(review.body).toEqual({ expectedVersion: 2 });
  });
});

describe('help articles', () => {
  it('creates each missing behaviour support article as a help article and publishes it', async () => {
    const routes = {
      ...fullySeededRoutes(),
      ...Object.fromEntries(
        personas.HELP_ARTICLES.map(article => [
          `GET /api/v1/cms/content/slug/${article.slug}`,
          () => [404, { success: false, error: 'not found' }],
        ])
      ),
      'POST /api/v1/cms/content': ({ body }) => [
        201,
        { success: true, content: { contentId: `cms-${body.slug}`, status: 'draft' } },
      ],
      ...Object.fromEntries(
        personas.HELP_ARTICLES.map(article => [
          `POST /api/v1/cms/content/cms-${article.slug}/publish`,
          () => [200, { success: true, content: { contentId: `cms-${article.slug}` } }],
        ])
      ),
    };
    const { fetchImpl, calls } = fakeGateway(routes);
    const generator = createGenerator({ baseUrl: BASE, password: 'pw', fetchImpl });

    await generator.run(personas);

    const created = calls.filter(c => c.method === 'POST' && c.path === '/api/v1/cms/content');
    expect(created.map(c => c.body.slug)).toEqual(personas.HELP_ARTICLES.map(a => a.slug));
    created.forEach(c => {
      expect(c.body.contentType).toBe('help_article');
      expect(c.body.metaKeywords).toEqual(['behaviour-support']);
    });
    const published = calls.filter(c => c.path.endsWith('/publish')).map(c => c.path);
    expect(published).toEqual(
      personas.HELP_ARTICLES.map(a => `/api/v1/cms/content/cms-${a.slug}/publish`)
    );
  });

  it('uses the slugs the client check-in page links to', () => {
    expect(personas.HELP_ARTICLES.map(a => a.slug)).toEqual([
      'behaviour-support-settling-in',
      'behaviour-support-home-alone',
      'behaviour-support-house-training',
    ]);
  });
});

describe('rescue admins', () => {
  const adminPersonas = personas.STAFF.filter(s => s.admin);
  const rescueIdOf = key => `rescue-${personas.RESCUES.find(r => r.key === key).name}`;
  const staffPath = key => `/api/v1/rescues/${encodeURIComponent(rescueIdOf(key))}/staff`;

  it('makes the first staff persona of each rescue its admin, the others plain staff', () => {
    expect(adminPersonas.map(s => s.email)).toEqual([
      'rescue.manager@pawsrescue.dev',
      'maria@happytailsrescue.dev',
    ]);
    for (const rescue of personas.RESCUES) {
      expect(adminPersonas.filter(s => s.rescue === rescue.key)).toHaveLength(1);
    }
    expect(personas.STAFF.find(s => s.email === 'sarah.johnson@pawsrescue.dev').admin).toBeFalsy();
  });

  it('leaves a rescue alone when its admin persona is already an admin', async () => {
    const { fetchImpl, calls } = fakeGateway(fullySeededRoutes());
    const generator = createGenerator({ baseUrl: BASE, password: 'pw', fetchImpl });

    await generator.run(personas);

    expect(calls.filter(c => c.path.endsWith('/admin'))).toEqual([]);
  });

  it('promotes an admin persona who is not yet an admin, as the super admin', async () => {
    const routes = {
      ...fullySeededRoutes(),
      [`GET ${staffPath('paws')}`]: () => [
        200,
        {
          data: [
            { userId: 'user-manager', email: 'rescue.manager@pawsrescue.dev', isAdmin: false },
            { userId: 'user-sarah', email: 'sarah.johnson@pawsrescue.dev', isAdmin: true },
          ],
        },
      ],
      [`PATCH ${staffPath('paws')}/user-manager/admin`]: () => [200, { success: true }],
    };
    const { fetchImpl, calls } = fakeGateway(routes);
    const generator = createGenerator({ baseUrl: BASE, password: 'pw', fetchImpl });

    await generator.run(personas);

    const promotions = calls.filter(c => c.method === 'PATCH' && c.path.endsWith('/admin'));
    expect(promotions.map(c => [c.path, c.body])).toEqual([
      [`${staffPath('paws')}/user-manager/admin`, { isAdmin: true }],
    ]);
  });

  it('does not demote or promote anyone who is not flagged as an admin persona', async () => {
    const routes = {
      ...fullySeededRoutes(),
      [`GET ${staffPath('paws')}`]: () => [
        200,
        {
          data: [
            { userId: 'user-manager', email: 'rescue.manager@pawsrescue.dev', isAdmin: true },
            { userId: 'user-sarah', email: 'sarah.johnson@pawsrescue.dev', isAdmin: false },
          ],
        },
      ],
    };
    const { fetchImpl, calls } = fakeGateway(routes);
    const generator = createGenerator({ baseUrl: BASE, password: 'pw', fetchImpl });

    await generator.run(personas);

    expect(calls.filter(c => c.path.endsWith('/admin'))).toEqual([]);
  });
});

describe('seed persona contract', () => {
  it('creates exactly the accounts the dev login panel offers', async () => {
    const { seededDevUsers } = await import('../../packages/lib.dev-tools/src/data/seededUsers.ts');
    const seeded = [
      personas.SUPER_ADMIN_EMAIL,
      ...personas.ADMINS.map(a => a.email),
      ...personas.STAFF.map(s => s.email),
      ...personas.ADOPTERS.map(a => a.email),
    ];

    expect(new Set(seededDevUsers.map(u => u.email))).toEqual(new Set(seeded));
  });
});

// UK postcode: outward code (1-2 letters, a digit, optional digit/letter) then
// inward code (digit + 2 letters).
const UK_POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}$/;

describe('persona rescues', () => {
  it('use well-formed, distinct UK postcodes in different cities', () => {
    const postcodes = personas.RESCUES.map(r => r.postcode);

    for (const postcode of postcodes) {
      expect(postcode).toMatch(UK_POSTCODE);
    }
    expect(new Set(postcodes).size).toBe(postcodes.length);
    expect(new Set(personas.RESCUES.map(r => r.city)).size).toBe(personas.RESCUES.length);
  });

  it('keeps the names and emails the e2e suite and staff rely on', () => {
    expect(personas.RESCUES.map(r => [r.key, r.name, r.email])).toEqual([
      ['paws', 'Paws Rescue', 'hello@pawsrescue.dev'],
      ['happyTails', 'Happy Tails Rescue', 'hello@happytailsrescue.dev'],
    ]);
  });
});
