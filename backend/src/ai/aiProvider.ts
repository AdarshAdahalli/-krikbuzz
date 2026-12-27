import type { z } from 'zod';
import { env } from '../config/env.js';

export type AIErrorCode = 'AI_UNAVAILABLE' | 'AI_TIMEOUT' | 'AI_INVALID_RESPONSE';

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
      parsedJson = JSON.parse(raw);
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
        throw new AIProviderError('AI_TIMEOUT', 'AI moderation request timed out', err);
      }
      throw new AIProviderError('AI_UNAVAILABLE', 'Unable to connect to local Ollama service', err);
    } finally {
      clearTimeout(timer);
    }
  }
}

let defaultProvider: AIProvider | null = null;

export function getAIProvider(): AIProvider {
  if (defaultProvider) {
    return defaultProvider;
  }
  const providerName = env.AI_PROVIDER.trim().toLowerCase();
  if (providerName === 'ollama') {
    defaultProvider = new OllamaProvider(env.OLLAMA_BASE_URL, env.OLLAMA_MODEL);
    return defaultProvider;
  }
  throw new AIProviderError('AI_UNAVAILABLE', `Unsupported AI provider: "${env.AI_PROVIDER}"`);
}
