#!/usr/bin/env node
// `pnpm server:power-cycle`: back up, stop, ACPI-shut-down, start and check the
// netcup server. A `reboot` keeps the same QEMU process, so it cannot apply a
// "KVM update": the server has to be fully off, and then something outside it
// has to start it again. `pnpm server:power-on` does only that second half.
// Runbook: docs/runbooks/server-power-cycle.md
import { spawnSync } from 'child_process';
import { createHmac } from 'crypto';
import { lookup } from 'dns/promises';
import { createInterface } from 'readline/promises';
import { setTimeout as wait } from 'timers/promises';
import { pathToFileURL } from 'url';

const SCP = 'https://www.servercontrolpanel.de';
const ALERT_URL = 'https://ideasquared-bot.idea-squared.workers.dev/alert';
const POLL_MS = 5_000;
const SHUTDOWN_MS = 5 * 60_000;
const BOOT_MS = 5 * 60_000;
const HEALTHY_MS = 10 * 60_000;
const DEPLOY_WORKFLOWS = ['ship.yml', 'deploy.yml', 'rollback.yml', 'backup.yml'];

const LIST_CONTAINERS = `docker ps -aq | xargs -r docker inspect -f '{{.Name}}|{{.HostConfig.RestartPolicy.Name}}|{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}|{{.Config.Image}}'`;

// Dumps every Postgres on the host, reads each dump back, and only then
// replaces the previous set. The dumps hold personal data: owner-only.
const BACK_UP = `
set -euo pipefail
umask 077
new="$HOME/power-cycle-backup.new"
rm -rf "$new"
mkdir "$new"
for c in $(docker ps --format '{{.Names}}'); do
  docker exec "$c" sh -c 'command -v pg_dump && test -n "$POSTGRES_USER"' >/dev/null 2>&1 </dev/null || continue
  docker exec "$c" sh -c 'pg_dump -Fc -U "$POSTGRES_USER" "\${POSTGRES_DB:-$POSTGRES_USER}"' >"$new/$c.dump" </dev/null
  docker exec -i "$c" pg_restore -f /dev/null <"$new/$c.dump"
done
ls "$new"/*.dump >/dev/null
rm -rf "$HOME/power-cycle-backup"
mv "$new" "$HOME/power-cycle-backup"
ls -lh "$HOME/power-cycle-backup"
`;

