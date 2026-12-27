import type { z } from 'zod';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

export type AIErrorCode =
  | 'AI_UNAVAILABLE'
  | 'AI_TIMEOUT'
  | 'AI_INVALID_RESPONSE'
  | 'AI_RATE_LIMITED'
  | 'AI_AUTH_FAILED';

export const DEFAULT_CLOUDFLARE_MODEL = '@cf/meta/llama-3.1-8b-instruct-fp8-fast';
export const SUGGESTED_CLOUDFLARE_70B_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

export class AIProviderError extends Error {
  public readonly code: AIErrorCode;

  constructor(code: AIErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'AIProviderError';
    this.code = code;
    if (cause !== undefined) {
      this.cause = cause;
    }
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export interface GenerateStructuredOptions<T> {
  systemPrompt: string;
  userPrompt: string;
  schema: z.ZodType<T>;
  timeoutMs?: number;
  temperature?: number;
  numPredict?: number;
  stop?: string[];
}

export interface GenerateTextOptions {
  systemPrompt: string;
  userPrompt: string;
  timeoutMs?: number;
  temperature?: number;
  numPredict?: number;
  stop?: string[];
}

export interface AIProvider {
  readonly name: string;
  readonly model: string;
  generateStructuredJson<T>(options: GenerateStructuredOptions<T>): Promise<T>;
  generateText(options: GenerateTextOptions): Promise<string>;
}

interface OllamaChatResponse {
  message?: {
    content?: string;
  };
  error?: string;
}

interface CloudflareWorkersAIResponse {
  success?: boolean;
  result?: {
    response?: string | Record<string, unknown> | null;
    choices?: Array<{
      message?: {
        content?: string;
      };
    }>;
  } | null;
  errors?: Array<{
    code?: number;
    message?: string;
  }>;
}

function stripMarkdownJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced?.[1]?.trim() ?? trimmed;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
  });
}

export class OllamaProvider implements AIProvider {
  public readonly name = 'ollama';
  public readonly model: string;
  private readonly baseUrl: string;

  constructor(baseUrl: string = env.OLLAMA_BASE_URL, model: string = env.OLLAMA_MODEL) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.model = model;
  }

  public async generateStructuredJson<T>(options: GenerateStructuredOptions<T>): Promise<T> {
    const raw = await this.callChat({
      systemPrompt: options.systemPrompt,
      userPrompt: options.userPrompt,
      format: 'json',
      timeoutMs: options.timeoutMs ?? 12_000,
      temperature: options.temperature ?? 0,
      numPredict: options.numPredict,
      stop: options.stop,
    });

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(stripMarkdownJsonFences(raw));
    } catch (err) {
      throw new AIProviderError('AI_INVALID_RESPONSE', 'AI returned non-JSON output', err);
    }

    const validated = options.schema.safeParse(parsedJson);
    if (!validated.success) {
      throw new AIProviderError(
        'AI_INVALID_RESPONSE',
        'AI JSON output failed schema validation',
        validated.error,
      );
    }

    return validated.data;
  }

  public async generateText(options: GenerateTextOptions): Promise<string> {
    return this.callChat({
      systemPrompt: options.systemPrompt,
      userPrompt: options.userPrompt,
      timeoutMs: options.timeoutMs ?? 15_000,
      temperature: options.temperature ?? 0.3,
      numPredict: options.numPredict,
      stop: options.stop,
    });
  }

  private async callChat(params: {
    systemPrompt: string;
    userPrompt: string;
    format?: 'json';
    timeoutMs: number;
    temperature: number;
    numPredict?: number;
    stop?: string[];
  }): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), params.timeoutMs);

    try {
      const response = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: this.model,
          stream: false,
          keep_alive: '30m',
          ...(params.format ? { format: params.format } : {}),
          options: {
            temperature: params.temperature,
            ...(params.numPredict ? { num_predict: params.numPredict } : {}),
            ...(params.stop && params.stop.length > 0 ? { stop: params.stop } : {}),
          },
          messages: [
            { role: 'system', content: params.systemPrompt },
            { role: 'user', content: params.userPrompt },
          ],
        }),
      });

      if (!response.ok) {
        throw new AIProviderError(
          'AI_UNAVAILABLE',
          `Ollama returned HTTP ${response.status}`,
        );
      }

      const body = (await response.json()) as OllamaChatResponse;
      const content = body.message?.content?.trim();
      if (!content) {
        throw new AIProviderError('AI_INVALID_RESPONSE', 'Ollama returned empty content');
      }
      return content;
    } catch (err) {
      if (err instanceof AIProviderError) {
        throw err;
      }
      if (err instanceof Error && err.name === 'AbortError') {
        throw new AIProviderError('AI_TIMEOUT', 'AI request timed out', err);
      }
      throw new AIProviderError('AI_UNAVAILABLE', 'Unable to connect to local Ollama service', err);
    } finally {
      clearTimeout(timer);
    }
  }
}

