import '@testing-library/jest-dom';
import React from 'react';

// MSW v2 requires web streams APIs that are available in Node.js 18+ but not
// exposed to the jsdom global scope. Polyfill them so MSW can load correctly.
const {
  ReadableStream: NodeReadableStream,
  WritableStream: NodeWritableStream,
  TransformStream: NodeTransformStream,
} = await import('node:stream/web');
if (typeof globalThis.WritableStream === 'undefined') {
  Object.assign(globalThis, {
    ReadableStream: NodeReadableStream,
    WritableStream: NodeWritableStream,
    TransformStream: NodeTransformStream,
  });
}
import { expect, afterEach, vi } from 'vitest';
import { getStatusDisplay, type StatusKind } from '@adopt-dont-shop/lib.types';
import { cleanup } from '@testing-library/react';
import * as matchers from '@testing-library/jest-dom/matchers';

// Extend Vitest's expect with @testing-library/jest-dom matchers
expect.extend(matchers);

// Cleanup after each test
afterEach(() => {
  cleanup();
});

// Mock IntersectionObserver
const mockIntersectionObserver = vi.fn();
mockIntersectionObserver.mockReturnValue({
  observe: () => null,
  unobserve: () => null,
  disconnect: () => null,
});
window.IntersectionObserver = mockIntersectionObserver as any;

// Mock ResizeObserver (a class, so components can `new ResizeObserver(...)`)
class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
window.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

// Mock matchMedia
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

// Mock import.meta.env for Vite
Object.defineProperty(import.meta, 'env', {
  value: {
    VITE_API_BASE_URL: 'http://localhost:5000',
    NODE_ENV: 'test',
    DEV: false,
    PROD: false,
    SSR: false,
  },
  configurable: true,
});

// Mock environment utilities
vi.mock('@adopt-dont-shop/lib.utils', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.utils')>(
    '@adopt-dont-shop/lib.utils'
  );
  return {
    ...actual,
    isDevelopment: () => false,
    getApiBaseUrl: () => 'http://localhost:5000',
  };
});

// Mock library dependencies
vi.mock('@adopt-dont-shop/lib.auth', () => ({
  authService: {
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    getCurrentUser: vi.fn(),
    isAuthenticated: vi.fn(() => false),
    getProfile: vi.fn(),
    updateProfile: vi.fn(),
  },
  AuthService: vi.fn(),
  SanctionBannerHost: () => null,
  // Default for components that gate on a permission; tests override per case.
  useHasPermission: () => ({ allowed: false, isLoading: false, error: null }),
}));

vi.mock('@adopt-dont-shop/lib.pets', async () => {
  const { formatAge } = await vi.importActual<typeof import('@adopt-dont-shop/lib.pets')>(
    '@adopt-dont-shop/lib.pets'
  );
  return {
    PetsService: vi.fn(),
    petManagementService: {
      getPets: vi.fn(),
      getPet: vi.fn(),
      createPet: vi.fn(),
      updatePet: vi.fn(),
      deletePet: vi.fn(),
    },
    formatAge,
  };
});

vi.mock('@adopt-dont-shop/lib.applications', () => ({
  ApplicationsService: vi.fn(),
}));

vi.mock('@adopt-dont-shop/lib.rescue', () => ({
  RescueService: vi.fn(),
}));

type StubDropdownMenuItem = {
  label: string;
  to?: string;
  onClick?: () => void;
  disabled?: boolean;
};

type StubDropdownMenuProps = {
  triggerLabel: string;
  items: StubDropdownMenuItem[];
  trigger?: React.ReactElement;
  header?: React.ReactNode;
  disabled?: boolean;
};

// Test double for the shared DropdownMenu / DropdownButton: a trigger button
// that toggles a role="menu" list of role="menuitem" entries, closing on select.
const StubDropdownMenu = ({ triggerLabel, items, header, disabled }: StubDropdownMenuProps) => {
  const [open, setOpen] = React.useState(false);
  return React.createElement(
    'div',
    null,
    React.createElement(
      'button',
      {
        type: 'button',
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        disabled,
        onClick: () => setOpen(current => !current),
      },
      triggerLabel
    ),
    open
      ? React.createElement(
          'div',
          { role: 'menu', 'aria-label': triggerLabel },
          header,
          items.map(item =>
            item.to
              ? React.createElement(
                  'a',
                  { key: item.label, role: 'menuitem', href: item.to },
                  item.label
                )
              : React.createElement(
                  'button',
                  {
                    key: item.label,
                    type: 'button',
                    role: 'menuitem',
                    disabled: item.disabled,
                    onClick: () => {
                      setOpen(false);
                      item.onClick?.();
                    },
                  },
                  item.label
                )
          )
        )
      : null
  );
};

