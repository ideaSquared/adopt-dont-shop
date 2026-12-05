/**
 * ADS-583: rescue staff need a way to mark conversations as resolved.
 *
 * Behaviour under test:
 * - The Active tab is the default view.
 * - When the active conversation is loaded and the viewer has chat-management
 *   permission, a "Mark resolved" action appears.
 * - Clicking "Mark resolved" opens a useConfirm modal; confirming calls
 *   updateConversationStatus with 'archived'.
 * - Switching to Resolved shows the resolved conversation; switching back
 *   to Active hides it.
 * - Filter selection persists in localStorage across mounts.
 */
import React, { useState } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { Conversation } from '@adopt-dont-shop/lib.chat';

type ConfirmOptions = {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'danger' | 'warning' | 'info';
};

vi.mock('@adopt-dont-shop/lib.components', async () => {
  type Resolver = (v: boolean) => void;
  const useConfirm = () => {
    const [isOpen, setIsOpen] = useState(false);
    const [opts, setOpts] = useState<ConfirmOptions>({ message: '' });
    const [resolver, setResolver] = useState<{ resolve: Resolver } | null>(null);

    const confirm = (o: ConfirmOptions) => {
      setOpts(o);
      setIsOpen(true);
      return new Promise<boolean>(resolve => {
        setResolver({ resolve });
      });
    };
    const onClose = () => {
      setIsOpen(false);
      resolver?.resolve(false);
      setResolver(null);
    };
    const onConfirm = () => {
      setIsOpen(false);
      resolver?.resolve(true);
      setResolver(null);
    };
    return {
      confirm,
      confirmProps: { isOpen, onClose, onConfirm, ...opts },
    };
  };

  const ConfirmDialog = (props: {
    isOpen: boolean;
    onClose: () => void;
    onConfirm: () => void;
    title?: string;
    message: string;
    confirmText?: string;
    cancelText?: string;
    'data-testid'?: string;
  }) => {
    if (!props.isOpen) {
      return null;
    }
    return (
      <div role="dialog" data-testid={props['data-testid']}>
        <h2>{props.title}</h2>
        <p>{props.message}</p>
        <button onClick={props.onClose}>{props.cancelText ?? 'Cancel'}</button>
        <button onClick={props.onConfirm}>{props.confirmText ?? 'Confirm'}</button>
      </div>
    );
  };

  const Button = (props: {
    children?: React.ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    variant?: string;
    size?: string;
    type?: 'button' | 'submit' | 'reset';
  }) => (
    <button type={props.type ?? 'button'} onClick={props.onClick} disabled={props.disabled}>
      {props.children}
    </button>
  );

  const toast = { success: vi.fn(), error: vi.fn() };

  const Spinner = () => <div role="progressbar" aria-label="Loading" />;

  const PageHeader = (props: {
    title: React.ReactNode;
    description?: React.ReactNode;
    actions?: React.ReactNode;
  }) => (
    <header>
      <h1>{props.title}</h1>
      <p>{props.description}</p>
      {props.actions}
    </header>
  );

  const Alert = (props: { children?: React.ReactNode }) => <div role="alert">{props.children}</div>;

  const Tabs = (props: {
    tabs: Array<{ id: string; label: React.ReactNode; content: React.ReactNode }>;
    value: string;
    onChange: (id: string) => void;
    'aria-label'?: string;
  }) => (
    <div>
      <div role="tablist" aria-label={props['aria-label']}>
        {props.tabs.map(tab => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={tab.id === props.value}
            onClick={() => props.onChange(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {props.tabs
        .filter(tab => tab.id === props.value)
        .map(tab => (
          <div key={tab.id} role="tabpanel">
            {tab.content}
          </div>
        ))}
    </div>
  );

  return { useConfirm, ConfirmDialog, Button, Spinner, toast, PageHeader, Alert, Tabs };
});

// lib.chat renders the conversation rows and the chat window from the
// useChat context. For these tests we replace those with light test doubles
// so we can drive the page from the conversations + active conversation
// state, without spinning up a real socket or provider.
const mockedUseChat = vi.fn();
vi.mock('@adopt-dont-shop/lib.chat', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.chat')>(
    '@adopt-dont-shop/lib.chat'
  );

  const ConversationList = ({ filter }: { filter?: 'active' | 'resolved' | 'all' }) => {
    const ctx = mockedUseChat();
    const visible = (ctx.conversations as Conversation[]).filter(c => {
      if (filter === 'resolved') {
        return c.status === 'archived' || c.status === 'closed';
      }
      if (filter === 'active') {
        return !c.status || c.status === 'active';
      }
      return true;
    });
    return (
      <ul data-testid="conversation-list">
        {visible.map(c => (
          <li key={c.id} data-testid={`conv-${c.id}`}>
            {c.title ?? c.id}
          </li>
        ))}
      </ul>
    );
  };
  const ChatWindow = ({ headerActions }: { headerActions?: React.ReactNode }) => {
    const ctx = mockedUseChat();
    return (
      <div data-testid="chat-window">
        {ctx.activeConversation?.id ?? 'none'}
        {headerActions}
      </div>
    );
  };
  const ConnectionStatusBanner = () => {
    const { connectionStatus } = mockedUseChat();
    return connectionStatus === 'connected' ? null : (
      <div role="status">Chat connection: {connectionStatus}</div>
    );
  };
  return { ...actual, ConversationList, ChatWindow, ConnectionStatusBanner };
});

// useHasPermission is the gate. We replace it inline so we can grant or
// revoke chats.update per test.
const mockedUseHasPermission = vi.fn();
vi.mock('@adopt-dont-shop/lib.auth', () => ({
  useHasPermission: (permission: string) => mockedUseHasPermission(permission),
}));

vi.mock('@/contexts/ChatContext', () => ({
  useChat: () => mockedUseChat(),
}));

import Communication from './Communication';

type BuildOptions = {
  conversations?: Conversation[];
  activeConversation?: Conversation | null;
  hasPermission?: boolean;
  updateConversationStatus?: ReturnType<typeof vi.fn>;
  isLoading?: boolean;
  error?: string | null;
  connectionStatus?: string;
};

const baseConversation = (overrides: Partial<Conversation>): Conversation => ({
  id: 'conv-1',
  participants: [],
  unreadCount: 0,
  updatedAt: '2026-05-01T10:00:00Z',
  createdAt: '2026-05-01T10:00:00Z',
  isActive: true,
  status: 'active',
  ...overrides,
});

const setupHooks = (opts: BuildOptions = {}) => {
  const updateConversationStatus =
    opts.updateConversationStatus ?? vi.fn().mockResolvedValue(undefined);
  mockedUseHasPermission.mockReset();
  // ADS-757: hook returns { allowed, isLoading, error } shape.
  mockedUseHasPermission.mockImplementation(() => ({
    allowed: opts.hasPermission ?? true,
    isLoading: false,
    error: null,
  }));
  mockedUseChat.mockReset();
  mockedUseChat.mockReturnValue({
    conversations: opts.conversations ?? [],
    activeConversation: opts.activeConversation ?? null,
    setActiveConversation: vi.fn(),
    updateConversationStatus,
    isLoading: opts.isLoading ?? false,
    error: opts.error ?? null,
    connectionStatus: opts.connectionStatus ?? 'connected',
  });
  return { updateConversationStatus };
};

const renderPage = () =>
  render(
    <MemoryRouter>
      <Communication />
    </MemoryRouter>
  );

describe('Communication page - ADS-583 mark resolved', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('defaults to the Active filter on first mount', () => {
    setupHooks({
      conversations: [
        baseConversation({ id: 'a', title: 'Active thread', status: 'active' }),
        baseConversation({ id: 'b', title: 'Resolved thread', status: 'archived' }),
      ],
    });

    renderPage();

    const activeTab = screen.getByRole('tab', { name: /^active$/i });
    expect(activeTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('conv-a')).toBeInTheDocument();
    expect(screen.queryByTestId('conv-b')).not.toBeInTheDocument();
  });

  it('moves a conversation to Resolved after the user confirms "Mark resolved"', async () => {
    const active = baseConversation({ id: 'a', title: 'Open thread', status: 'active' });
    const { updateConversationStatus } = setupHooks({
      conversations: [active],
      activeConversation: active,
    });

    renderPage();

    fireEvent.click(screen.getByRole('button', { name: /mark resolved/i }));
    const dialog = await screen.findByTestId('mark-resolved-confirm');
    expect(dialog).toHaveTextContent(/resolved/i);

    // Confirm by clicking the dialog's confirm button.
    const dialogButtons = Array.from(dialog.querySelectorAll('button'));
    const confirmBtn = dialogButtons.find(b => b.textContent === 'Mark resolved');
    expect(confirmBtn).toBeDefined();
    fireEvent.click(confirmBtn!);

    await waitFor(() => {
      expect(updateConversationStatus).toHaveBeenCalledWith('a', 'archived');
    });
  });

  it('does not call updateConversationStatus when the confirmation is cancelled', async () => {
    const active = baseConversation({ id: 'a', title: 'Open thread', status: 'active' });
    const { updateConversationStatus } = setupHooks({
      conversations: [active],
      activeConversation: active,
    });

    renderPage();

    fireEvent.click(screen.getByRole('button', { name: /mark resolved/i }));
    const dialog = await screen.findByTestId('mark-resolved-confirm');
    const cancelBtn = Array.from(dialog.querySelectorAll('button')).find(
      b => b.textContent === 'Cancel'
    );
    fireEvent.click(cancelBtn!);

    await new Promise(r => setTimeout(r, 0));
    expect(updateConversationStatus).not.toHaveBeenCalled();
  });

  it('shows Reopen instead of Mark resolved when the active conversation is resolved', () => {
    const resolved = baseConversation({ id: 'a', title: 'Done thread', status: 'archived' });
    setupHooks({
      conversations: [resolved],
      activeConversation: resolved,
    });

    renderPage();

    expect(screen.queryByRole('button', { name: /mark resolved/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /reopen/i })).toBeInTheDocument();
  });

  it('reopens a resolved conversation when Reopen is clicked', async () => {
    const resolved = baseConversation({ id: 'a', title: 'Done thread', status: 'archived' });
    const { updateConversationStatus } = setupHooks({
      conversations: [resolved],
      activeConversation: resolved,
    });

    renderPage();

    fireEvent.click(screen.getByRole('button', { name: /reopen/i }));

    await waitFor(() => {
      expect(updateConversationStatus).toHaveBeenCalledWith('a', 'active');
    });
  });

  it('hides the resolve/reopen actions when the user lacks chat-management permission', () => {
    const active = baseConversation({ id: 'a', status: 'active' });
    setupHooks({
      conversations: [active],
      activeConversation: active,
      hasPermission: false,
    });

    renderPage();

    expect(screen.queryByRole('button', { name: /mark resolved/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reopen/i })).not.toBeInTheDocument();
  });

  // The chat service gates updateChatStatus on chats.read plus chats.update
  // within the chat's own rescue (or chat.moderate:any), so a chats.read holder
  // without chats.update must not see controls that would fail.
  it('shows the controls to a user holding chats.update', () => {
    const active = baseConversation({ id: 'a', status: 'active' });
    setupHooks({ conversations: [active], activeConversation: active });
    mockedUseHasPermission.mockImplementation((permission: string) => ({
      allowed: permission === 'chats.read' || permission === 'chats.update',
      isLoading: false,
      error: null,
    }));

    renderPage();

    expect(screen.getByRole('button', { name: /mark resolved/i })).toBeInTheDocument();
  });

  it('hides the controls from a chats.read holder without chats.update', () => {
    const active = baseConversation({ id: 'a', status: 'active' });
    const resolved = baseConversation({ id: 'b', status: 'archived' });
    setupHooks({ conversations: [active, resolved], activeConversation: active });
    mockedUseHasPermission.mockImplementation((permission: string) => ({
      allowed: permission === 'chats.read',
      isLoading: false,
      error: null,
    }));

    const { unmount } = renderPage();
    expect(screen.queryByRole('button', { name: /mark resolved/i })).not.toBeInTheDocument();
    unmount();

    mockedUseChat.mockReturnValue({ ...mockedUseChat(), activeConversation: resolved });
    renderPage();
    expect(screen.queryByRole('button', { name: /reopen/i })).not.toBeInTheDocument();
  });

  it('switches the visible list when the user toggles the Resolved filter', () => {
    setupHooks({
      conversations: [
        baseConversation({ id: 'a', title: 'Open thread', status: 'active' }),
        baseConversation({ id: 'b', title: 'Done thread', status: 'archived' }),
      ],
    });

    renderPage();

    fireEvent.click(screen.getByRole('tab', { name: /^resolved$/i }));

    expect(screen.queryByTestId('conv-a')).not.toBeInTheDocument();
    expect(screen.getByTestId('conv-b')).toBeInTheDocument();
  });

  it('persists the selected filter across re-mounts via localStorage', () => {
    setupHooks({
      conversations: [
        baseConversation({ id: 'a', title: 'Open thread', status: 'active' }),
        baseConversation({ id: 'b', title: 'Done thread', status: 'archived' }),
      ],
    });

    const { unmount } = renderPage();
    fireEvent.click(screen.getByRole('tab', { name: /^resolved$/i }));
    unmount();

    renderPage();
    expect(screen.getByRole('tab', { name: /^resolved$/i })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.queryByTestId('conv-a')).not.toBeInTheDocument();
    expect(screen.getByTestId('conv-b')).toBeInTheDocument();
  });
});

describe('Communication page - connection, loading and error states', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('shows the connection banner while the chat is not connected', () => {
    setupHooks({ connectionStatus: 'reconnecting' });

    renderPage();

    expect(screen.getByRole('status')).toHaveTextContent(/reconnecting/i);
  });

  it('hides the connection banner when connected', () => {
    setupHooks({ connectionStatus: 'connected' });

    renderPage();

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows a spinner instead of the chat while the first load is pending', () => {
    setupHooks({ isLoading: true, conversations: [] });

    renderPage();

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(screen.queryByTestId('conversation-list')).not.toBeInTheDocument();
  });

  it('keeps showing conversations while a background reload is pending', () => {
    setupHooks({ isLoading: true, conversations: [baseConversation({ id: 'a' })] });

    renderPage();

    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.getByTestId('conv-a')).toBeInTheDocument();
  });

  it('shows the chat error instead of the chat', () => {
    setupHooks({ error: 'Failed to load conversations' });

    renderPage();

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Error loading chat: Failed to load conversations'
    );
    expect(screen.queryByTestId('conversation-list')).not.toBeInTheDocument();
  });
});

describe('Communication page - phone layout', () => {
  const PHONE_QUERY = 'screen and (max-width: 768px)';
  const originalMatchMedia = window.matchMedia;

  const stubScreen = (isPhone: boolean) => {
    window.matchMedia = ((query: string) => ({
      matches: isPhone && query === PHONE_QUERY,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
  };

  beforeEach(() => {
    window.localStorage.clear();
  });
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  // Class names are not visible in tests. The phone layout wraps the list and the chat in one
  // sliding container that is the only child of the chat area; the wide layout puts them side by
  // side directly in the page.
  const isPhoneLayout = () => {
    const sharedWrapper = screen.getByTestId('chat-window').parentElement;
    return sharedWrapper?.parentElement?.children.length === 1;
  };

  it('uses the phone layout from the very first render on a phone', () => {
    stubScreen(true);
    setupHooks({ conversations: [baseConversation({ id: 'conv-1' })] });
    renderPage();
    expect(isPhoneLayout()).toBe(true);
  });

  it('uses the side-by-side layout on a wider screen', () => {
    stubScreen(false);
    setupHooks({ conversations: [baseConversation({ id: 'conv-1' })] });
    renderPage();
    expect(isPhoneLayout()).toBe(false);
  });
});
