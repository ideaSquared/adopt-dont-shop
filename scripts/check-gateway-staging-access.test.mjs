import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';

import {
  findPubliclyServedStagingHosts,
  findStagingHostsWithoutTunnelGuard,
  findTunnelSnippetProblems,
  publishesTunnelPort,
} from './check-gateway-staging-access.mjs';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(join(REPO_ROOT, path), 'utf8');

const server = (names, listen = 'listen 8080;') => `
    server {
        ${listen}
        server_name ${names};
    }
`;

describe('findPubliclyServedStagingHosts', () => {
  it('passes when every staging vhost listens only on the tunnel port', () => {
    const text =
      server('adoptdontshop.app', 'listen 443 ssl;') +
      server('staging.adoptdontshop.app') +
      server('staging-api.adoptdontshop.app');
    expect(findPubliclyServedStagingHosts(text)).toEqual([]);
  });

  it('flags a staging vhost on the public HTTPS port', () => {
    const text =
      server('staging.adoptdontshop.app') +
      server('staging-admin.adoptdontshop.app', 'listen 443 ssl;');
    expect(findPubliclyServedStagingHosts(text)).toEqual(['staging-admin.adoptdontshop.app']);
  });

  it('flags a staging name on the public HTTP port, even among production names', () => {
    const text = server('adoptdontshop.app staging.adoptdontshop.app', 'listen 80;');
    expect(findPubliclyServedStagingHosts(text)).toEqual(['staging.adoptdontshop.app']);
  });

  it('flags a staging vhost that listens on the tunnel port and a public port', () => {
    const text = server(
      'staging-rescue.adoptdontshop.app',
      'listen 8080;\n        listen 443 ssl;'
    );
    expect(findPubliclyServedStagingHosts(text)).toEqual(['staging-rescue.adoptdontshop.app']);
  });

  it('checks IPv6 and address-qualified listeners too', () => {
    const text =
      server('staging.adoptdontshop.app', 'listen [::]:443 ssl;') +
      server('staging-api.adoptdontshop.app', 'listen 0.0.0.0:443 ssl;') +
      server('staging-admin.adoptdontshop.app', 'listen [::]:8080;');
    expect(findPubliclyServedStagingHosts(text)).toEqual([
      'staging.adoptdontshop.app',
      'staging-api.adoptdontshop.app',
    ]);
  });

  it('does not count a commented-out listener', () => {
    const text = server('staging.adoptdontshop.app', 'listen 8080;\n        # listen 443 ssl;');
    expect(findPubliclyServedStagingHosts(text)).toEqual([]);
  });

  it('finds no publicly served staging vhost in the real gateway config', () => {
    expect(findPubliclyServedStagingHosts(read('deploy/gateway/nginx.conf'))).toEqual([]);
  });
});

describe('publishesTunnelPort', () => {
  const compose = ports => `
services:
  nginx:
    ports:
${ports.map(port => `      - ${port}`).join('\n')}
`;

  it('passes when only the public ports are published', () => {
    expect(publishesTunnelPort(compose(["'80:80'", "'443:443'"]))).toBe(false);
  });

  it('flags the tunnel port published on the host', () => {
    expect(publishesTunnelPort(compose(["'443:443'", "'8080:8080'"]))).toBe(true);
  });

  it('flags the tunnel port published under another host port or address', () => {
    expect(publishesTunnelPort(compose(['"127.0.0.1:9000:8080"']))).toBe(true);
    expect(publishesTunnelPort(compose(['8443:8080/tcp']))).toBe(true);
  });

  it('does not flag a host port that merely equals the tunnel port number', () => {
    expect(publishesTunnelPort(compose(["'8080:443'"]))).toBe(false);
  });

  it('keeps the tunnel port unpublished in the real gateway compose files', () => {
    expect(publishesTunnelPort(read('deploy/gateway/docker-compose.gateway.yml'))).toBe(false);
    expect(publishesTunnelPort(read('deploy/gateway/docker-compose.gateway.staging.yml'))).toBe(
      false
    );
  });
});

describe('findStagingHostsWithoutTunnelGuard', () => {
  const GUARD = 'include /etc/nginx/snippets/staging-tunnel.conf;';
  const vhost = (name, body = '') => `
    server {
        listen 8080;
        server_name ${name};
${body}
    }
`;

  it('passes when every staging vhost includes the tunnel snippet', () => {
    const text =
      vhost('staging.adoptdontshop.app', `        ${GUARD}`) +
      vhost('staging-api.adoptdontshop.app', `        ${GUARD}`);
    expect(findStagingHostsWithoutTunnelGuard(text)).toEqual([]);
  });

  it('flags a staging vhost without the tunnel snippet', () => {
    const text =
      vhost('staging.adoptdontshop.app', `        ${GUARD}`) +
      vhost('staging-admin.adoptdontshop.app');
    expect(findStagingHostsWithoutTunnelGuard(text)).toEqual(['staging-admin.adoptdontshop.app']);
  });

  it('does not count a commented-out include', () => {
    const text = vhost('staging-rescue.adoptdontshop.app', `        # ${GUARD}`);
    expect(findStagingHostsWithoutTunnelGuard(text)).toEqual(['staging-rescue.adoptdontshop.app']);
  });

  it('does not count an include scoped to a single location', () => {
    const text = vhost(
      'staging.adoptdontshop.app',
      `        location /private/ {
            ${GUARD}
        }`
    );
    expect(findStagingHostsWithoutTunnelGuard(text)).toEqual(['staging.adoptdontshop.app']);
  });

  it('ignores production vhosts', () => {
    expect(findStagingHostsWithoutTunnelGuard(vhost('api.adoptdontshop.app'))).toEqual([]);
  });

  it('finds the tunnel snippet in every staging vhost of the real gateway config', () => {
    expect(findStagingHostsWithoutTunnelGuard(read('deploy/gateway/nginx.conf'))).toEqual([]);
  });
});

describe('findTunnelSnippetProblems', () => {
  const COMPLETE = `
real_ip_header CF-Connecting-IP;
if ($staging_refuse) {
    return 403;
}
`;

  it('accepts a snippet that refuses requests Cloudflare Access did not sign', () => {
    expect(findTunnelSnippetProblems(COMPLETE)).toEqual([]);
  });

  it('flags a snippet that no longer refuses unsigned requests', () => {
    expect(findTunnelSnippetProblems('real_ip_header CF-Connecting-IP;\n')).toEqual([
      'missing "if ($staging_refuse) { return 403; }"',
    ]);
  });

  it('does not count a commented-out refusal', () => {
    const text = COMPLETE.replace(/^(if|    return|\})/gm, '# $1');
    expect(findTunnelSnippetProblems(text)).toEqual([
      'missing "if ($staging_refuse) { return 403; }"',
    ]);
  });

  it('accepts the real snippet', () => {
    expect(findTunnelSnippetProblems(read('deploy/gateway/snippets/staging-tunnel.conf'))).toEqual(
      []
    );
  });
});
