import { Button, Spinner, getScrollBehavior } from '@adopt-dont-shop/lib.components';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router';
import { useChat } from '../context/use-chat';
import type { Conversation } from '../types';
import * as styles from './ChatWindow.css';
import { MessageInput } from './MessageInput';
import { MessageList } from './MessageList';
import { TypingIndicator } from './TypingIndicator';

type ChatWindowProps = {
  /**
   * Called when the user hits the mobile back button. After this callback
   * runs the component also clears the active conversation via useChat's
   * setActiveConversation. Apps that sync URL state (e.g. pop `/chat/:id`
   * back to `/chat`) do that navigation here.
   */
  onBack?: () => void;
  /** Actions for the open conversation (e.g. resolve), shown at the right of the header. */
  headerActions?: ReactNode;
};

// The message list normally scrolls itself, but when a parent does not bound its height (or
// an app wraps it in its own scrolling box) the nearest scrollable ancestor is the real scroller.
const findScroller = (start: HTMLElement): HTMLElement => {
  for (
    let node: HTMLElement | null = start;
    node && node !== document.body;
    node = node.parentElement
  ) {
    const { overflowY } = window.getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) {
      return node;
    }
  }
  return start;
};

const isTouchInput = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(pointer: coarse)').matches;

export function ChatWindow({ onBack, headerActions }: ChatWindowProps) {
  const {
    activeConversation,
    messages,
    isLoading,
    error,
    sendMessage,
    setActiveConversation,
    typingUsers,
    startTyping,
    stopTyping,
    toggleReaction,
    featureFlags,
  } = useChat();
  const { logEvent } = featureFlags;

  const [messageText, setMessageText] = useState('');
  const [isSending, setIsSending] = useState(false);

  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!autoScroll || !container) {
      return;
    }
    // Scroll the element that really scrolls (see findScroller); scrollIntoView would
    // also scroll the page behind it.
    const scroller = findScroller(container);
    scroller.scrollTo?.({ top: scroller.scrollHeight, behavior: getScrollBehavior() });
    if (!scroller.scrollTo) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  }, [messages, activeConversation, autoScroll]);

  // Track whether the reader is near the bottom, on whichever element scrolls.
  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) {
      return;
    }
    const scroller = findScroller(container);
    const handleScroll = () => {
      const threshold = 80;
      const atBottom =
        scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < threshold;
      setAutoScroll(atBottom);
    };
    scroller.addEventListener('scroll', handleScroll);
    return () => scroller.removeEventListener('scroll', handleScroll);
  }, [messages, activeConversation]);

  const handleBackClick = () => {
    setActiveConversation(null);
    onBack?.();
  };

  const handleSendMessage = async () => {
    if (!messageText.trim()) {
      return;
    }
    if (isSending) {
      return;
    }

    try {
      setIsSending(true);

      if (activeConversation) {
        logEvent('chat_message_sent', 1, {
          conversation_id: activeConversation.id.toString(),
          message_length: messageText.trim().length.toString(),
          pet_id: activeConversation.petId?.toString() || 'unknown',
          rescue_id: activeConversation.rescueId?.toString() || 'unknown',
        });
      }

      await sendMessage(messageText.trim());
      setMessageText('');
    } catch (err) {
      // Do not log message content — let the ChatProvider's error state
      // surface the failure to the UI via the `error` value from useChat().
      if (activeConversation) {
        logEvent('chat_message_error', 1, {
          conversation_id: activeConversation.id.toString(),
          error_message: err instanceof Error ? err.message : 'unknown_error',
          pet_id: activeConversation.petId?.toString() || 'unknown',
        });
      }
    } finally {
      setIsSending(false);
    }
  };

  const handleTyping = (isTyping: boolean) => {
    if (activeConversation) {
      if (isTyping) {
        startTyping(activeConversation.id);
      } else {
        stopTyping(activeConversation.id);
      }
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    // On a touch keyboard Return is the only way to start a new line, so only
    // keyboard-and-mouse setups send on Enter; touch users use the Send button.
    if (e.key === 'Enter' && !e.shiftKey && !isTouchInput()) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  if (!activeConversation) {
    return (
      <div className={styles.chatContainer}>
        <div className={styles.emptyState}>
          <div className="illustration" aria-hidden>
            {'\u{1F4AC}'}
          </div>
          <h3>No conversation selected</h3>
          <p>Pick a conversation from the list to start messaging.</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className={styles.chatContainer}>
        <div className={styles.errorMessage}>Error loading messages: {error}</div>
      </div>
    );
  }

  type ConversationWithRescueName = Conversation & { rescueName?: string };
  const conversationTyped = activeConversation as ConversationWithRescueName;
  let rescueName = '';
  if (
    typeof conversationTyped.rescueName === 'string' &&
    conversationTyped.rescueName.trim().length > 0
  ) {
    rescueName = conversationTyped.rescueName;
  } else if (Array.isArray(conversationTyped.participants)) {
    const rescueParticipant = conversationTyped.participants.find((p) => p.type === 'rescue');
    rescueName = rescueParticipant?.name || '';
  }
  if (!rescueName) {
    rescueName = 'Rescue Organization';
  }

  const initials = (() => {
    const parts = rescueName.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) {
      return '?';
    }
    if (parts.length === 1) {
      return parts[0].slice(0, 2).toUpperCase();
    }
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  })();

  return (
    <div className={styles.chatContainer}>
      <div className={styles.chatHeader}>
        <Button
          className={styles.backButton}
          variant="ghost"
          size="sm"
          onClick={handleBackClick}
          aria-label="Back to conversations"
        >
          <ArrowLeft size={20} />
        </Button>

        <div className={styles.headerAvatar} aria-hidden>
          {initials}
        </div>

        <div className={styles.conversationInfo}>
          <h3>{rescueName}</h3>
          <p>
            {activeConversation.petId ? (
              <>
                About{' '}
                <Link to={`/pets/${activeConversation.petId}`}>
                  {activeConversation.petName || 'this pet'}
                </Link>
              </>
            ) : (
              'General conversation'
            )}
          </p>
        </div>

        {headerActions ? <div className={styles.headerActions}>{headerActions}</div> : null}
      </div>

      <div className={styles.chatBody}>
        {isLoading && (!messages || messages.length === 0) ? (
          <div className={styles.loadingContainer}>
            <Spinner />
          </div>
        ) : (
          <>
            <div className={styles.messagesContainer} ref={messagesContainerRef}>
              <MessageList messages={messages} onToggleReaction={toggleReaction} />
              {typingUsers.length > 0 && (
                <div className={styles.typingContainerWrap}>
                  {typingUsers.map((userName) => (
                    <TypingIndicator key={userName} userName={userName} />
                  ))}
                </div>
              )}
            </div>
            <div className={styles.inputArea}>
              <MessageInput
                value={messageText}
                onChange={setMessageText}
                onSend={handleSendMessage}
                onKeyPress={handleKeyPress}
                onTyping={handleTyping}
                disabled={isSending}
                placeholder="Type your message..."
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
