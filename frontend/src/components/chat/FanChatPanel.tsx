import { memo, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, Loader2, LogIn, MessageSquare, Send } from 'lucide-react';
import { extractApiErrorMessage } from '../../services/authService';
import {
  extractRetryAfterSeconds,
  fetchChatHistory,
  sendChatMessage,
} from '../../services/chatService';
import { useAuthStore } from '../../store/useAuthStore';
import { useMatchStore } from '../../store/useMatchStore';
import type { ChatMessageItem } from '../../types/match';

const MAX_MESSAGE_LENGTH = 500;

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'F';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

const ChatBubble = memo(function ChatBubble({
  msg,
  isMine,
}: {
  msg: ChatMessageItem;
  isMine: boolean;
}) {
  return (
    <article
      className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-sm ${
        isMine
          ? 'border-[#20D995]/35 bg-[#20D995]/10 text-[#F8FAFC]'
          : 'border-[#26364D] bg-[#152238]/90 text-[#F8FAFC]'
      }`}
    >
      <span
        aria-hidden="true"
        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
          isMine
            ? 'bg-[#20D995]/20 text-[#20D995]'
            : 'bg-[#38BDF8]/15 text-[#38BDF8]'
        }`}
      >
        {getInitials(msg.name)}
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-[#F8FAFC]">
            <span className="truncate">{msg.name}</span>
            {isMine && (
              <span className="shrink-0 rounded bg-[#20D995]/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#20D995]">
                You
              </span>
            )}
          </span>
          <time
            dateTime={msg.createdAt}
            className="shrink-0 text-[11px] tabular-nums text-[#94A3B8]"
          >
            {new Date(msg.createdAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </time>
        </div>
        <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-[#E2E8F0] sm:text-sm">
          {msg.text}
        </p>
      </div>
    </article>
  );
});

interface FanChatPanelProps {
  matchId: string;
}

export function FanChatPanel({ matchId }: FanChatPanelProps) {
  const token = useAuthStore((s) => s.token);
  const currentUser = useAuthStore((s) => s.user);
  const messages = useMatchStore((s) => s.chatMessages);
  const hasMore = useMatchStore((s) => s.chatHasMore);
  const nextCursor = useMatchStore((s) => s.chatNextCursor);
  const loading = useMatchStore((s) => s.chatLoading);
  const loadError = useMatchStore((s) => s.chatError);
  const setChatHistory = useMatchStore((s) => s.setChatHistory);
  const prependChatHistory = useMatchStore((s) => s.prependChatHistory);
  const appendChatMessage = useMatchStore((s) => s.appendChatMessage);
  const setChatError = useMatchStore((s) => s.setChatError);

  const [text, setText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);

  useEffect(() => {
    let cancelled = false;
    // Always load history cleanly when mounted in isolation (e.g. unit tests) or after idle empty state.
    if (useMatchStore.getState().chatMessages.length > 0) {
      return;
    }
    void fetchChatHistory(matchId, { limit: 50 })
      .then((res) => {
        if (!cancelled) {
          setChatHistory(res.messages, res.nextCursor, res.hasMore);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setChatError('Unable to load chat history.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [matchId, setChatHistory, setChatError]);

  useEffect(() => {
    if (cooldownSeconds <= 0) {
      return;
    }
    const timer = window.setTimeout(() => {
      setCooldownSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [cooldownSeconds]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && isNearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length]);

  function handleScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceFromBottom < 80;
  }

  async function handleLoadOlder() {
    if (!nextCursor || isLoadingOlder) return;
    setIsLoadingOlder(true);
    try {
      const page = await fetchChatHistory(matchId, { limit: 50, cursor: nextCursor });
      prependChatHistory(page.messages, page.nextCursor, page.hasMore);
    } catch {
      setErrorMessage('Failed to load older messages.');
    } finally {
      setIsLoadingOlder(false);
    }
  }

  async function submitCurrentMessage() {
    const trimmed = text.trim();
    if (!trimmed || isSending || cooldownSeconds > 0 || !token) {
      return;
    }
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      setErrorMessage(`Message must be at most ${MAX_MESSAGE_LENGTH} characters.`);
      return;
    }

    setErrorMessage(null);
    setIsSending(true);
    try {
      const saved = await sendChatMessage(matchId, trimmed);
      isNearBottomRef.current = true;
      appendChatMessage(saved);
      setText('');
    } catch (err) {
      const retryAfter = extractRetryAfterSeconds(err);
      if (retryAfter !== null) {
        setCooldownSeconds(retryAfter);
      }
      setErrorMessage(extractApiErrorMessage(err, 'Unable to send message.'));
    } finally {
      setIsSending(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitCurrentMessage();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submitCurrentMessage();
    }
  }

  const remainingChars = MAX_MESSAGE_LENGTH - text.length;

  return (
    <section
      aria-labelledby="fan-chat-heading"
      className="flex flex-col overflow-hidden rounded-2xl border border-[#26364D] bg-[#152238]"
    >
      <div className="flex items-center justify-between border-b border-[#26364D] px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-[#20D995]" aria-hidden="true" />
          <h2 id="fan-chat-heading" className="text-sm font-bold text-[#F8FAFC] sm:text-base">
            Fan Chat
          </h2>
        </div>
        <span className="rounded-full border border-[#26364D] bg-[#0F192B] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
          Moderated
        </span>
      </div>

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="kb-scroll h-72 space-y-2.5 overflow-y-auto bg-[#0F192B] p-3.5 sm:h-80"
        aria-live="polite"
        aria-label="Fan chat messages"
      >
        {hasMore && (
          <div className="text-center">
            <button
              type="button"
              disabled={isLoadingOlder}
              onClick={() => void handleLoadOlder()}
              className="rounded-lg border border-[#26364D] bg-[#152238] px-3 py-1 text-xs font-medium text-[#94A3B8] transition hover:border-[#20D995]/50 hover:text-[#F8FAFC] disabled:opacity-50"
            >
              {isLoadingOlder ? 'Loading…' : 'Load older messages'}
            </button>
          </div>
        )}

        {loading && messages.length === 0 ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-[#94A3B8]">
            <Loader2 className="h-4 w-4 animate-spin text-[#20D995]" aria-hidden="true" />
            Loading chat…
          </div>
        ) : loadError && messages.length === 0 ? (
          <div
            role="alert"
            className="flex h-full items-center justify-center gap-2 text-sm text-[#EF4444]"
          >
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            {loadError}
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full items-center justify-center text-center text-sm text-[#94A3B8]">
            No messages yet. Start the match conversation.
          </div>
        ) : (
          messages.map((msg) => (
            <ChatBubble key={msg.id} msg={msg} isMine={currentUser?.id === msg.userId} />
          ))
        )}
      </div>

      <div className="border-t border-[#26364D] bg-[#152238] p-3.5 sm:p-4">
        {!token ? (
          <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
            <p className="text-xs text-[#94A3B8] sm:text-sm">Sign in to join the live fan chat.</p>
            <Link
              to="/login"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#20D995] px-4 py-2 text-xs font-bold text-[#080F1E] transition hover:bg-[#20D995]/90 sm:text-sm"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              Login to Chat
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-2">
            {errorMessage && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-[#EF4444]/35 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#EF4444]"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
            )}

            {cooldownSeconds > 0 && (
              <p className="text-xs font-semibold text-[#FBBF24]">
                Rate limit active — send again in {cooldownSeconds}s.
              </p>
            )}

            <div className="flex items-end gap-2">
              <label htmlFor="fan-chat-input" className="sr-only">
                Chat message
              </label>
              <textarea
                id="fan-chat-input"
                rows={1}
                maxLength={MAX_MESSAGE_LENGTH}
                value={text}
                disabled={isSending}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Write a message… (Enter to send)"
                className="max-h-24 min-h-[42px] flex-1 resize-none rounded-xl border border-[#26364D] bg-[#0F192B] px-3.5 py-2.5 text-sm text-[#F8FAFC] placeholder-[#64748B] transition focus:border-[#20D995] disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={!text.trim() || isSending || cooldownSeconds > 0}
                aria-label="Send chat message"
                className="inline-flex h-[42px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#20D995] px-3.5 text-sm font-bold text-[#080F1E] transition hover:bg-[#20D995]/90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isSending ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="h-4 w-4" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">{isSending ? 'Checking…' : 'Send'}</span>
              </button>
            </div>

            <div className="flex items-center justify-between text-[11px] text-[#94A3B8]">
              <span>5 messages / 10s limit</span>
              <span className={remainingChars < 50 ? 'font-semibold text-[#FBBF24]' : ''}>
                {text.length}/{MAX_MESSAGE_LENGTH}
              </span>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
