import '@testing-library/jest-dom';
import React from 'react';
import { expect, afterEach, vi } from 'vitest';
import { getStatusDisplay, type StatusKind } from '@adopt-dont-shop/lib.types';
import { cleanup } from '@testing-library/react';
import * as matchers from '@testing-library/jest-dom/matchers';
import { ReadableStream, WritableStream, TransformStream } from 'node:stream/web';

// MSW 2.x requires the Web Streams API, which jsdom does not provide
Object.assign(globalThis, { ReadableStream, WritableStream, TransformStream });

// Extend Vitest's expect with @testing-library/jest-dom matchers
expect.extend(matchers);

// Cleanup after each test
afterEach(() => {
  cleanup();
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

// Mock Image constructor for preloading tests
global.Image = class MockImage {
  constructor() {
    setTimeout(() => {
      if (this.onload) {
        this.onload(new Event('load'));
      }
    }, 100);
  }
  onload: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  src: string = '';
} as any;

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
const StubDropdownMenu = ({
  triggerLabel,
  items,
  trigger,
  header,
  disabled,
}: StubDropdownMenuProps) => {
  const [open, setOpen] = React.useState(false);
  const triggerProps = {
    'aria-haspopup': 'menu',
    'aria-expanded': open,
    disabled,
    onClick: () => setOpen(current => !current),
  };
  return React.createElement(
    'div',
    null,
    trigger
      ? React.cloneElement(trigger, {
          ...triggerProps,
          'aria-label': trigger.props['aria-label'] ?? triggerLabel,
        })
      : React.createElement('button', { type: 'button', ...triggerProps }, triggerLabel),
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
  lightTheme: {},
  darkTheme: {},
  ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
  Container: ({ children, ...props }: React.ComponentPropsWithoutRef<'div'>) =>
    React.createElement('div', props, children),
  Stack: ({ children, ...props }: React.ComponentPropsWithoutRef<'div'>) =>
    React.createElement('div', props, children),
  Card: ({ children, ...props }: React.ComponentPropsWithoutRef<'div'>) =>
    React.createElement('div', props, children),
  CardHeader: ({ children, ...props }: React.ComponentPropsWithoutRef<'div'>) =>
    React.createElement('div', props, children),
  CardContent: ({ children, ...props }: React.ComponentPropsWithoutRef<'div'>) =>
    React.createElement('div', props, children),
  // ADS-B3: shared Badge now backs the admin status pills (Audit, Messages).
  // Mirror the real component's text output + status role; badge-specific props
  // (variant/size/etc.) are dropped so they don't leak onto the DOM node.
  Badge: ({
    children,
    'data-testid': testId,
  }: {
    children?: React.ReactNode;
    variant?: string;
    'data-testid'?: string;
    [k: string]: unknown;
  }) => React.createElement('span', { role: 'status', 'data-testid': testId }, children),
  EmptyState: ({
    title,
    description,
    ...props
  }: {
    title: string;
    description?: string;
    [k: string]: unknown;
  }) =>
    React.createElement(
      'div',
      { role: 'status', ...props },
      React.createElement('h3', null, title),
      description ? React.createElement('p', null, description) : null
    ),
  // ADS-B4: shared error state. Mirrors the real title/message/retry surface so
  // pages adopting QueryBoundary render an accessible alert with a retry action.
  ErrorState: ({
    title = 'Something went wrong',
    message,
    onRetry,
  }: {
    title?: string;
    message?: string;
    onRetry?: () => void;
    [k: string]: unknown;
  }) =>
    React.createElement(
      'div',
      { role: 'alert' },
      React.createElement('h3', null, title),
      message ? React.createElement('p', null, message) : null,
      onRetry
        ? React.createElement('button', { type: 'button', onClick: onRetry }, 'Try again')
        : null
    ),
  // ADS-B4: shared query boundary. Faithful branch order (loading → error →
  // empty → children); pages pass explicit fallbacks.
  QueryBoundary: ({
    isLoading,
    isError,
    isEmpty,
    children,
    loadingFallback,
    errorFallback,
    emptyFallback,
  }: {
    isLoading?: boolean;
    isError?: boolean;
    isEmpty?: boolean;
    children?: React.ReactNode;
    loadingFallback?: React.ReactNode;
    errorFallback?: React.ReactNode;
    emptyFallback?: React.ReactNode;
    [k: string]: unknown;
  }) => {
    if (isLoading) {
      return loadingFallback ?? null;
    }
    if (isError) {
      return errorFallback ?? null;
    }
    if (isEmpty) {
      return emptyFallback ?? null;
    }
    return children;
  },
  FormSection: ({
    title,
    description,
    children,
    ...props
  }: {
    title?: string;
    description?: string;
    children: React.ReactNode;
    [k: string]: unknown;
  }) =>
    React.createElement(
      'section',
      props,
      title ? React.createElement('h3', null, title) : null,
      description ? React.createElement('p', null, description) : null,
      children
    ),
  FormRow: ({ children, ...props }: React.ComponentPropsWithoutRef<'div'>) =>
    React.createElement('div', props, children),
  FormField: ({
    label,
    htmlFor,
    error,
    description,
    children,
    ...props
  }: {
    label?: string;
    htmlFor?: string;
    error?: string;
    description?: string;
    children: React.ReactNode;
    [k: string]: unknown;
  }) =>
    React.createElement(
      'div',
      props,
      label ? React.createElement('label', { htmlFor }, label) : null,
      children,
      error ? React.createElement('span', { role: 'alert' }, error) : null,
      description ? React.createElement('span', null, description) : null
    ),
  Button: ({
    children,
    startIcon,
    endIcon,
    ...props
  }: React.ComponentPropsWithoutRef<'button'> & {
    startIcon?: React.ReactNode;
    endIcon?: React.ReactNode;
  }) => React.createElement('button', props, startIcon, children, endIcon),
  Text: ({ children, ...props }: React.ComponentPropsWithoutRef<'span'>) =>
    React.createElement('span', props, children),
  Heading: ({ children, ...props }: React.ComponentPropsWithoutRef<'h1'>) =>
    React.createElement('h1', props, children),
  Input: (props: React.ComponentPropsWithoutRef<'input'>) => React.createElement('input', props),
  // ADS-1136: shared SearchToolbar now backs the admin filter bars (Analytics,
  // Audit, Messages). Mirror the real component's observable contract — a
  // labelled search field (only when onSearchChange is given), one control per
  // filterConfig entry driving onFilterChange(name, value), the pluralised
  // result-count live region, and removable active-filter chips — using plain
  // DOM so migrated pages keep their filter→query behaviour under test.
  SearchToolbar: ({
    searchValue,
    onSearchChange,
    searchPlaceholder,
    searchLabel = 'Search',
    filterConfig,
    filters,
    onFilterChange,
    activeFilters = [],
    onRemoveFilter,
    resultCount,
    resultNoun = 'result',
    className,
    'data-testid': testId,
  }: {
    searchValue?: string;
    onSearchChange?: (value: string) => void;
    searchPlaceholder?: string;
    searchLabel?: string;
    filterConfig?: Array<{
      name: string;
      label: string;
      type: 'text' | 'date' | 'select' | 'checkbox';
      options?: Array<{ value: string; label: string }>;
    }>;
    filters?: Record<string, string | boolean | number | undefined>;
    onFilterChange?: (name: string, value: string | boolean) => void;
    activeFilters?: Array<{ name: string; label: string; value: string }>;
    onRemoveFilter?: (name: string) => void;
    resultCount?: number;
    resultNoun?: string;
    className?: string;
    'data-testid'?: string;
  }) => {
    const children: React.ReactNode[] = [];

    if (onSearchChange) {
      children.push(
        React.createElement('input', {
          key: '__search',
          type: 'search',
          'aria-label': searchLabel,
          placeholder: searchPlaceholder,
          value: searchValue ?? '',
          onChange: (e: React.ChangeEvent<HTMLInputElement>) => onSearchChange(e.target.value),
        })
      );
    }

    if (resultCount !== undefined) {
      children.push(
        React.createElement(
          'p',
          { key: '__count', role: 'status', 'aria-live': 'polite' },
          `${resultCount} ${resultCount === 1 ? resultNoun : `${resultNoun}s`}`
        )
      );
    }

    if (filterConfig && filters && onFilterChange) {
      filterConfig.forEach(cfg => {
        const value = filters[cfg.name];
        if (cfg.type === 'select') {
          children.push(
            React.createElement(
              'select',
              {
                key: cfg.name,
                'aria-label': cfg.label,
                value: typeof value === 'string' ? value : '',
                onChange: (e: React.ChangeEvent<HTMLSelectElement>) =>
                  onFilterChange(cfg.name, e.target.value),
              },
              ...(cfg.options ?? []).map(o =>
                React.createElement('option', { key: o.value, value: o.value }, o.label)
              )
            )
          );
          return;
        }
        if (cfg.type === 'checkbox') {
          children.push(
            React.createElement('input', {
              key: cfg.name,
              type: 'checkbox',
              'aria-label': cfg.label,
              checked: !!value,
              onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                onFilterChange(cfg.name, e.target.checked),
            })
          );
          return;
        }
        children.push(
          React.createElement('input', {
            key: cfg.name,
            type: cfg.type,
            'aria-label': cfg.label,
            value: typeof value === 'string' ? value : '',
            onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
              onFilterChange(cfg.name, e.target.value),
          })
        );
      });
    }

    activeFilters.forEach(f => {
      children.push(
        React.createElement('span', { key: `chip-${f.name}` }, `${f.label}: ${f.value}`)
      );
      if (onRemoveFilter) {
        children.push(
          React.createElement(
            'button',
            {
              key: `remove-${f.name}`,
              type: 'button',
              'aria-label': `Remove filter ${f.label}: ${f.value}`,
              onClick: () => onRemoveFilter(f.name),
            },
            '×'
          )
        );
      }
    });

    return React.createElement(
      'div',
      { role: 'search', className, 'data-testid': testId },
      ...children
    );
  },
  // ADS-1085: shared DataTable now backs the admin list pages. Mirror the real
  // key/label/render column contract plus row-click, per-row + header select-all
  // selection, loading and empty states so migrated pages keep their table
  // behaviour under test.
  DataTable: ({
    columns,
    rows,
    loading,
    emptyMessage,
    selectable,
    selectedIds,
    onSelectionChange,
    getRowId,
    onRowClick,
    page,
    total,
    pageSize = 25,
    onPageChange,
  }: {
    columns: Array<{
      key: string;
      label?: React.ReactNode;
      render?: (value: unknown, row: Record<string, unknown>) => React.ReactNode;
    }>;
    rows: Array<Record<string, unknown>>;
    loading?: boolean;
    emptyMessage?: string;
    selectable?: boolean;
    selectedIds?: Iterable<string>;
    onSelectionChange?: (ids: string[]) => void;
    getRowId?: (row: Record<string, unknown>) => string;
    onRowClick?: (row: Record<string, unknown>) => void;
    page?: number;
    total?: number;
    pageSize?: number;
    onPageChange?: (page: number) => void;
    [k: string]: unknown;
  }) => {
    const rowKey = (row: Record<string, unknown>, index: number): string =>
      getRowId ? getRowId(row) : String(index);
    const selected = new Set<string>(selectedIds ? Array.from(selectedIds) : []);
    const toggle = (id: string): void => {
      const next = new Set(selected);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      onSelectionChange?.(Array.from(next));
    };
    const rowIds = rows.map((row, index) => rowKey(row, index));
    const allSelected = rowIds.length > 0 && rowIds.every(id => selected.has(id));
    const toggleAll = (): void => {
      const next = new Set(selected);
      if (allSelected) {
        rowIds.forEach(id => next.delete(id));
      } else {
        rowIds.forEach(id => next.add(id));
      }
      onSelectionChange?.(Array.from(next));
    };
    const columnCount = columns.length + (selectable ? 1 : 0);

    const bodyRows = loading
      ? [
          React.createElement(
            'tr',
            { key: 'loading', 'aria-hidden': 'true', 'data-testid': 'skeleton-row' },
            ...Array.from({ length: columnCount }, (_, i) => React.createElement('td', { key: i }))
          ),
        ]
      : rows.length === 0
        ? [
            React.createElement(
              'tr',
              { key: 'empty' },
              React.createElement('td', { colSpan: columnCount }, emptyMessage ?? 'No data')
            ),
          ]
        : rows.map((row, index) => {
            const id = rowKey(row, index);
            return React.createElement(
              'tr',
              { key: id, onClick: onRowClick ? () => onRowClick(row) : undefined },
              selectable
                ? React.createElement(
                    'td',
                    {
                      key: '__select',
                      onClick: (e: React.MouseEvent) => e.stopPropagation(),
                    },
                    React.createElement('input', {
                      type: 'checkbox',
                      checked: selected.has(id),
                      onChange: () => toggle(id),
                      'aria-label': `Select row ${id}`,
                    })
                  )
                : null,
              ...columns.map(col =>
                React.createElement(
                  'td',
                  { key: col.key },
                  col.render ? col.render(row[col.key], row) : (row[col.key] as React.ReactNode)
                )
              )
            );
          });

    // Controlled (server-side) pagination, as the real table renders it: a
    // Prev / "Page X of Y" / Next bar once there is more than one page.
    const pageCount =
      page !== undefined && total !== undefined && onPageChange
        ? Math.max(1, Math.ceil(total / pageSize))
        : 1;
    const pager =
      pageCount > 1 && page !== undefined && onPageChange
        ? React.createElement(
            'div',
            null,
            React.createElement(
              'button',
              { type: 'button', disabled: page <= 1, onClick: () => onPageChange(page - 1) },
              'Prev'
            ),
            React.createElement('span', null, `Page ${page} of ${pageCount}`),
            React.createElement(
              'button',
              {
                type: 'button',
                disabled: page >= pageCount,
                onClick: () => onPageChange(page + 1),
              },
              'Next'
            )
          )
        : null;

    const table = React.createElement(
      'table',
      { 'data-testid': 'data-table' },
      React.createElement(
        'thead',
        null,
        React.createElement(
          'tr',
          null,
          selectable
            ? React.createElement(
                'th',
                { key: '__select' },
                React.createElement('input', {
                  type: 'checkbox',
                  'aria-label': 'Select all',
                  checked: allSelected,
                  onChange: toggleAll,
                })
              )
            : null,
          ...columns.map(col => React.createElement('th', { key: col.key }, col.label))
        )
      ),
      React.createElement('tbody', null, ...bodyRows)
    );
    return React.createElement(React.Fragment, null, table, pager);
  },
  // Mirrors the real Modal's accessible output: nothing when closed; otherwise a
  // dialog named by its title (as an aria-label, so the title text is not repeated
  // in the DOM), a "Close modal" button, the body and footer.
  Modal: ({
    isOpen,
    onClose,
    title,
    children,
    header,
    footer,
    showCloseButton = true,
    closeOnEscape = true,
    fullScreenOnPhones = false,
    'data-testid': testId,
  }: {
    isOpen: boolean;
    onClose: () => void;
    title?: string;
    children?: React.ReactNode;
    header?: React.ReactNode;
    footer?: React.ReactNode;
    showCloseButton?: boolean;
    closeOnEscape?: boolean;
    fullScreenOnPhones?: boolean;
    'data-testid'?: string;
    [k: string]: unknown;
  }) =>
    isOpen
      ? React.createElement(
          'div',
          {
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': title,
            'data-testid': testId,
            'data-full-screen-on-phones': fullScreenOnPhones ? 'true' : undefined,
            onKeyDown: (e: React.KeyboardEvent) => {
              if (e.key === 'Escape' && closeOnEscape) {
                onClose();
              }
            },
          },
          header ?? null,
          children,
          showCloseButton
            ? React.createElement(
                'button',
                { type: 'button', onClick: onClose, 'aria-label': 'Close modal' },
                '×'
              )
            : null,
          footer
        )
      : null,
  TextArea: ({
    label,
    id,
    error,
    helperText,
    required,
    fullWidth: _fullWidth,
    state: _state,
    variant: _variant,
    size: _size,
    ...props
  }: React.ComponentPropsWithoutRef<'textarea'> & {
    label?: string;
    error?: string;
    helperText?: string;
    fullWidth?: boolean;
    state?: string;
    variant?: string;
    size?: string;
  }) =>
    React.createElement(
      'div',
      null,
      label ? React.createElement('label', { htmlFor: id }, label) : null,
      React.createElement('textarea', {
        id,
        required,
        'aria-required': required ? true : undefined,
        ...props,
      }),
      error
        ? React.createElement('span', { role: 'alert' }, error)
        : helperText
          ? React.createElement('span', null, helperText)
          : null
    ),
  SelectInput: ({
    label,
    id,
    value,
    onChange,
    options = [],
    helperText,
    error,
    required,
    disabled,
    'data-testid': testId,
    fullWidth: _fullWidth,
    state: _state,
    placeholder: _placeholder,
    ...props
  }: {
    label?: string;
    id?: string;
    value?: string;
    onChange?: (v: string) => void;
    options?: Array<{ value: string; label: string }>;
    helperText?: string;
    error?: string;
    required?: boolean;
    disabled?: boolean;
    'data-testid'?: string;
    fullWidth?: boolean;
    state?: string;
    placeholder?: string;
  }) => {
    const inputId = id ?? testId ?? (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined);
    return React.createElement(
      'div',
      null,
      label && React.createElement('label', { htmlFor: inputId }, label, required ? ' *' : null),
      React.createElement(
        'select',
        {
          id: inputId,
          value,
          disabled,
          'data-testid': testId,
          onChange: (e: React.ChangeEvent<HTMLSelectElement>) => onChange?.(e.target.value),
          ...props,
        },
        options.map(o => React.createElement('option', { key: o.value, value: o.value }, o.label))
      ),
      error
        ? React.createElement('span', { role: 'alert' }, error)
        : helperText
          ? React.createElement('span', null, helperText)
          : null
    );
  },
  CheckboxInput: ({
    label,
    checked,
    defaultChecked,
    description,
    disabled,
    id,
    onChange,
    required,
    error,
    helperText,
    'data-testid': testId,
    ...props
  }: {
    label?: string;
    checked?: boolean;
    defaultChecked?: boolean;
    description?: string;
    disabled?: boolean;
    id?: string;
    onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
    required?: boolean;
    error?: string;
    helperText?: string;
    'data-testid'?: string;
    [key: string]: unknown;
  }) => {
    const inputId =
      id ?? (label ? `checkbox-${label.toLowerCase().replace(/\s+/g, '-')}` : undefined);
    return React.createElement(
      'div',
      null,
      React.createElement('input', {
        type: 'checkbox',
        id: inputId,
        checked,
        defaultChecked,
        disabled,
        required,
        'aria-required': required ? true : undefined,
        'data-testid': testId,
        onChange,
        ...props,
      }),
      label && React.createElement('label', { htmlFor: inputId }, label),
      description ? React.createElement('p', null, description) : null,
      error
        ? React.createElement('span', { role: 'alert' }, error)
        : helperText
          ? React.createElement('span', null, helperText)
          : null
    );
  },
  // Shared app-shell components: pass-through boundary, minimal 404.
  ErrorBoundary: ({ children }: { children?: React.ReactNode }) => children,
  NotFoundPage: () => React.createElement('h1', null, '404'),
  Spinner: () => React.createElement('div', { 'aria-label': 'loading' }),
  Skeleton: ({ width, height, radius, className, style, ...props }: Record<string, unknown>) =>
    React.createElement('div', {
      'aria-hidden': 'true',
      style: { width, height, borderRadius: radius, ...((style as React.CSSProperties) ?? {}) },
      ...props,
    }),
  SkeletonText: ({ lines = 3 }: { lines?: number }) =>
    React.createElement(
      'div',
      { 'aria-hidden': 'true' },
      ...Array.from({ length: lines as number }, (_, i) => React.createElement('div', { key: i }))
    ),
  SkeletonTableRow: ({
    columnCount,
    hasCheckbox,
  }: {
    columnCount: number;
    hasCheckbox?: boolean;
  }) =>
    React.createElement(
      'tr',
      { 'aria-hidden': 'true', 'data-testid': 'skeleton-row' },
      hasCheckbox ? React.createElement('td', { key: 'cb' }) : null,
      ...Array.from({ length: columnCount as number }, (_, i) =>
        React.createElement('td', { key: i })
      )
    ),
  SkeletonCard: ({ lines = 3, showAvatar }: { lines?: number; showAvatar?: boolean }) =>
    React.createElement(
      'div',
      { 'aria-hidden': 'true' },
      showAvatar ? React.createElement('div', { key: 'avatar' }) : null,
      React.createElement(
        'div',
        { key: 'text' },
        ...Array.from({ length: lines as number }, (_, i) => React.createElement('div', { key: i }))
      )
    ),
  Avatar: ({ name = '', initials }: { name?: string; initials?: string }) =>
    React.createElement(
      'span',
      null,
      initials ??
        name
          .split(' ')
          .map(part => part[0])
          .join('')
          .toUpperCase()
          .slice(0, 2)
    ),
  // Mirrors the real Alert: an alert-role region with optional title and body.
  Alert: ({ children, title }: { children?: React.ReactNode; title?: string }) =>
    React.createElement(
      'div',
      { role: 'alert' },
      title ? React.createElement('strong', null, title) : null,
      children
    ),
  // Mirrors the real Tabs: a tablist of role="tab" buttons and the active panel.
  Tabs: ({
    tabs,
    value,
    onChange,
    'aria-label': ariaLabel,
  }: {
    tabs: ReadonlyArray<{ id: string; label: React.ReactNode; content: React.ReactNode }>;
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
      React.createElement(
        'div',
        { role: 'tabpanel' },
        tabs.find(tab => tab.id === value)?.content ?? null
      )
    ),
  DateTime: ({ value }: { value: string }) => React.createElement('span', null, value),
  // ADS-1079: shared MetricCard now backs the admin stat tiles (Analytics,
  // Messages). Mirror the real formatting so tests asserting on grouped values
  // (e.g. '12,543') and helper/delta text keep working.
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
  ConfirmDialog: ({ children, ...props }: React.ComponentPropsWithoutRef<'div'>) =>
    React.createElement('div', props, children),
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
  // ADS C4-5: rendered by lib.auth SanctionBannerHost; tests don't exercise sanctions.
  SanctionBanner: () => null,
  // ADS-585: useConfirm mock returns both `confirm` and `confirmProps` so tests
  // covering pages that spread `confirmProps` into ConfirmDialog don't crash.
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
  // ADS-741: real debounce hook so search inputs in list pages can be exercised.
  useDebouncedValue: <T>(value: T, delayMs: number = 300): T => {
    const [debounced, setDebounced] = React.useState<T>(value);
    React.useEffect(() => {
      const t = setTimeout(() => setDebounced(value), delayMs);
      return () => clearTimeout(t);
    }, [value, delayMs]);
    return debounced;
  },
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
  // ADS-585: toast.* is the replacement for native window.alert in app.admin.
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
  useToast: () => {
    const [toasts, setToasts] = React.useState<
      Array<{ id: string; message: string; type: string }>
    >([]);
    const showToast = React.useCallback((message: string, type: string) => {
      const id = String(Date.now() + Math.random());
      setToasts(prev => [...prev, { id, message, type }]);
    }, []);
    const hideToast = React.useCallback((id: string) => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, []);
    return { toasts, showToast, hideToast };
  },
  Toast: ({
    message,
    ...props
  }: {
    message: string;
    id: string;
    type: string;
    onClose: (id: string) => void;
    position: string;
  }) => React.createElement('div', { role: 'status', ...props }, message),
  // EntityInspector — minimal mock that renders the header, every tab as a
  // role="tab" button, the close button (if onClose provided), and the
  // active tab body. Mirrors the real component's a11y surface so tests
  // that find tabs by role/name keep working.
  EntityInspector: ({
    header,
    tabs,
    defaultTabId,
    resetTabsOnKeyChange,
    onTabChange,
    onClose,
    closeLabel,
    'data-testid': testId,
  }: {
    header: React.ReactNode;
    tabs: ReadonlyArray<{ id: string; label: string; content: React.ReactNode }>;
    defaultTabId?: string;
    resetTabsOnKeyChange?: string | number;
    onTabChange?: (tabId: string) => void;
    onClose?: () => void;
    closeLabel?: string;
    'data-testid'?: string;
  }) => {
    const initialId =
      defaultTabId && tabs.some(t => t.id === defaultTabId) ? defaultTabId : (tabs[0]?.id ?? null);
    const [activeId, setActiveId] = React.useState<string | null>(initialId);
    // Mirrors the real component: the selection resets only when the inspected
    // entity (`resetTabsOnKeyChange`) or `defaultTabId` changes, never because
    // `tabs` is a new array on an ordinary re-render.
    React.useEffect(() => {
      setActiveId(
        defaultTabId && tabs.some(t => t.id === defaultTabId) ? defaultTabId : (tabs[0]?.id ?? null)
      );
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [resetTabsOnKeyChange, defaultTabId]);
    const active = tabs.find(t => t.id === activeId) ?? null;
    return React.createElement(
      'div',
      { 'data-testid': testId },
      React.createElement('div', { key: 'header' }, header),
      onClose
        ? React.createElement(
            'button',
            {
              key: 'close',
              type: 'button',
              onClick: onClose,
              'aria-label': closeLabel ?? 'Close inspector',
            },
            '✕'
          )
        : null,
      React.createElement(
        'div',
        { key: 'tabs', role: 'tablist' },
        ...tabs.map(t =>
          React.createElement(
            'button',
            {
              key: t.id,
              type: 'button',
              role: 'tab',
              'aria-selected': t.id === activeId,
              onClick: () => {
                setActiveId(t.id);
                onTabChange?.(t.id);
              },
            },
            t.label
          )
        )
      ),
      React.createElement('div', { key: 'panel', role: 'tabpanel' }, active?.content ?? null)
    );
  },
}));