vi.mock('@adopt-dont-shop/lib.components', () => ({
  // Shared primitives added for the app migrations. Each stub mirrors the real
  // component's accessible output (roles, names, text) and drops styling props.
  PageHeader: ({
    title,
    description,
    actions,
    'data-testid': testId,
  }: {
    title: React.ReactNode;
    description?: React.ReactNode;
    actions?: React.ReactNode;
    'data-testid'?: string;
  }) =>
    React.createElement(
      'header',
      { 'data-testid': testId },
      React.createElement('h1', null, title),
      description ? React.createElement('p', null, description) : null,
      actions ? React.createElement('div', null, actions) : null
    ),
  StatusBadge: (props: {
    kind?: StatusKind;
    status?: string;
    label?: string;
    variant?: string;
    'data-testid'?: string;
  }) =>
    React.createElement(
      'span',
      { role: 'status', 'data-testid': props['data-testid'] },
      props.label ??
        (props.kind && props.status !== undefined
          ? getStatusDisplay(props.kind, props.status).label
          : null)
    ),
  DropdownMenu: ({ triggerLabel, items, trigger, header, disabled }: StubDropdownMenuProps) =>
    React.createElement(StubDropdownMenu, { triggerLabel, items, trigger, header, disabled }),
  DropdownButton: ({ triggerLabel, items, header, disabled }: StubDropdownMenuProps) =>
    React.createElement(StubDropdownMenu, { triggerLabel, items, header, disabled }),
  Tooltip: ({ content, children }: { content: React.ReactNode; children: React.ReactElement }) =>
    React.createElement(
      React.Fragment,
      null,
      children,
      React.createElement('span', { role: 'tooltip' }, content)
    ),
  Avatar: ({ name, alt, initials }: { name?: string; alt?: string; initials?: string }) =>
    React.createElement(
      'span',
      { role: 'img', 'aria-label': alt || `Avatar for ${name ?? ''}` },
      initials
    ),
  lightTheme: {},
  darkTheme: {},
  ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
  Container: ({ children, ...props }: any) => React.createElement('div', props, children),
  Card: ({ children, ...props }: any) => React.createElement('div', props, children),
  // ADS-1079: shared MetricCard now backs the rescue Analytics stat tiles.
  // Mirror the real formatting so tests asserting on formatted values, helper
  // and delta text (and the loading skeleton) keep working.
  MetricCard: ({
    label,
    value,
    delta,
    format,
    helperText,
    icon,
    loading,
  }: {
    label: string;
    value: number | string;
    delta?: number;
    format?: 'number' | 'percent' | 'currency' | 'duration';
    helperText?: string;
    icon?: React.ReactNode;
    iconColor?: string;
    loading?: boolean;
  }) => {
    const formatValue = (): string => {
      if (typeof value !== 'number') {
        return String(value);
      }
      if (format === 'percent') {
        return `${(value * 100).toFixed(1)}%`;
      }
      if (format === 'currency') {
        return new Intl.NumberFormat('en-GB', {
          style: 'currency',
          currency: 'GBP',
          maximumFractionDigits: 0,
        }).format(value);
      }
      if (format === 'duration') {
        const totalSec = Math.round(value);
        const h = Math.floor(totalSec / 3600);
        const m = Math.floor((totalSec % 3600) / 60);
        const s = totalSec % 60;
        return h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${s}s` : `${s}s`;
      }
      return new Intl.NumberFormat(undefined).format(value);
    };
    return React.createElement(
      'div',
      { 'data-testid': 'metric-card' },
      icon
        ? React.createElement('div', { key: 'icon', 'data-testid': 'metric-card-icon' }, icon)
        : null,
      React.createElement('h4', { key: 'label' }, label),
      loading
        ? React.createElement('div', { key: 'value', 'data-testid': 'metric-card-skeleton' })
        : React.createElement('div', { key: 'value' }, formatValue()),
      !loading && typeof delta === 'number'
        ? React.createElement(
            'div',
            { key: 'delta' },
            `${delta > 0 ? '+' : ''}${(delta * 100).toFixed(1)}%`
          )
        : null,
      !loading && helperText ? React.createElement('div', { key: 'helper' }, helperText) : null
    );
  },
  CardHeader: ({ children, ...props }: any) => React.createElement('div', props, children),
  CardContent: ({ children, ...props }: any) => React.createElement('div', props, children),
  CardFooter: ({ children, ...props }: any) => React.createElement('div', props, children),
  Button: ({ children, ...props }: any) => React.createElement('button', props, children),
  Text: ({ children, ...props }: any) => React.createElement('span', props, children),
  Heading: ({ children, ...props }: any) => React.createElement('h1', props, children),
  Alert: ({ children, ...props }: any) =>
    React.createElement('div', { role: 'alert', ...props }, children),
  // Shared app-shell components: pass-through boundary, minimal 404.
  ErrorBoundary: ({ children }: { children?: React.ReactNode }) => children,
  NotFoundPage: () => React.createElement('h1', null, '404'),
  Spinner: (props: any) => React.createElement('div', { 'aria-label': props?.label ?? 'loading' }),
  Skeleton: ({ width, height, radius, className, style, ...props }: any) =>
    React.createElement('div', {
      'aria-hidden': 'true',
      style: { width, height, borderRadius: radius, ...(style ?? {}) },
      ...props,
    }),
  SkeletonText: ({ lines = 3 }: any) =>
    React.createElement(
      'div',
      { 'aria-hidden': 'true' },
      ...Array.from({ length: lines }, (_, i) => React.createElement('div', { key: i }))
    ),
  SkeletonTableRow: ({ columnCount, hasCheckbox }: any) =>
    React.createElement(
      'tr',
      { 'aria-hidden': 'true', 'data-testid': 'skeleton-row' },
      hasCheckbox ? React.createElement('td', { key: 'cb' }) : null,
      ...Array.from({ length: columnCount }, (_, i) => React.createElement('td', { key: i }))
    ),
  SkeletonCard: ({ lines = 3, showAvatar }: any) =>
    React.createElement(
      'div',
      { 'aria-hidden': 'true' },
      showAvatar ? React.createElement('div', { key: 'avatar' }) : null,
      React.createElement(
        'div',
        { key: 'text' },
        ...Array.from({ length: lines }, (_, i) => React.createElement('div', { key: i }))
      )
    ),
  // Mirrors the real CheckboxInput contract: a native checkbox plus a label tied to it by id.
  CheckboxInput: ({ label, id, children, ...props }: any) =>
    React.createElement(
      React.Fragment,
      null,
      React.createElement('input', { type: 'checkbox', id, ...props }, children),
      label ? React.createElement('label', { htmlFor: id }, label) : null
    ),
  // Mirrors the real FileUpload contract: a labelled file input that rejects files outside
  // `accept` with the same message, then hands the accepted File[] to onFilesSelect.
  FileUpload: ({ label, accept, multiple, disabled, onFilesSelect, onError }: any) =>
    React.createElement(
      'label',
      null,
      label,
      React.createElement('input', {
        type: 'file',
        accept,
        multiple,
        disabled,
        onChange: (e: any) => {
          const files: File[] = Array.from(e.target.files ?? []);
          const accepted = files.filter(
            f => !accept || accept.split(',').some((t: string) => f.type.match(t.trim()))
          );
          files
            .filter(f => !accepted.includes(f))
            .forEach(f => onError?.(`${f.name} is not an accepted file type`));
          if (accepted.length > 0) {
            onFilesSelect?.(accepted);
          }
        },
      })
    ),
  // Mirrors the real SelectInput contract (options + value + onChange(value),
  // trigger id taken from data-testid) with a native <select>, so forms built on
  // it stay queryable by label and by option.
  SelectInput: ({
    options = [],
    value,
    onChange,
    label,
    'data-testid': testId,
    helperText,
    fullWidth,
    ...props
  }: any) =>
    React.createElement(
      'select',
      {
        id: testId,
        'data-testid': testId,
        'aria-label': label,
        value: value ?? '',
        onChange: (e: any) => onChange?.(e.target.value),
        ...props,
      },
      options.map((option: any) =>
        React.createElement('option', { key: option.value, value: option.value }, option.label)
      )
    ),
  Badge: ({ children, ...props }: any) => React.createElement('span', props, children),
  Stack: ({ children, ...props }: any) => React.createElement('div', props, children),
  TextInput: ({ children, ...props }: any) =>
    React.createElement('input', { type: 'text', ...props }),
  // Bare input control (label/error come from the wrapping FormField). Strip the
  // presentational-only props so they don't land on the DOM node as attributes.
  Input: ({
    label,
    error,
    helperText,
    isFullWidth,
    startIcon,
    endIcon,
    variant,
    size,
    ...props
  }: any) => React.createElement('input', props),
  TextArea: ({ children, ...props }: any) => React.createElement('textarea', props, children),
  EmptyState: ({ title, description, ...props }: any) =>
    React.createElement(
      'div',
      { role: 'status', ...props },
      React.createElement('h3', null, title),
      description ? React.createElement('p', null, description) : null
    ),
  // ADS UX D6: shared error state. Mirror title/message/retry so tests can
  // assert on the copy and drive the retry button.
  ErrorState: ({ title = 'Something went wrong', message, onRetry, ...props }: any) =>
    React.createElement(
      'div',
      { role: 'alert', ...props },
      React.createElement('h3', null, title),
      message ? React.createElement('p', null, message) : null,
      onRetry
        ? React.createElement('button', { type: 'button', onClick: onRetry }, 'Try again')
        : null
    ),
  // ADS UX D5: shared date-range picker. Render labelled From/To date inputs
  // and mirror the real onChange semantics (each field patches its own side).
  DateRangePicker: ({ value, onChange, fromLabel = 'From', toLabel = 'To', presets }: any) =>
    React.createElement(
      'div',
      null,
      ...(Array.isArray(presets)
        ? presets.map((preset: any) =>
            React.createElement(
              'button',
              { key: preset.label, type: 'button', onClick: () => onChange(preset.getRange()) },
              preset.label
            )
          )
        : []),
      React.createElement('label', { htmlFor: 'drp-from' }, fromLabel),
      React.createElement('input', {
        id: 'drp-from',
        type: 'date',
        value: value?.from ?? '',
        onChange: (e: any) => onChange({ from: e.target.value || null, to: value?.to ?? null }),
      }),
      React.createElement('label', { htmlFor: 'drp-to' }, toLabel),
      React.createElement('input', {
        id: 'drp-to',
        type: 'date',
        value: value?.to ?? '',
        onChange: (e: any) => onChange({ from: value?.from ?? null, to: e.target.value || null }),
      })
    ),
  // Deterministic stand-in for the shared preset builder — distinct fixed
  // ranges so a preset click always changes the range and drives a refetch.
  createDefaultDateRangePresets: () => [
    { label: 'Last 7 days', getRange: () => ({ from: '2026-01-01', to: '2026-01-08' }) },
    { label: 'Last 30 days', getRange: () => ({ from: '2026-01-01', to: '2026-01-31' }) },
    { label: 'Last 90 days', getRange: () => ({ from: '2025-10-01', to: '2026-01-01' }) },
    { label: 'This month', getRange: () => ({ from: '2026-01-01', to: '2026-01-31' }) },
    { label: 'Last month', getRange: () => ({ from: '2025-12-01', to: '2025-12-31' }) },
  ],
  // ADS UX D2: shared responsive DataTable. Mirror the real cell rendering
  // (col.render or stringified value) and empty handling so behaviour tests
  // for the migrated tables keep exercising rows, links and actions.
  DataTable: ({ title, columns, rows, emptyMessage }: any) =>
    React.createElement(
      'div',
      { 'data-testid': 'data-table' },
      title ? React.createElement('h4', null, title) : null,
      rows.length === 0
        ? React.createElement('div', null, emptyMessage ?? 'No data')
        : React.createElement(
            'table',
            null,
            React.createElement(
              'thead',
              null,
              React.createElement(
                'tr',
                null,
                ...columns.map((c: any) => React.createElement('th', { key: c.key }, c.label))
              )
            ),
            React.createElement(
              'tbody',
              null,
              ...rows.map((row: any, i: number) =>
                React.createElement(
                  'tr',
                  { key: i },
                  ...columns.map((c: any) =>
                    React.createElement(
                      'td',
                      { key: c.key },
                      c.render ? c.render(row[c.key], row) : String(row[c.key] ?? '')
                    )
                  )
                )
              )
            )
          )
    ),
  FormSection: ({ title, description, children, ...props }: any) =>
    React.createElement(
      'section',
      props,
      title ? React.createElement('h3', null, title) : null,
      description ? React.createElement('p', null, description) : null,
      children
    ),
  FormRow: ({ children, ...props }: any) => React.createElement('div', props, children),
  FormField: ({
    label,
    htmlFor,
    error,
    description,
    required,
    fullWidth,
    children,
    ...props
  }: any) =>
    React.createElement(
      'div',
      props,
      label ? React.createElement('label', { htmlFor }, label) : null,
      children,
      error ? React.createElement('span', { role: 'alert' }, error) : null,
      !error && description ? React.createElement('span', null, description) : null
    ),
  // Real URL-filter setter so list pages keep writing filters to the query string.
  useFilterParamSetter:
    (
      setSearchParams: (
        update: (prev: URLSearchParams) => URLSearchParams,
        options: { replace: boolean }
      ) => void,
      { resetPage = false }: { resetPage?: boolean } = {}
    ) =>
    (key: string, value: string) =>
      setSearchParams(
        prev => {
          const next = new URLSearchParams(prev);
          if (value && value !== 'all') {
            next.set(key, value);
          } else {
            next.delete(key);
          }
          if (resetPage) {
            next.delete('page');
          }
          return next;
        },
        { replace: true }
      ),
  // ADS-586: useConfirm / ConfirmDialog mocks so tests can intercept the
  // promise-based confirm flow without rendering the real modal. Default
  // returns `true` so existing flows don't break.
  useConfirm: () => ({
    isOpen: false,
    confirm: vi.fn().mockResolvedValue(true),
    confirmProps: {
      isOpen: false,
      onClose: () => {},
      onConfirm: () => {},
      message: '',
    },
  }),
  ConfirmDialog: () => null,
  // Render Modal contents inline when open so tests can interact with the
  // form fields without needing a portal target. Matching the real Modal
  // API ensures pages that depend on `title` get the heading rendered.
  Modal: ({
    isOpen,
    title,
    children,
    footer,
    fullScreenOnPhones,
  }: {
    isOpen: boolean;
    title?: string;
    children: React.ReactNode;
    footer?: React.ReactNode;
    fullScreenOnPhones?: boolean;
  }) =>
    isOpen
      ? React.createElement(
          'div',
          { role: 'dialog', 'data-full-screen-on-phones': fullScreenOnPhones ? 'true' : undefined },
          title ? React.createElement('h2', null, title) : null,
          children,
          footer ? React.createElement('div', { 'data-testid': 'modal-footer' }, footer) : null
        )
      : null,
  // Shared Tabs: tablist of tab buttons plus the active tabpanel.
  Tabs: ({
    tabs,
    value,
    onChange,
    'aria-label': ariaLabel,
  }: {
    tabs: Array<{ id: string; label: React.ReactNode; content: React.ReactNode }>;
    value: string;
    onChange: (id: string) => void;
    'aria-label'?: string;
  }) =>
    React.createElement(
      'div',
      null,
      React.createElement(
        'div',
        { role: 'tablist', 'aria-label': ariaLabel },
        ...tabs.map(tab =>
          React.createElement(
            'button',
            {
              key: tab.id,
              type: 'button',
              role: 'tab',
              'aria-selected': tab.id === value,
              onClick: () => onChange(tab.id),
            },
            tab.label
          )
        )
      ),
      ...tabs
        .filter(tab => tab.id === value)
        .map(tab => React.createElement('div', { key: tab.id, role: 'tabpanel' }, tab.content))
    ),
  // Shared Stepper: ordered list of step titles with the current step marked.
  Stepper: ({
    steps,
    activeStep,
  }: {
    steps: Array<{ id: string; title: string }>;
    activeStep: number;
  }) =>
    React.createElement(
      'ol',
      null,
      ...steps.map((step, index) =>
        React.createElement(
          'li',
          { key: step.id, 'aria-current': index === activeStep ? 'step' : undefined },
          step.title
        )
      )
    ),
  InstallPwaBanner: () => null,
  // ADS C4-5: rendered by lib.auth SanctionBannerHost; tests don't exercise sanctions.
  SanctionBanner: () => null,
  // AGPL-3.0 section 13 footer link; the real component is covered in lib.components.
  SourceCodeLink: () =>
    React.createElement(
      'a',
      { href: 'https://github.com/ideaSquared/adopt-dont-shop' },
      'Source code'
    ),
  SkipLink: ({
    href = '#main-content',
    children = 'Skip to main content',
  }: {
    href?: string;
    children?: React.ReactNode;
  }) => React.createElement('a', { href }, children),
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    message: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  }),
  Toaster: () => null,
  // ADS-1343: PetCard renders pet photos through ProgressiveImage. The real
  // component lazy-loads via IntersectionObserver, which isn't useful in
  // jsdom; render a plain <img> so tests can assert on src/alt directly.
  ProgressiveImage: ({ src, alt, className }: { src: string; alt: string; className?: string }) =>
    React.createElement('img', { src, alt, className }),
}));
