import { createHmac } from 'crypto';
import { describe, expect, it } from 'vitest';

import {
  createApi,
  createNotify,
  notReady,
  parseContainers,
  powerCycle,
  powerOn,
  stopOrder,
} from './server-power-cycle.mjs';

const HEALTHY = [
  '/web|always|running|healthy|ghcr.io/x/app-client:1',
  '/db|always|running|healthy|postgis/postgis:16',
  '/tunnel|unless-stopped|running||cloudflare/cloudflared:1',
  '/migrate|no|exited||glitchtip/glitchtip:1',
].join('\n');

// A server that obeys: containers follow docker stop/start, and the power state
// follows the API. `events` is the order in which it was told to do things.
function fakeServer({ containers = HEALTHY, fail = () => false, ignoresAcpi = false } = {}) {
  const events = [];
  const posts = [];
  let state = 'RUNNING';
  let listing = containers;
  const host = {
    run: async script => {
      if (state !== 'RUNNING') {
        throw new Error('ssh: connection refused');
      }
      if (fail(script)) {
        throw new Error('command failed');
      }
      if (script.startsWith('docker ps -aq')) {
        return listing;
      }
      if (script.startsWith('systemctl')) {
        return 'enabled\n';
      }
      if (script.includes('pg_dump')) {
        events.push('backup');
      }
      if (script.startsWith('docker stop')) {
        events.push(script);
        listing = listing.replaceAll('|always|running|healthy|', '|always|exited|unhealthy|');
      }
      if (script.startsWith('docker start')) {
        events.push(script);
        listing = containers;
      }
      return '';
    },
  };
  const api = {
    state: async () => state,
    latestKvm: async () => true,
    setState: async next => {
      events.push(next);
      if (next === 'ON') {
        state = 'RUNNING';
        listing = containers;
      }
      if (next === 'OFF' && !ignoresAcpi) {
        state = 'SHUTOFF';
      }
    },
  };
  const deps = {
    api,
    host,
    activeDeploys: async () => [],
    confirm: async () => true,
    notify: async (severity, title) => {
      posts.push(`${severity}: ${title}`);
    },
    log: () => {},
    sleep: async () => {},
  };
  return { deps, events, posts, state: () => state };
}

describe('power cycle', () => {
  it('backs up, stops apps before datastores, shuts down, then starts the server', async () => {
    const { deps, events, state } = fakeServer();
    await powerCycle(deps);
    expect(events).toEqual(['backup', 'docker stop web', 'docker stop db', 'OFF', 'ON']);
    expect(state()).toBe('RUNNING');
  });

  it('changes nothing while a deploy is running', async () => {
    const { deps, events } = fakeServer();
    await expect(powerCycle({ ...deps, activeDeploys: async () => ['ship.yml'] })).rejects.toThrow(
      'ship.yml'
    );
    expect(events).toEqual([]);
  });

  it('changes nothing when a container is already unhealthy', async () => {
    const { deps, events } = fakeServer({ containers: '/web|always|running|unhealthy|x' });
    await expect(powerCycle(deps)).rejects.toThrow('web');
    expect(events).toEqual([]);
  });

  it('changes nothing without a yes', async () => {
    const { deps, events } = fakeServer();
    await powerCycle({ ...deps, confirm: async () => false });
    expect(events).toEqual([]);
  });

  it('does not stop anything when the backup fails', async () => {
    const { deps, events } = fakeServer({ fail: script => script.includes('pg_dump') });
    await expect(powerCycle(deps)).rejects.toThrow('command failed');
    expect(events).toEqual([]);
  });

  it('starts the containers again when stopping one fails', async () => {
    const { deps, events } = fakeServer({ fail: script => script === 'docker stop db' });
    await expect(powerCycle(deps)).rejects.toThrow('command failed');
    expect(events).toEqual(['backup', 'docker stop web', 'docker start web db']);
  });

  it('never forces the power off when the server ignores ACPI', async () => {
    const { deps, events } = fakeServer({ ignoresAcpi: true });
    await expect(powerCycle(deps)).rejects.toThrow('not forcing it');
    expect(events.at(-1)).toBe('OFF');
  });
});