export interface CloudflareProviderConfig {
  accountId?: string;
  apiToken?: string;
  model?: string;
  baseUrl?: string;
  maxRetries?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Hosted Cloudflare Workers AI REST provider (`POST /accounts/{id}/ai/run/{model}`).
 * Uses Bearer token authentication, optional JSON mode (`response_format: json_object`),
 * Zod response validation, request timeouts, and bounded retries for transient 429/5xx.
 * Never logs or exposes API tokens.
 */
export class CloudflareProvider implements AIProvider {
  public readonly name = 'cloudflare';
  public readonly model: string;
  private readonly accountId: string;
  private readonly apiToken: string;
  private readonly baseUrl: string;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: CloudflareProviderConfig = {}) {
    this.accountId = (config.accountId ?? env.CLOUDFLARE_ACCOUNT_ID).trim();
    this.apiToken = (config.apiToken ?? env.CLOUDFLARE_API_TOKEN).trim();
    this.model = (config.model ?? env.CLOUDFLARE_MODEL).trim() || DEFAULT_CLOUDFLARE_MODEL;
    this.baseUrl = (config.baseUrl ?? 'https://api.cloudflare.com/client/v4').replace(/\/+$/, '');
    this.maxRetries = Math.max(0, Math.min(2, config.maxRetries ?? 2));
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  public async generateStructuredJson<T>(options: GenerateStructuredOptions<T>): Promise<T> {
    const raw = await this.callRunApi({
      systemPrompt: options.systemPrompt,
      userPrompt: options.userPrompt,
      jsonMode: true,
      timeoutMs: options.timeoutMs ?? 12_000,
      temperature: options.temperature ?? 0,
      maxTokens: options.numPredict ?? 128,
    });

    let parsedJson: unknown;
    if (typeof raw === 'object' && raw !== null) {
      parsedJson = raw;
    } else {
      try {
        parsedJson = JSON.parse(stripMarkdownJsonFences(raw));
      } catch (err) {
        throw new AIProviderError(
          'AI_INVALID_RESPONSE',
          'Cloudflare Workers AI returned non-JSON output',
          err,
        );
      }
    }

    const validated = options.schema.safeParse(parsedJson);
    if (!validated.success) {
      throw new AIProviderError(
        'AI_INVALID_RESPONSE',
        'Cloudflare Workers AI JSON output failed schema validation',
        validated.error,
      );
    }

    return validated.data;
  }

  public async generateText(options: GenerateTextOptions): Promise<string> {
    const raw = await this.callRunApi({
      systemPrompt: options.systemPrompt,
      userPrompt: options.userPrompt,
      jsonMode: false,
      timeoutMs: options.timeoutMs ?? 12_000,
      temperature: options.temperature ?? 0.2,
      maxTokens: options.numPredict ?? 64,
    });

    const text = (typeof raw === 'string' ? raw : JSON.stringify(raw)).trim();
    if (!text) {
      throw new AIProviderError(
        'AI_INVALID_RESPONSE',
        'Cloudflare Workers AI returned empty content',
      );
    }
    return text;
  }

  private async callRunApi(params: {
    systemPrompt: string;
    userPrompt: string;
    jsonMode: boolean;
    timeoutMs: number;
    temperature: number;
    maxTokens: number;
  }): Promise<string | Record<string, unknown>> {
    if (!this.accountId || !this.apiToken) {
      logger.warn(
        { provider: this.name, model: this.model },
        'Cloudflare Workers AI credentials missing (CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN)',
      );
      throw new AIProviderError(
        'AI_UNAVAILABLE',
        'Hosted AI credentials are not configured',
      );
    }

    const endpoint = `${this.baseUrl}/accounts/${encodeURIComponent(this.accountId)}/ai/run/${this.model}`;
    const payload: Record<string, unknown> = {
      messages: [
        { role: 'system', content: params.systemPrompt },
        { role: 'user', content: params.userPrompt },
      ],
      temperature: params.temperature,
      max_tokens: params.maxTokens,
      ...(params.jsonMode ? { response_format: { type: 'json_object' } } : {}),
    };

    let lastError: AIProviderError | null = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), params.timeoutMs);

