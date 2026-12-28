import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactionUpdateEvent, ReadStatusUpdateEvent } from '../services/chat-service';
import type { Conversation, Message, TypingIndicator } from '../types';
import { ChatContext } from './chat-context';
import type {
  ChatContextValue,
  ChatProviderProps,
  ConversationStatus,
  FeatureFlagsAdapter,
  ResolveFileUrl,
} from './chat-context-types';
import type {
  ConnectionQuality,
  OfflineState,
  PendingAction,
  PendingMessage,
} from './offline-adapter';

const MESSAGES_PAGE_SIZE = 50;
const TYPING_INDICATOR_CLEAR_MS = 3000;

// Bounded exponential backoff for failed sends. After 3 total attempts
// (initial + 2 retries) we surface a `failed` status and stop auto-retry
// so the UI can show a manual Retry button. Delays grow 1s → 2s.
const SEND_MAX_ATTEMPTS = 3;
const SEND_RETRY_INITIAL_DELAY_MS = 1000;
const SEND_RETRY_BACKOFF_MULTIPLIER = 2;

type PendingSend = {
  clientId: string;
  conversationId: string;
  content: string;
};

const generateClientId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `client-${crypto.randomUUID()}`;
  }
  return `client-${Date.now()}-${Math.random().toString(36).slice(2)}`;
};

// Sort messages by server-assigned per-chat sequence (service.backend
// migration 08). Without this, Socket.IO arrivals could appear in the
// wrong order when network latency reorders them against the REST
// response. Optimistic / pending messages have no sequence yet; we
// place them after all sequenced messages, ordered by their local
// timestamp, so a just-sent bubble stays at the bottom of the list.
const sortMessagesBySequence = (list: ReadonlyArray<Message>): Message[] => {
  return [...list].sort((a, b) => {
    const aHas = typeof a.sequence === 'number';
    const bHas = typeof b.sequence === 'number';
    if (aHas && bHas) {
      return (a.sequence ?? 0) - (b.sequence ?? 0);
    }
    if (aHas) {
      return -1;
    }
    if (bHas) {
      return 1;
    }
    return a.timestamp.localeCompare(b.timestamp);
  });
};

type ConversationApiResponse = Conversation & { chat_id?: string };

const mapConversationIds = (list: ReadonlyArray<ConversationApiResponse>): Conversation[] =>
  list.map((conv) => ({ ...conv, id: conv.id || conv.chat_id || '' }) as Conversation);

// Defaults used when the host app doesn't supply these adapters.
const DEFAULT_FEATURE_FLAGS: FeatureFlagsAdapter = {
  checkGate: () => true,
  logEvent: () => {},
};
const DEFAULT_RESOLVE_FILE_URL: ResolveFileUrl = (url) => url;