describe('power on', () => {
  it('starts a server that was left off', async () => {
    const { deps, events, state } = fakeServer();
    await deps.api.setState('OFF');
    await powerOn(deps);
    expect(events).toEqual(['OFF', 'ON']);
    expect(state()).toBe('RUNNING');
  });

  it('names the containers that do not become healthy', async () => {
    const { deps } = fakeServer({ containers: '/web|always|running|starting|x' });
    await expect(powerOn(deps)).rejects.toThrow('not healthy: web');
  });
});

describe('Discord posts', () => {
  const STARTED = 'info: Server power cycle started';
  const BACK = 'info: Server is back on';
  const DOWN = 'critical: Server power cycle failed, sites are down';

  it('announces the start and the end without a ping', async () => {
    const { deps, posts } = fakeServer();
    await powerCycle(deps);
    expect(posts).toEqual([STARTED, BACK]);
  });

  it('posts nothing when nothing was changed', async () => {
    const { deps, posts } = fakeServer();
    await powerCycle({ ...deps, confirm: async () => false });
    expect(posts).toEqual([]);
  });

  it('raises a critical alert when the sites are left down', async () => {
    const { deps, posts } = fakeServer({ ignoresAcpi: true });
    await expect(powerCycle(deps)).rejects.toThrow();
    expect(posts).toEqual([STARTED, DOWN]);
  });

  it('does not ping when a failure was undone', async () => {
    const { deps, posts } = fakeServer({ fail: script => script === 'docker stop db' });
    await expect(powerCycle(deps)).rejects.toThrow();
    expect(posts).toEqual([STARTED, BACK]);
  });

  it('can still post once the server is off, signed with the key read earlier', async () => {
    const requests = [];
    let up = true;
    const host = {
      run: async () => {
        if (!up) {
          throw new Error('ssh: connection refused');
        }
        return 'test-key\n';
      },
    };
    const request = async (url, options) => {
      requests.push(options);
      return { ok: true };
    };
    const notify = createNotify({ host, log: () => {}, request });
    await notify('info', 'first', '');
    up = false;
    await notify('critical', 'second', 'why');

    const { body, headers } = requests[1];
    expect(JSON.parse(body)).toMatchObject({ project: 'ads', severity: 'critical' });
    expect(headers['X-Alert-Signature-256']).toBe(
      `sha256=${createHmac('sha256', 'test-key').update(body).digest('hex')}`
    );
  });

  it('carries on when Discord cannot be reached', async () => {
    const logs = [];
    const host = { run: async () => 'test-key' };
    const request = async () => ({ ok: false, status: 502 });
    await createNotify({ host, log: line => logs.push(line), request })('info', 'hello', '');
    expect(logs[0]).toContain('HTTP 502');
  });
});

describe('containers', () => {
  it('ignores finished one-off jobs', () => {
    expect(notReady(parseContainers(HEALTHY))).toEqual([]);
  });

  it('leaves unless-stopped containers alone, as they would not return at boot', () => {
    expect(stopOrder(parseContainers(HEALTHY)).flat()).not.toContain('tunnel');
  });
});

describe('netcup API', () => {
  const session = { accessToken: async () => 'token' };
  const json = body => ({ ok: true, json: async () => body });

  it('asks for the graceful shutdown, not the hard power-off', async () => {
    const calls = [];
    const api = await createApi(session, '192.0.2.1', async (url, options) => {
      calls.push({ url, ...options });
      return json([{ id: 7, name: 'v1' }]);
    });
    await api.setState('OFF');
    expect(calls[1].url).toMatch(/\/servers\/7$/);
    expect(calls[1].method).toBe('PATCH');
    expect(calls[1].body).toBe('{"state":"OFF"}');
  });

  it('refuses to guess when the IP does not match exactly one server', async () => {
    await expect(createApi(session, '192.0.2.1', async () => json([]))).rejects.toThrow('found 0');
  });
});
