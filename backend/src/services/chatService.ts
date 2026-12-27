import { prisma } from '../config/prisma.js';
import { moderateChatMessage, type ModerationResult } from '../ai/chatModeration.js';
import { AppError } from '../utils/appError.js';
import { matchWsHub } from '../websocket/wsHub.js';
import { chatRateLimiter, type RollingUserRateLimiter } from './chatRateLimiter.js';

export interface PublicChatMessage {
  id: string;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
}

export interface ChatHistoryPage {
  matchId: string;
  messages: PublicChatMessage[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface PostChatOptions {
  limiter?: RollingUserRateLimiter;
  moderator?: (text: string) => Promise<ModerationResult>;
  broadcast?: (matchId: string, payload: Record<string, unknown>) => void;
  nowMs?: number;
}

function serializeChatRow(row: {
  id: string;
  matchId: string;
  userId: string;
  text: string;
  createdAt: Date;
  user: { name: string };
}): PublicChatMessage {
  return {
    id: row.id,
    matchId: row.matchId,
    userId: row.userId,
    name: row.user.name,
    text: row.text,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function postChatMessage(params: {
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  options?: PostChatOptions;
}): Promise<{ message: PublicChatMessage; retryAfterSeconds?: number }> {
  const { matchId, userId, options } = params;
  const text = params.text.trim();

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);
  }

  // Enforce rolling 5-messages / 10-seconds limit BEFORE calling AI moderation.
  const limiter = options?.limiter ?? chatRateLimiter;
  const decision =
    options?.limiter !== undefined
      ? limiter.consume(userId, options?.nowMs)
      : await limiter.consumeDistributed(userId, options?.nowMs);
  if (!decision.allowed) {
    throw new AppError(
      429,
      'RATE_LIMIT_EXCEEDED',
      `Rate limit exceeded. Please wait ${decision.retryAfterSeconds} second${decision.retryAfterSeconds === 1 ? '' : 's'} before sending another message.`,
      { retryAfterSeconds: decision.retryAfterSeconds },
    );
  }

  const moderator = options?.moderator ?? moderateChatMessage;
  const moderation = await moderator(text);

  if (!moderation.allowed) {
    throw new AppError(
      422,
      'MESSAGE_REJECTED',
      `Message rejected by moderation: ${moderation.reason}`,
      { reason: moderation.reason },
    );
  }

  const created = await prisma.chatMessage.create({
    data: {
      matchId,
      userId,
      text,
    },
    include: {
      user: { select: { name: true } },
    },
  });

  const message = serializeChatRow(created);

  // Broadcast strictly AFTER successful moderation and PostgreSQL commit.
  const broadcastFn =
    options?.broadcast ??
    ((id: string, payload: Record<string, unknown>) => matchWsHub.broadcastMatchEvent(id, payload));

  broadcastFn(matchId, {
    type: 'chat_message',
    message,
  });

  return { message };
}

export async function getChatHistory(params: {
  matchId: string;
  limit?: number;
  cursor?: string;
}): Promise<ChatHistoryPage> {
  const { matchId, cursor } = params;
  const limit = Math.min(100, Math.max(1, params.limit ?? 50));

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);
  }

  let cursorWhere: Record<string, unknown> = {};
  if (cursor) {
    const cursorMsg = await prisma.chatMessage.findFirst({
      where: { id: cursor, matchId },
      select: { id: true, createdAt: true },
    });
    if (!cursorMsg) {
      throw new AppError(400, 'INVALID_CURSOR', 'Chat pagination cursor is invalid');
    }
    cursorWhere = {
      OR: [
        { createdAt: { lt: cursorMsg.createdAt } },
        {
          createdAt: cursorMsg.createdAt,
          id: { lt: cursorMsg.id },
        },
      ],
    };
  }

  // Query newest-first with limit+1 to detect hasMore, then reverse into chronological order.
  const rows = await prisma.chatMessage.findMany({
    where: {
      matchId,
      ...cursorWhere,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    include: {
      user: { select: { name: true } },
    },
  });

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const chronological = pageRows.reverse().map(serializeChatRow);
  const nextCursor = hasMore && chronological.length > 0 ? chronological[0]!.id : null;

  return {
    matchId,
    messages: chronological,
    nextCursor,
    hasMore,
  };
}