export function ChatProvider({
  children,
  chatService,
  user,
  isAuthenticated,
  offlineAdapter,
  featureFlags,
  resolveFileUrl,
}: ChatProviderProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversation, setActiveConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(true);
  const [isLoadingMoreMessages, setIsLoadingMoreMessages] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);

  const [connectionStatus, setConnectionStatus] = useState(chatService.getConnectionStatus());
  const [reconnectionAttempts, setReconnectionAttempts] = useState(0);

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    offlineAdapter ? offlineAdapter.isCurrentlyOnline() : true
  );
  const [connectionQuality, setConnectionQuality] = useState<ConnectionQuality>(() =>
    offlineAdapter ? offlineAdapter.getConnectionQuality() : 'excellent'
  );
  const [pendingMessageCount, setPendingMessageCount] = useState(0);

  const initializedUserIdRef = useRef<string | null>(null);
  const lastMarkedAsReadRef = useRef<string | null>(null);
  const lastLoadedMessagesRef = useRef<string | null>(null);
  const activeConversationIdRef = useRef<string | null>(null);

  // Mirror ChatService connection status into React state.
  useEffect(() => {
    const listener = (status: typeof connectionStatus) => {
      setConnectionStatus(status);
      setReconnectionAttempts(chatService.getReconnectionAttempts());
    };
    chatService.onConnectionStatusChange(listener);

    // Re-read after registering in case the status transitioned between the
    // useState initializer and this effect firing (e.g. an HMR reload, or
    // connect() having already been called on a shared ChatService instance).
    setConnectionStatus(chatService.getConnectionStatus());
    setReconnectionAttempts(chatService.getReconnectionAttempts());

    // Surface socket connection errors through the provider's `error` state so
    // the UI can explain why the chat isn't connecting instead of showing a
    // perpetual "Connecting…" banner. The ChatService still drives its own
    // retry loop via onConnectionStatusChange → 'error' → 'reconnecting'.
    const errorListener = (err: Error) => {
      setError(err.message || 'Chat connection error');
    };
    chatService.onConnectionError(errorListener);

    return () => {
      chatService.offConnectionStatusChange(listener);
      chatService.offConnectionError(errorListener);
    };
  }, [chatService]);

  const isConnected = connectionStatus === 'connected';
  const isReconnecting = connectionStatus === 'reconnecting';

  const loadConversations = useCallback(async () => {
    if (!isAuthenticated) {
      return;
    }
    try {
      setError(null);
      const list = await chatService.getConversations();
      setConversations(mapConversationIds(list ?? []));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load conversations');
    }
  }, [chatService, isAuthenticated]);

  // Socket connection lifecycle — connects when auth flips to true, disconnects on logout.
  useEffect(() => {
    if (!isAuthenticated || !user?.userId) {
      initializedUserIdRef.current = null;
      setConversations([]);
      setMessages([]);
      setError(null);
      return;
    }

    if (initializedUserIdRef.current === user.userId) {
      return;
    }

    initializedUserIdRef.current = user.userId;

    try {
      // No explicit token needed — the browser sends the httpOnly accessToken
      // cookie with the WebSocket upgrade request automatically.
      chatService.connect(user.userId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start chat connection');
      initializedUserIdRef.current = null;
      return;
    }

    const handleMessage = (message: Message) => {
      // The socket delivers messages for every conversation the user is in;
      // `messages` holds only the open one. The list below updates for all.
      const isForOpenConversation = activeConversationIdRef.current === message.conversationId;
      setMessages((prev) => {
        if (!isForOpenConversation || prev.some((m) => m.id === message.id)) {
          return prev;
        }
        // The sender gets the socket echo of their own message too, and it
        // can beat the send's response: let it stand in for the matching
        // optimistic bubble rather than showing the message twice.
        const optimistic = prev.find(
          (m) =>
            m.status === 'sending' &&
            m.senderId === message.senderId &&
            m.conversationId === message.conversationId &&
            m.content === message.content
        );
        const rest = optimistic ? prev.filter((m) => m !== optimistic) : prev;
        // Sort by server-assigned sequence so an out-of-order Socket.IO
        // arrival lands at its correct position rather than the end.
        return sortMessagesBySequence([...rest, message]);
      });

      setConversations((prev) =>
        prev.map((conv) => {
          if (conv.id !== message.conversationId) {
            return conv;
          }
          const isActive = activeConversationIdRef.current === conv.id;
          // ADS-583: auto-reopen a resolved/archived conversation when
          // another participant sends a new message so the rescue sees it
          // back under "Active". Self-sent messages don't flip the status,
          // otherwise replying inside a resolved thread would silently
          // reopen it for the resolver.
          const shouldReopen =
            (conv.status === 'archived' || conv.status === 'closed') &&
            message.senderId !== user.userId;
          return {
            ...conv,
            lastMessage: message,
            updatedAt: message.timestamp,
            unreadCount: isActive ? conv.unreadCount : (conv.unreadCount ?? 0) + 1,
            status: shouldReopen ? 'active' : conv.status,
          };
        })
      );
    };

    const handleTyping = (data: TypingIndicator) => {
      setTypingUsers((prev) => (prev.includes(data.userName) ? prev : [...prev, data.userName]));
      setTimeout(() => {
        setTypingUsers((prev) => prev.filter((name) => name !== data.userName));
      }, TYPING_INDICATOR_CLEAR_MS);
    };

    const handleReactionUpdate = (event: ReactionUpdateEvent) => {
      // Apply the one reaction that changed. Idempotent, so the echo of my
      // own optimistic reaction doesn't add it twice.
      const isThisReaction = (r: { userId: string; emoji: string }) =>
        r.userId === event.userId && r.emoji === event.emoji;
      setMessages((prev) =>
        prev.map((msg) => {
          if (msg.id !== event.messageId) {
            return msg;
          }
          const others = (msg.reactions ?? []).filter((r) => !isThisReaction(r));
          const reactions =
            event.change === 'added'
              ? [
                  ...others,
                  (msg.reactions ?? []).find(isThisReaction) ?? {
                    userId: event.userId,
                    emoji: event.emoji,
                    createdAt: new Date().toISOString(),
                  },
                ]
              : others;
          return { ...msg, reactions };
        })
      );
    };

    const handleReadStatusUpdate = (event: ReadStatusUpdateEvent) => {
      // I read this chat (e.g. in another tab): nothing in it is unread.
      if (event.userId === user.userId) {
        setConversations((prev) =>
          prev.map((conv) => (conv.id === event.chatId ? { ...conv, unreadCount: 0 } : conv))
        );
        return;
      }
      // Someone else read it: mark my messages there, up to the receipt's
      // message, as read by them. A receipt for a message not loaded here
      // can't be placed, so it changes nothing.
      setMessages((prev) => {
        const boundary = prev.find((msg) => msg.id === event.upToMessageId);
        if (!boundary) {
          return prev;
        }
        const coveredUntil = Date.parse(boundary.timestamp);
        return prev.map((msg) =>
          msg.conversationId === event.chatId &&
          msg.senderId === user.userId &&
          Date.parse(msg.timestamp) <= coveredUntil
            ? {
                ...msg,
                status: 'read' as const,
                readBy: msg.readBy?.some((r) => r.userId === event.userId)
                  ? msg.readBy
                  : [...(msg.readBy || []), { userId: event.userId, readAt: event.timestamp }],
              }
            : msg
        );
      });
    };

    chatService.onMessage(handleMessage);
    chatService.onTyping(handleTyping);
    chatService.onReactionUpdate(handleReactionUpdate);
    chatService.onReadStatusUpdate(handleReadStatusUpdate);

    let cancelled = false;
    const doLoad = async () => {
      await loadConversations();
      // If the effect cleaned up before the fetch resolved, the state updates
      // inside loadConversations already ran — but the socket disconnect in the
      // cleanup will reset conversations on the next mount anyway.
    };
    if (!cancelled) {
      void doLoad();
    }

    return () => {
      cancelled = true;
      chatService.off('message');
      chatService.off('typing');
      chatService.off('reaction');
      chatService.off('readStatus');
      chatService.disconnect();
      initializedUserIdRef.current = null;
    };
  }, [isAuthenticated, user?.userId, chatService, loadConversations]);

  const loadMessages = useCallback(
    async (conversationId: string) => {
      setCurrentPage(1);
      setHasMoreMessages(true);
      setIsLoading(true);
      setError(null);
      try {
        const response = await chatService.getMessages(conversationId, {
          page: 1,
          limit: MESSAGES_PAGE_SIZE,
        });
        const list = Array.isArray(response?.data) ? response.data : [];
        setMessages(sortMessagesBySequence(list));
        if (list.length < MESSAGES_PAGE_SIZE) {
          setHasMoreMessages(false);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load messages');
        setMessages([]);
      } finally {
        setIsLoading(false);
      }
    },
    [chatService]
  );

  const loadMoreMessages = useCallback(async () => {
    if (!activeConversation || !hasMoreMessages || isLoadingMoreMessages) {
      return;
    }
    setIsLoadingMoreMessages(true);
    setError(null);
    try {
      const nextPage = currentPage + 1;
      const response = await chatService.getMessages(activeConversation.id, {
        page: nextPage,
        limit: MESSAGES_PAGE_SIZE,
      });
      const list = Array.isArray(response?.data) ? response.data : [];
      if (list.length === 0) {
        setHasMoreMessages(false);
        return;
      }
      setMessages((prev) => sortMessagesBySequence([...list, ...prev]));
      setCurrentPage(nextPage);
      if (list.length < MESSAGES_PAGE_SIZE) {
        setHasMoreMessages(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load more messages');
    } finally {
      setIsLoadingMoreMessages(false);
    }
  }, [activeConversation, chatService, currentPage, hasMoreMessages, isLoadingMoreMessages]);

  // Tracks the optimistic bubbles awaiting a server response. Lives in a
  // ref because the retry timers + queue flush need to read the latest
  // value without re-creating the callback identities on every send.
  const reconnectQueueRef = useRef<PendingSend[]>([]);
  const retryTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const buildOptimisticMessage = useCallback(
    (clientId: string, conversationId: string, content: string): Message => ({
      id: clientId,
      conversationId,
      senderId: user?.userId ?? '',
      senderName: user?.firstName ?? '',
      content,
      timestamp: new Date().toISOString(),
      type: 'text',
      status: 'sending',
    }),
    [user]
  );

  const attemptSendWithRetry = useCallback(
    async (pending: PendingSend, attempt: number): Promise<void> => {
      try {
        setError(null);
        const sent = await chatService.sendMessage(pending.conversationId, pending.content);
        // Dedupe by clientId: replace the optimistic bubble. If a late
        // success from an earlier attempt arrives after a manual retry
        // already swapped the bubble, the filter below still leaves a
        // single bubble with the server id.
        setMessages((prev) => {
          const withoutOptimistic = prev.filter((m) => m.id !== pending.clientId);
          if (withoutOptimistic.some((m) => m.id === sent.id)) {
            return sortMessagesBySequence(withoutOptimistic);
          }
          return sortMessagesBySequence([...withoutOptimistic, sent]);
        });
        setConversations((prev) =>
          prev.map((conv) =>
            conv.id === pending.conversationId
              ? { ...conv, lastMessage: sent, updatedAt: sent.timestamp }
              : conv
          )
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to send message';
        if (attempt >= SEND_MAX_ATTEMPTS) {
          setError(msg);
          setMessages((prev) =>
            prev.map((m) => (m.id === pending.clientId ? { ...m, status: 'failed' } : m))
          );
          return;
        }
        const delay =
          SEND_RETRY_INITIAL_DELAY_MS * Math.pow(SEND_RETRY_BACKOFF_MULTIPLIER, attempt - 1);
        const timer = setTimeout(() => {
          retryTimersRef.current.delete(pending.clientId);
          void attemptSendWithRetry(pending, attempt + 1);
        }, delay);
        retryTimersRef.current.set(pending.clientId, timer);
      }
    },
    [chatService]
  );

  const sendMessage = useCallback(
    async (content: string) => {
      if (!activeConversation || !user) {
        return;
      }

      if (offlineAdapter && !isOnline) {
        const tempId = offlineAdapter.queueMessageForOffline(activeConversation.id, content);
        const tempMessage: Message = {
          id: tempId,
          conversationId: activeConversation.id,
          senderId: user.userId,
          senderName: user.firstName ?? '',
          content,
          timestamp: new Date().toISOString(),
          type: 'text',
          status: 'sending',
        };
        setMessages((prev) => [...prev, tempMessage]);
        setError("Message queued for when you're back online");
        return;
      }

      const clientId = generateClientId();
      const optimistic = buildOptimisticMessage(clientId, activeConversation.id, content);
      setMessages((prev) => [...prev, optimistic]);

      // Socket not yet connected (initial connect / mid-reconnect): hold
      // the send locally and let the connection-status effect flush it
      // when we reach `connected`. This guards the reconnect window —
      // firing chatService.sendMessage here would hit the service's own
      // disconnected-queue and return a placeholder we'd then have to
      // reconcile out of band.
      if (connectionStatus !== 'connected') {
        reconnectQueueRef.current = [
          ...reconnectQueueRef.current,
          { clientId, conversationId: activeConversation.id, content },
        ];
        return;
      }

      await attemptSendWithRetry({ clientId, conversationId: activeConversation.id, content }, 1);
    },
    [
      activeConversation,
      attemptSendWithRetry,
      buildOptimisticMessage,
      connectionStatus,
      isOnline,
      offlineAdapter,
      user,
    ]
  );

  const retryMessage = useCallback(
    async (messageId: string) => {
      const target = messages.find((m) => m.id === messageId);
      if (!target || target.status !== 'failed') {
        return;
      }
      // Clear any pending auto-retry timer for this id and re-arm the
      // bubble's status to `sending` before kicking off attempt #1.
      const timer = retryTimersRef.current.get(messageId);
      if (timer) {
        clearTimeout(timer);
        retryTimersRef.current.delete(messageId);
      }
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, status: 'sending' } : m))
      );
      await attemptSendWithRetry(
        { clientId: messageId, conversationId: target.conversationId, content: target.content },
        1
      );
    },
    [attemptSendWithRetry, messages]
  );

  // Flush the reconnect queue when the socket transitions to connected.
  // Each queued send re-enters the same retry/backoff path as a fresh
  // send so transient failures during the flush still surface a Retry
  // button on the bubble.
  useEffect(() => {
    if (connectionStatus !== 'connected') {
      return;
    }
    const queued = reconnectQueueRef.current;
    if (queued.length === 0) {
      return;
    }
    reconnectQueueRef.current = [];
    queued.forEach((pending) => {
      void attemptSendWithRetry(pending, 1);
    });
  }, [attemptSendWithRetry, connectionStatus]);

  // Clean up any in-flight retry timers on unmount to avoid setState
  // on an unmounted provider.
  useEffect(() => {
    const timers = retryTimersRef.current;
    return () => {
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    };
  }, []);

  const markAsRead = useCallback(
    async (conversationId: string) => {
      // Optimistic update: clear the unread badge for this conversation
      // immediately. Without this the badge only clears when the backend
      // emits a read_status socket event back at the reader — which most
      // implementations don't, since you don't need to tell yourself that
      // you just read your own mail. We deliberately don't touch
      // message.status here: that field tracks delivery to *other*
      // participants (sent/delivered/read) and has nothing to do with
      // the current user clearing their own unread counter.
      setConversations((prev) =>
        prev.map((conv) => (conv.id === conversationId ? { ...conv, unreadCount: 0 } : conv))
      );

      try {
        await chatService.markAsRead(conversationId);
      } catch (err) {
        if (import.meta.env?.DEV) {
          console.error('Failed to mark as read:', err);
        }
      }
    },
    [chatService]
  );

  const updateConversationStatus = useCallback(
    async (conversationId: string, status: ConversationStatus) => {
      // Optimistic update so the conversation immediately moves between
      // Active/Resolved filters without waiting on the PATCH round-trip.
      const previousConversations = conversations;
      setConversations((prev) =>
        prev.map((conv) => (conv.id === conversationId ? { ...conv, status } : conv))
      );
      setActiveConversation((prev) =>
        prev && prev.id === conversationId ? { ...prev, status } : prev
      );
      try {
        await chatService.updateConversationStatus(conversationId, status);
      } catch (err) {
        setConversations(previousConversations);
        const msg = err instanceof Error ? err.message : 'Failed to update conversation';
        setError(msg);
        throw err;
      }
    },
    [chatService, conversations]
  );

  const startConversation = useCallback(
    async (rescueId: string, petId?: string): Promise<Conversation> => {
      setError(null);
      try {
        const conversation = await chatService.createConversation({ rescueId, petId });
        // Asking about the same pet again returns the existing enquiry; move
        // it to the top rather than listing it twice.
        setConversations((prev) => [conversation, ...prev.filter((c) => c.id !== conversation.id)]);
        return conversation;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to create conversation';
        setError(msg);
        throw err;
      }
    },
    [chatService]
  );

  const startTyping = useCallback(
    (conversationId: string) => chatService.startTyping(conversationId),
    [chatService]
  );

  const stopTyping = useCallback(
    (conversationId: string) => chatService.stopTyping(conversationId),
    [chatService]
  );

  const toggleReaction = useCallback(
    (messageId: string, emoji: string) => {
      if (!activeConversation || !user) {
        return;
      }
      const targetMessage = messages.find((m) => m.id === messageId);
      const hasReacted = targetMessage?.reactions?.some(
        (r) => r.userId === user.userId && r.emoji === emoji
      );

      // Capture the pre-optimistic reactions so we can roll back on failure.
      const previousReactions = targetMessage?.reactions ?? [];

      // Apply optimistic update immediately.
      setMessages((prev) =>
        prev.map((msg) => {
          if (msg.id !== messageId) {
            return msg;
          }
          const current = msg.reactions || [];
          if (hasReacted) {
            return {
              ...msg,
              reactions: current.filter((r) => !(r.userId === user.userId && r.emoji === emoji)),
            };
          }
          return {
            ...msg,
            reactions: [
              ...current,
              { userId: user.userId, emoji, createdAt: new Date().toISOString() },
            ],
          };
        })
      );

      const op = hasReacted
        ? chatService.removeReaction(activeConversation.id, messageId, emoji)
        : chatService.addReaction(activeConversation.id, messageId, emoji);

      op.catch(() => {
        // Roll back to the pre-optimistic state on failure.
        setMessages((prev) =>
          prev.map((msg) => (msg.id === messageId ? { ...msg, reactions: previousReactions } : msg))
        );
      });
    },
    [activeConversation, chatService, messages, user]
  );

  const handleSetActiveConversation = useCallback(
    (conversation: Conversation | null) => {
      // Set here, not in an effect: a socket message can arrive before React
      // renders the newly opened conversation.
      activeConversationIdRef.current = conversation?.id ?? null;
      setActiveConversation(conversation);
      setTypingUsers([]);
      if (!conversation) {
        setMessages([]);
        lastMarkedAsReadRef.current = null;
        lastLoadedMessagesRef.current = null;
        return;
      }
      if (lastLoadedMessagesRef.current !== conversation.id) {
        void loadMessages(conversation.id);
        lastLoadedMessagesRef.current = conversation.id;
      }
      if (lastMarkedAsReadRef.current !== conversation.id) {
        void markAsRead(conversation.id);
        lastMarkedAsReadRef.current = conversation.id;
      }
    },
    [loadMessages, markAsRead]
  );

  const forceSyncOfflineData = useCallback(async () => {
    if (!offlineAdapter || !isOnline) {
      return;
    }
    try {
      await offlineAdapter.forceSync();
    } catch (err) {
      if (import.meta.env?.DEV) {
        console.error('Failed to force sync offline data:', err);
      }
      setError('Failed to sync offline messages');
    }
  }, [isOnline, offlineAdapter]);

  // Wire offline adapter state changes into React state.
  useEffect(() => {
    if (!offlineAdapter) {
      return;
    }
    const listener = (state: OfflineState) => {
      setIsOnline(state.isOnline);
      setConnectionQuality(state.connectionQuality);
      setPendingMessageCount(state.pendingMessages.length + state.pendingActions.length);
    };
    offlineAdapter.onOfflineStateChange(listener);

    offlineAdapter.setSyncCallback(
      async (
        pendingMessages: ReadonlyArray<PendingMessage>,
        pendingActions: ReadonlyArray<PendingAction>
      ) => {
        for (const message of pendingMessages) {
          try {
            await chatService.sendMessage(message.conversationId, message.content);
            offlineAdapter.removeQueuedMessage(message.id);
          } catch (err) {
            if (import.meta.env?.DEV) {
              console.error('Failed to sync queued message:', err);
            }
          }
        }
        for (const action of pendingActions) {
          try {
            if (action.type === 'mark_read') {
              await chatService.markAsRead(action.conversationId);
            } else if (action.type === 'typing_start') {
              chatService.startTyping(action.conversationId);
            } else if (action.type === 'typing_stop') {
              chatService.stopTyping(action.conversationId);
            }
            offlineAdapter.removeQueuedAction(action.id);
          } catch (err) {
            if (import.meta.env?.DEV) {
              console.error('Failed to sync queued action:', err);
            }
          }
        }
      }
    );

    return () => {
      offlineAdapter.removeOfflineStateListener(listener);
      // Clear the sync callback so a stale closure cannot run against a
      // torn-down provider after unmount.
      offlineAdapter.setSyncCallback(null);
    };
  }, [chatService, offlineAdapter]);

  const unreadMessageCount = useMemo(
    () => conversations.reduce((sum, c) => sum + (c.unreadCount ?? 0), 0),
    [conversations]
  );

  const resolvedFeatureFlags = featureFlags ?? DEFAULT_FEATURE_FLAGS;
  const resolvedResolveFileUrl = resolveFileUrl ?? DEFAULT_RESOLVE_FILE_URL;

  const value: ChatContextValue = useMemo(
    () => ({
      currentUser: user,
      isAuthenticated,
      featureFlags: resolvedFeatureFlags,
      resolveFileUrl: resolvedResolveFileUrl,
      conversations,
      activeConversation,
      messages,
      isConnected,
      isLoading,
      error,
      typingUsers,
      hasMoreMessages,
      isLoadingMoreMessages,
      connectionStatus,
      isReconnecting,
      reconnectionAttempts,
      isOnline,
      connectionQuality,
      pendingMessageCount,
      unreadMessageCount,
      setActiveConversation: handleSetActiveConversation,
      updateConversationStatus,
      sendMessage,
      retryMessage,
      markAsRead,
      loadConversations,
      loadMessages,
      loadMoreMessages,
      startConversation,
      startTyping,
      stopTyping,
      toggleReaction,
      forceSyncOfflineData,
    }),
    [
      user,
      isAuthenticated,
      resolvedFeatureFlags,
      resolvedResolveFileUrl,
      conversations,
      activeConversation,
      messages,
      isConnected,
      isLoading,
      error,
      typingUsers,
      hasMoreMessages,
      isLoadingMoreMessages,
      connectionStatus,
      isReconnecting,
      reconnectionAttempts,
      isOnline,
      connectionQuality,
      pendingMessageCount,
      unreadMessageCount,
      handleSetActiveConversation,
      updateConversationStatus,
      sendMessage,
      retryMessage,
      markAsRead,
      loadConversations,
      loadMessages,
      loadMoreMessages,
      startConversation,
      startTyping,
      stopTyping,
      toggleReaction,
      forceSyncOfflineData,
    ]
  );

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}
