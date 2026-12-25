import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

const FIXTURE = join(import.meta.dirname, '../fixtures/widget-host.html');
const PLACEHOLDER = '<!-- widget snippet -->';

/**
 * A rescue's own website: a plain page on an origin of its own (another port), with the code from
 * the rescue app pasted in. Close it when the test ends.
 */
export async function serveWidgetHost(
  snippet: string
): Promise<{ url: string; close: () => Promise<void> }> {
  const html = (await readFile(FIXTURE, 'utf8')).replace(PLACEHOLDER, () => snippet);
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(html);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://localhost:${port}/`,
    close: () =>
      new Promise((resolve, reject) => {
        server.closeAllConnections();
        server.close(error => (error ? reject(error) : resolve()));
      }),
  };
}