      try {
        const response = await this.fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.apiToken}`,
            'Content-Type': 'application/json',
          },
          signal: controller.signal,
          body: JSON.stringify(payload),
        });

        if (response.status === 401 || response.status === 403) {
          logger.warn(
            { provider: this.name, model: this.model, status: response.status },
            'Cloudflare Workers AI authentication failed',
          );
          throw new AIProviderError(
            'AI_AUTH_FAILED',
            `Cloudflare Workers AI authentication failed (HTTP ${response.status})`,
          );
        }

        if (response.status === 429) {
          const retryAfterHeader = response.headers.get('retry-after');
          const retryAfterSec = retryAfterHeader ? Number.parseFloat(retryAfterHeader) : NaN;
          const delayMs = Number.isFinite(retryAfterSec)
            ? Math.min(1_500, Math.max(150, retryAfterSec * 1_000))
            : Math.min(1_500, 250 * Math.pow(2, attempt));

          logger.warn(
            { provider: this.name, model: this.model, attempt, status: 429 },
            'Cloudflare Workers AI rate limit hit',
          );
          lastError = new AIProviderError(
            'AI_RATE_LIMITED',
            'Cloudflare Workers AI rate limit exceeded',
          );
          if (attempt < this.maxRetries) {
            await sleepMs(delayMs);
            continue;
          }
          throw lastError;
        }

        if (response.status >= 500) {
          logger.warn(
            { provider: this.name, model: this.model, attempt, status: response.status },
            'Cloudflare Workers AI upstream server error',
          );
          lastError = new AIProviderError(
            'AI_UNAVAILABLE',
            `Cloudflare Workers AI returned HTTP ${response.status}`,
          );
          if (attempt < this.maxRetries) {
            await sleepMs(200 * Math.pow(2, attempt));
            continue;
          }
          throw lastError;
        }

        if (!response.ok) {
          throw new AIProviderError(
            'AI_UNAVAILABLE',
            `Cloudflare Workers AI returned HTTP ${response.status}`,
          );
        }

        const body = (await response.json()) as CloudflareWorkersAIResponse;
        if (body.success === false) {
          const firstMsg = body.errors?.[0]?.message ?? 'Cloudflare Workers AI request failed';
          logger.warn(
            { provider: this.name, model: this.model, errorCode: body.errors?.[0]?.code },
            'Cloudflare Workers AI returned success=false',
          );
          throw new AIProviderError('AI_UNAVAILABLE', firstMsg);
        }

        const content =
          body.result?.response ?? body.result?.choices?.[0]?.message?.content ?? null;

        if (content === null || content === undefined) {
          throw new AIProviderError(
            'AI_INVALID_RESPONSE',
            'Cloudflare Workers AI returned empty content',
          );
        }
        if (typeof content === 'string' && content.trim().length === 0) {
          throw new AIProviderError(
            'AI_INVALID_RESPONSE',
            'Cloudflare Workers AI returned empty text',
          );
        }
        return content;
      } catch (err) {
        if (err instanceof AIProviderError) {
          if (err.code === 'AI_AUTH_FAILED' || err.code === 'AI_INVALID_RESPONSE') {
            throw err;
          }
          lastError = err;
          throw err;
        }
        if (err instanceof Error && err.name === 'AbortError') {
          logger.warn(
            { provider: this.name, model: this.model, timeoutMs: params.timeoutMs },
            'Cloudflare Workers AI request timed out',
          );
          throw new AIProviderError(
            'AI_TIMEOUT',
            'Cloudflare Workers AI request timed out',
            err,
          );
        }
        lastError = new AIProviderError(
          'AI_UNAVAILABLE',
          'Unable to connect to Cloudflare Workers AI',
          err,
        );
        if (attempt < this.maxRetries) {
          await sleepMs(200 * Math.pow(2, attempt));
          continue;
        }
        throw lastError;
      } finally {
        clearTimeout(timer);
      }
    }

    throw (
      lastError ??
      new AIProviderError('AI_UNAVAILABLE', 'Cloudflare Workers AI request failed')
    );
  }
}

let defaultProvider: AIProvider | null = null;

export function resetAIProviderCache(): void {
  defaultProvider = null;
}

export function createAIProvider(providerNameInput: string = env.AI_PROVIDER): AIProvider {
  const providerName = providerNameInput.trim().toLowerCase();
  if (providerName === 'ollama') {
    return new OllamaProvider(env.OLLAMA_BASE_URL, env.OLLAMA_MODEL);
  }
  if (providerName === 'cloudflare') {
    return new CloudflareProvider({
      accountId: env.CLOUDFLARE_ACCOUNT_ID,
      apiToken: env.CLOUDFLARE_API_TOKEN,
      model: env.CLOUDFLARE_MODEL,
    });
  }
  throw new AIProviderError('AI_UNAVAILABLE', `Unsupported AI provider: "${providerNameInput}"`);
}

export function getAIProvider(): AIProvider {
  if (defaultProvider) {
    return defaultProvider;
  }
  defaultProvider = createAIProvider(env.AI_PROVIDER);
  return defaultProvider;
}