export function parseContainers(output) {
  return output
    .split('\n')
    .filter(line => line.includes('|'))
    .map(line => {
      const [name, restart, status, health, image] = line.trim().split('|');
      return { name: name.replace(/^\//, ''), restart, status, health, image };
    });
}

// One-off jobs (restart policy "no") are meant to be exited.
export const notReady = containers =>
  containers
    .filter(c => c.restart === 'always' || c.restart === 'unless-stopped')
    .filter(c => c.status !== 'running' || (c.health !== '' && c.health !== 'healthy'))
    .map(c => c.name);

// Only "always" containers come back at boot after a manual stop, so anything
// else is left for the shutdown itself to stop. Datastores go last.
export function stopOrder(containers) {
  const stoppable = containers.filter(c => c.restart === 'always' && c.status === 'running');
  const isDatastore = c => /postg|redis|nats/.test(c.image);
  return [stoppable.filter(c => !isDatastore(c)), stoppable.filter(isDatastore)]
    .map(group => group.map(c => c.name))
    .filter(group => group.length > 0);
}

async function until(check, { timeoutMs, sleep }) {
  for (let waited = 0; waited < timeoutMs; waited += POLL_MS) {
    // The network and SSH are expected to fail while the server is down.
    if (await Promise.resolve(check()).catch(() => false)) {
      return true;
    }
    await sleep(POLL_MS);
  }
  return false;
}

export async function powerOn({ api, host, notify, log, sleep }) {
  if ((await api.state()) !== 'RUNNING') {
    log('Starting the server...');
    await api.setState('ON');
  }
  const reachable = await until(async () => (await host.run('docker info')) !== null, {
    timeoutMs: BOOT_MS,
    sleep,
  });
  if (!reachable) {
    throw new Error(
      'No SSH or Docker after 5 minutes. Look at the Screen tab in the netcup panel.'
    );
  }

  const stopped = parseContainers(await host.run(LIST_CONTAINERS)).filter(
    c => c.restart === 'always' && c.status !== 'running'
  );
  if (stopped.length > 0) {
    await host.run(`docker start ${stopped.map(c => c.name).join(' ')}`);
  }

  log('Waiting for every container to be healthy (up to 10 minutes)...');
  let pending = [];
  const healthy = await until(
    async () => {
      const containers = parseContainers(await host.run(LIST_CONTAINERS));
      pending = notReady(containers);
      return containers.length > 0 && pending.length === 0;
    },
    { timeoutMs: HEALTHY_MS, sleep }
  );
  if (!healthy) {
    throw new Error(
      `The server is on, but these are not healthy: ${pending.join(', ') || 'unknown'}. See docs/runbooks/host-reboot.md.`
    );
  }
  log('Server on, every container healthy.');
  await notify('info', 'Server is back on', 'Every container is healthy.');
  if (!(await api.latestKvm())) {
    log('WARNING: netcup still reports a pending KVM update.');
  }
}

// Anything that fails in here leaves the sites down, so it pings everyone.
async function alertIfDown(notify, work) {
  try {
    await work();
  } catch (error) {
    await notify('critical', 'Server power cycle failed, sites are down', error.message);
    throw error;
  }
}

export async function powerCycle(deps) {
  const { api, host, activeDeploys, confirm, notify, log, sleep } = deps;
  const deploys = await activeDeploys();
  if (deploys.length > 0) {
    throw new Error(`Still running on GitHub: ${deploys.join(', ')}. Wait for it to finish.`);
  }
  if ((await host.run('systemctl is-enabled docker')).trim() !== 'enabled') {
    throw new Error('Docker does not start at boot, so the site would stay down.');
  }
  const containers = parseContainers(await host.run(LIST_CONTAINERS));
  const unhealthy = notReady(containers);
  if (containers.length === 0 || unhealthy.length > 0) {
    throw new Error(`Fix these containers first: ${unhealthy.join(', ') || 'none found'}.`);
  }

  log(`${containers.length} containers healthy, no deploy running.`);
  log((await api.latestKvm()) ? 'No KVM update is pending.' : 'A KVM update is pending.');
  if (!(await confirm())) {
    log('Cancelled. Nothing was changed.');
    return;
  }

  log('Backing up the databases...');
  log(await host.run(BACK_UP));

  await notify(
    'info',
    'Server power cycle started',
    'Planned: the sites on this server are offline for several minutes.'
  );
  try {
    log('Stopping the containers, datastores last...');
    for (const group of stopOrder(containers)) {
      await host.run(`docker stop ${group.join(' ')}`);
    }
    log('Sending the ACPI shutdown...');
    await api.setState('OFF');
  } catch (error) {
    log('Failed before the shutdown. Starting everything again...');
    await alertIfDown(notify, () => powerOn(deps));
    throw error;
  }

  await alertIfDown(notify, async () => {
    const off = await until(async () => (await api.state()) === 'SHUTOFF', {
      timeoutMs: SHUTDOWN_MS,
      sleep,
    });
    if (!off) {
      throw new Error(
        'Not off after 5 minutes, and not forcing it. Look at the Screen tab in the netcup panel, then run pnpm server:power-on.'
      );
    }
    log('Server is off.');
    await powerOn(deps);
  });
}

// Posts to Discord through ideasquared-bot. The signing key is read from the
// server while it is up and kept in memory, so that a failure can still be
// posted once the server is off. A failed post never stops the power cycle.
export function createNotify({ host, log, request = fetch }) {
  let secret;
  return async (severity, title, details) => {
    try {
      secret ??= (await host.run('cat /opt/ads/*/secrets/alert_secret | head -n 1')).trim();
      if (!secret) {
        throw new Error('no alert_secret on the server');
      }
      const body = JSON.stringify({
        project: 'ads',
        severity,
        title,
        details: details.slice(0, 1500),
        source: 'server-power-cycle',
      });
      const signature = createHmac('sha256', secret).update(body).digest('hex');
      const response = await request(ALERT_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Alert-Signature-256': `sha256=${signature}`,
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
    } catch (error) {
      log(`WARNING: not posted to Discord (${error.message}): ${title}`);
    }
  };
}

export function createHost(sshHost, spawn = spawnSync) {
  // Git Bash's own ssh cannot reach the Windows SSH agent (1Password).
  const ssh =
    process.platform === 'win32' ? `${process.env.SystemRoot}\\System32\\OpenSSH\\ssh.exe` : 'ssh';
  const exec = (args, input) => {
    const result = spawn(ssh, args, { input, encoding: 'utf8' });
    if (result.status !== 0) {
      throw new Error(`ssh ${sshHost} failed: ${(result.stderr || String(result.error)).trim()}`);
    }
    return result.stdout;
  };
  return {
    run: async script =>
      exec(['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', sshHost, 'bash -s'], script),
    address: () => exec(['-G', sshHost]).match(/^hostname (\S+)/m)[1],
  };
}

async function postForm(path, form) {
  const response = await fetch(`${SCP}/realms/scp/protocol/openid-connect/${path}`, {
    method: 'POST',
    body: new URLSearchParams({ client_id: 'scp', ...form }),
  });
  const text = await response.text();
  return { ok: response.ok, body: text ? JSON.parse(text) : {} };
}

// Device login: you approve it in the browser on every run. The tokens stay in
// memory and are revoked at the end, so nothing that can switch the server off
// is stored anywhere.
async function login(log) {
  const { ok, body: device } = await postForm('auth/device', { scope: 'openid' });
  if (!ok) {
    throw new Error(`netcup login failed: ${device.error}`);
  }
  log(`Approve the netcup login in your browser:\n  ${device.verification_uri_complete}`);

  const deadline = Date.now() + device.expires_in * 1000;
  while (Date.now() < deadline) {
    await wait(device.interval * 1000);
    const { ok: granted, body } = await postForm('token', {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: device.device_code,
    });
    if (granted) {
      return createSession(body);
    }
    if (body.error === 'slow_down') {
      await wait(device.interval * 1000);
    } else if (body.error !== 'authorization_pending') {
      throw new Error(`netcup login failed: ${body.error}`);
    }
  }
  throw new Error('netcup login expired. Run the command again.');
}

function createSession(first) {
  let tokens = first;
  let refreshAt = Date.now() + (first.expires_in - 60) * 1000;
  return {
    accessToken: async () => {
      if (Date.now() >= refreshAt) {
        const { ok, body } = await postForm('token', {
          grant_type: 'refresh_token',
          refresh_token: tokens.refresh_token,
        });
        if (!ok) {
          throw new Error(`netcup session ended: ${body.error}`);
        }
        tokens = body;
        refreshAt = Date.now() + (body.expires_in - 60) * 1000;
      }
      return tokens.access_token;
    },
    end: () =>
      postForm('revoke', { token: tokens.refresh_token, token_type_hint: 'refresh_token' }),
  };
}

export async function createApi(session, ip, request = fetch) {
  const call = async (path, options = {}) => {
    const response = await request(`${SCP}/scp-core/api/v1/servers${path}`, {
      ...options,
      headers: { ...options.headers, Authorization: `Bearer ${await session.accessToken()}` },
    });
    if (!response.ok) {
      throw new Error(`netcup API ${response.status}: ${await response.text()}`);
    }
    return response.json();
  };
  const servers = await call(`?ip=${encodeURIComponent(ip)}`);
  if (servers.length !== 1) {
    throw new Error(`Expected one netcup server with the SSH host's IP, found ${servers.length}.`);
  }
  const path = `/${servers[0].id}`;
  return {
    name: servers[0].nickname || servers[0].name,
    state: async () => (await call(path)).serverLiveInfo.state,
    latestKvm: async () => (await call(path)).serverLiveInfo.latestQemu,
    // OFF without a stateOption is the ACPI shutdown; POWEROFF would cut the power.
    setState: state =>
      call(path, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/merge-patch+json' },
        body: JSON.stringify({ state }),
      }),
  };
}

async function activeDeploys() {
  return DEPLOY_WORKFLOWS.filter(workflow => {
    const args = ['run', 'list', '--workflow', workflow, '-L', '20', '--json', 'status'];
    const result = spawnSync('gh', args, { encoding: 'utf8' });
    if (result.status !== 0) {
      throw new Error(`gh failed: ${(result.stderr || String(result.error)).trim()}`);
    }
    return JSON.parse(result.stdout).some(run => run.status !== 'completed');
  });
}

async function main() {
  const log = message => process.stdout.write(`${message}\n`);
  const host = createHost(process.env.ADS_SSH_HOST ?? 'ads');
  const { address } = await lookup(host.address(), 4);
  const session = await login(log);
  try {
    const api = await createApi(session, address);
    const confirm = async () => {
      const prompt = createInterface({ input: process.stdin, output: process.stdout });
      const answer = await prompt.question(
        `This takes ${api.name} and its sites offline for several minutes. Type "yes" to go on: `
      );
      prompt.close();
      return answer.trim() === 'yes';
    };
    const notify = createNotify({ host, log });
    const deps = { api, host, activeDeploys, confirm, notify, log, sleep: wait };
    await (process.argv.includes('--on') ? powerOn(deps) : powerCycle(deps));
  } finally {
    await session.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(`ERROR: ${error.message}`);
    process.exitCode = 1;
  });
}
