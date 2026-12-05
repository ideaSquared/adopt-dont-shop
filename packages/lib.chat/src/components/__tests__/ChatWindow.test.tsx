import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ChatWindow } from '../ChatWindow';
import {
  buildChatContextValue,
  buildTestConversation,
  renderWithChatContext,
} from '../../test-utils';

const PET_ID = '9ff53898-c5c6-4422-a245-54e52d4c4b78';

describe('ChatWindow header', () => {
  // jsdom has no layout, so it does not implement scrollIntoView.
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('links to the pet by name instead of showing its id', () => {
    renderWithChatContext(<ChatWindow />, {
      value: buildChatContextValue({
        activeConversation: buildTestConversation({
          rescueName: 'Paws Rescue',
          petId: PET_ID,
          petName: 'Buddy',
        }),
      }),
    });

    expect(screen.getByRole('link', { name: 'Buddy' })).toHaveAttribute('href', `/pets/${PET_ID}`);
    expect(screen.queryByText(new RegExp(PET_ID))).not.toBeInTheDocument();
  });

  it('still links to the pet when its name could not be resolved', () => {
    renderWithChatContext(<ChatWindow />, {
      value: buildChatContextValue({
        activeConversation: buildTestConversation({ rescueName: 'Paws Rescue', petId: PET_ID }),
      }),
    });

    expect(screen.getByRole('link', { name: 'this pet' })).toHaveAttribute(
      'href',
      `/pets/${PET_ID}`
    );
  });

  it('shows app-supplied header actions next to the conversation title', () => {
    renderWithChatContext(<ChatWindow headerActions={<button>Mark resolved</button>} />, {
      value: buildChatContextValue({
        activeConversation: buildTestConversation({ rescueName: 'Paws Rescue' }),
      }),
    });

    expect(screen.getByRole('button', { name: 'Mark resolved' })).toBeInTheDocument();
  });

  it('describes a conversation with no pet as general', () => {
    renderWithChatContext(<ChatWindow />, {
      value: buildChatContextValue({
        activeConversation: buildTestConversation({ rescueName: 'Paws Rescue' }),
      }),
    });

    expect(screen.getByText('General conversation')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});

describe('ChatWindow composer and scrolling', () => {
  const setPointer = (coarse: boolean) => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: coarse && query.includes('pointer: coarse'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      onchange: null,
      dispatchEvent: vi.fn(),
    }));
  };

  const renderOpenConversation = (sendMessage = vi.fn(async () => {})) => {
    renderWithChatContext(<ChatWindow />, {
      value: buildChatContextValue({
        activeConversation: buildTestConversation({ rescueName: 'Paws Rescue' }),
        sendMessage,
      }),
    });
    return sendMessage;
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const typeMessage = (text: string) =>
    fireEvent.change(screen.getByLabelText('Message input'), { target: { value: text } });

  it('sends the message when Enter is pressed with a mouse and keyboard', async () => {
    setPointer(false);
    const sendMessage = renderOpenConversation();
    typeMessage('Hello there');

    const notPrevented = fireEvent.keyDown(screen.getByLabelText('Message input'), {
      key: 'Enter',
    });

    expect(notPrevented).toBe(false);
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
  });

  it('leaves Enter alone to add a new line on a touch screen', () => {
    setPointer(true);
    const sendMessage = renderOpenConversation();
    typeMessage('Hello there');

    const notPrevented = fireEvent.keyDown(screen.getByLabelText('Message input'), {
      key: 'Enter',
    });

    expect(notPrevented).toBe(true);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('still sends from the Send button on a touch screen', async () => {
    setPointer(true);
    const sendMessage = renderOpenConversation();
    typeMessage('Hello there');

    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
  });

  it('keeps the page still when a conversation opens by scrolling only the message list', () => {
    setPointer(false);
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderOpenConversation();

    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('scrolls the nearest scrolling ancestor to the newest message when the list itself does not scroll', () => {
    setPointer(false);
    const scrollHeight = vi
      .spyOn(HTMLElement.prototype, 'scrollHeight', 'get')
      .mockReturnValue(1000);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
    const scroller = document.createElement('div');
    scroller.style.overflowY = 'auto';
    document.body.appendChild(scroller);

    renderWithChatContext(<ChatWindow />, {
      value: buildChatContextValue({
        activeConversation: buildTestConversation({ rescueName: 'Paws Rescue' }),
      }),
      container: scroller.appendChild(document.createElement('div')),
    });

    expect(scroller.scrollTop).toBe(scrollHeight.getMockImplementation()?.call(scroller) ?? 1000);
    scroller.remove();
  });
});
