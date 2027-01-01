// The caller's coordinates (lat/lng/latitude/longitude query params) are
// precise PII, and referee links carry a single-use token in the path. Every nginx access log writes the request line next to the
// client IP, so each log_format must use the sanitised $loggable_uri built by
// the map chain, never the raw $request / $request_uri / $args. The referee
// page's URL also arrives as the Referer of its own requests, so the Referer is
// logged as the sanitised $loggable_referer, never the raw $http_referer.
//
// The map regexes use the PCRE subset that JS regexes share (lazy groups,
// numbered captures), so this test runs the very regexes from each config over
// sample URLs. (They were also exercised against a real nginx:1.27 container.)

import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const NGINX_CONFIGS = ['deploy/gateway/nginx.conf', 'nginx/nginx.conf', 'nginx/nginx.prod.conf'];

const read = rel => readFileSync(join(REPO_ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const MAP_BLOCK =
  /    map \$request_uri \$log_uri_token \{[\s\S]*?\$loggable_referer \{[\s\S]*?\n    \}\n/;

const mapStages = text => {
  const stages = [];
  const re = /map (\$\w+) (\$\w+) \{\n\s+default (\$\w+);\n\s+"~(.*)" "(.*)";\n\s+\}/g;
  for (const m of text.matchAll(re)) {
    stages.push({ from: m[1], to: m[2], regex: new RegExp(m[4]), replacement: m[5] });
  }
  return stages;
};

const REFERER_SOURCES = ['$http_referer', '$log_referer_token'];

const uriStages = text => mapStages(text).filter(s => !REFERER_SOURCES.includes(s.from));

const apply = (stages, input) =>
  stages.reduce((value, { regex, replacement }) => {
    const m = value.match(regex);
    return m ? replacement.replace(/\$(\d)/g, (_, n) => m[Number(n)] ?? '') : value;
  }, input);

// Mirror nginx: each map takes the previous stage's value; a non-matching
// regex falls through to `default` (the unchanged input).
const logged = (text, requestUri) => apply(uriStages(text), requestUri);

const loggedReferer = (text, referer) =>
  apply(
    mapStages(text).filter(s => REFERER_SOURCES.includes(s.from)),
    referer
  );

describe.each(NGINX_CONFIGS)('%s access log', rel => {
  const text = read(rel);

  it('builds the sanitised request line with a token map and one map per coordinate param', () => {
    expect(uriStages(text).map(s => s.to)).toEqual([
      '$log_uri_token',
      '$log_uri_query_token',
      '$log_uri_lat',
      '$log_uri_lng',
      '$log_uri_latitude',
      '$loggable_uri',
    ]);
  });

  it('writes the sanitised line, not the raw request, to every log_format', () => {
    const formats = [...text.matchAll(/log_format \w+ ((?:'[^']*'\s*)+);/g)].map(m => m[1]);
    expect(formats.length).toBeGreaterThan(0);
    for (const format of formats) {
      expect(format).toContain('$loggable_uri');
      expect(format).toContain('$loggable_referer');
      expect(format).not.toContain('$http_referer');
      expect(format).not.toMatch(/\$request\b(?!_method|_uri)/);
      expect(format).not.toContain('$request_uri');
      expect(format).not.toContain('$args');
      // The caller-location header must never be written to a log.
      expect(format).not.toMatch(/x_client_location/i);
      expect(format).not.toContain('$query_string');
    }
  });

  it.each([
    ['/api/v1/pets?lat=51.5&lng=-0.12', '/api/v1/pets?'],
    [
      '/api/v1/pets/abc?x=1&latitude=51.5&limit=5&longitude=-0.12&y=2',
      '/api/v1/pets/abc?x=1&limit=5&y=2',
    ],
    ['/api/v1/pets?type=dog&lat=51.5&lng=-0.12&page=2', '/api/v1/pets?type=dog&page=2'],
    ['/rescues/nearby?lat=1&lng=2&radiusKm=5', '/rescues/nearby?radiusKm=5'],
    ['/api/v1/pets?lng=-0.12&q=lat', '/api/v1/pets?q=lat'],
  ])('logs %s without the coordinate values', (url, expected) => {
    expect(logged(text, url)).toBe(expected);
  });

  it.each([
    ['/api/v1/reference-responses/abc123def', '/api/v1/reference-responses/:token'],
    ['/reference-response/abc123def', '/reference-response/:token'],
    ['/reference-response/abc123def?lat=1&utm=x', '/reference-response/:token?utm=x'],
    ['/api/v1/invitations/details/abc123def', '/api/v1/invitations/details/:token'],
    ['/api/v1/reports/shared/abc123def?x=1', '/api/v1/reports/shared/:token?x=1'],
    ['/reset-password?token=abc123def', '/reset-password?token=:token'],
    ['/verify-email?utm=x&token=abc123def&lat=1&y=2', '/verify-email?utm=x&token=:token&y=2'],
  ])('logs %s without the one-time token', (url, expected) => {
    expect(logged(text, url)).toBe(expected);
  });

  it.each([
    [
      'https://adoptdontshop.example/reference-response/abc123def',
      'https://adoptdontshop.example/reference-response/:token',
    ],
    [
      'https://api.adoptdontshop.example/api/v1/reference-responses/abc123def?x=1',
      'https://api.adoptdontshop.example/api/v1/reference-responses/:token?x=1',
    ],
    [
      'http://localhost:3000/reference-response/abc123def#top',
      'http://localhost:3000/reference-response/:token#top',
    ],
    [
      'https://adoptdontshop.example/reset-password?utm=x&token=abc123def#top',
      'https://adoptdontshop.example/reset-password?utm=x&token=:token#top',
    ],
    [
      'https://api.adoptdontshop.example/api/v1/invitations/details/abc123def',
      'https://api.adoptdontshop.example/api/v1/invitations/details/:token',
    ],
  ])('logs the Referer %s without the one-time token', (referer, expected) => {
    expect(loggedReferer(text, referer)).toBe(expected);
  });

  it('logs other Referers unchanged', () => {
    expect(loggedReferer(text, 'https://adoptdontshop.example/pets/abc')).toBe(
      'https://adoptdontshop.example/pets/abc'
    );
    expect(loggedReferer(text, '')).toBe('');
  });

  it('leaves look-alike params and coordinate-free URLs untouched', () => {
    expect(logged(text, '/api/v1/pets?flat=1&platform=x')).toBe('/api/v1/pets?flat=1&platform=x');
    expect(logged(text, '/api/v1/pets?mytoken=1')).toBe('/api/v1/pets?mytoken=1');
    expect(logged(text, '/api/v1/pets/abc')).toBe('/api/v1/pets/abc');
  });
});

describe('Dockerfile.app', () => {
  it('turns the app container access log off, as its default format has the raw URL', () => {
    expect(read('Dockerfile.app')).toMatch(
      /http \{[\s\S]*?\n {4}access_log off; \\\n[\s\S]*?server \{/
    );
  });
});

describe('nginx configs', () => {
  it('carry an identical redaction map block', () => {
    const blocks = NGINX_CONFIGS.map(rel => read(rel).match(MAP_BLOCK)?.[0]);
    for (const block of blocks) {
      expect(block).toBeDefined();
    }
    expect(new Set(blocks).size).toBe(1);
  });
});
