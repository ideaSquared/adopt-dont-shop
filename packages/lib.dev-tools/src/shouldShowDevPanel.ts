// The env flags that decide whether an app renders its dev login panel. Both come
// from Vite's `import.meta.env`: DEV is true under the dev server, and VITE_E2E is
// set to 'true' by docker-compose.e2e.yml.
export type DevPanelEnv = {
  readonly DEV: boolean;
  readonly VITE_E2E?: string;
};

// The dev login panel is a fixed button over the top-right corner of every page.
// The Playwright suite runs against the Vite dev servers, so without this the panel
// sits on top of real UI (the sticky navbar) and intercepts the clicks the tests
// make. The suite tests what users see, so it never renders there.
export const shouldShowDevPanel = (env: DevPanelEnv): boolean => env.DEV && env.VITE_E2E !== 'true';
