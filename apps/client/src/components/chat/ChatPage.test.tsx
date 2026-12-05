import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router';
import { render, screen } from '@testing-library/react';
import { ChatPage } from './ChatPage';

const chatState = {
  conversations: [{ id: 'c1' }],
  activeConversation: null as { id: string } | null,
  setActiveConversation: vi.fn(),
  isLoading: false,
  error: null,
};

vi.mock('@/contexts/ChatContext', () => ({ useChat: () => chatState }));

vi.mock('@adopt-dont-shop/lib.auth', () => ({
  useAuth: () => ({ isAuthenticated: true }),
}));

vi.mock('@adopt-dont-shop/lib.chat', () => ({
  ChatWindow: () => <div>chat window</div>,
  ConnectionStatusBanner: () => null,
  ConversationList: () => <div>conversation list</div>,
}));

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path='/chat' element={<ChatPage />} />
        <Route path='/chat/:conversationId' element={<ChatPage />} />
      </Routes>
    </MemoryRouter>
  );

describe('ChatPage mobile layout', () => {
  it('flags the page heading as hidden-on-phones while a conversation is open', () => {
    chatState.activeConversation = { id: 'c1' };

    renderAt('/chat/c1');

    expect(screen.getByRole('heading', { name: 'Messages' }).parentElement).toHaveAttribute(
      'data-conversation-open',
      'true'
    );
  });

  it('keeps the page heading on the conversation list', () => {
    chatState.activeConversation = null;

    renderAt('/chat');

    expect(screen.getByRole('heading', { name: 'Messages' }).parentElement).toHaveAttribute(
      'data-conversation-open',
      'false'
    );
  });
});
