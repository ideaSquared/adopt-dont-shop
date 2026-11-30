import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';

import {
  findPubliclyServedStagingHosts,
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
