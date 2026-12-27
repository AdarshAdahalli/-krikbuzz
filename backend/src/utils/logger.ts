import pino from 'pino';
import { env } from '../config/env.js';

const level = env.LOG_LEVEL ?? (env.NODE_ENV === 'test' ? 'silent' : 'info');

const transport =
  env.NODE_ENV === 'development'
    ? {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'SYS:standard',
          ignore: 'pid,hostname',
        },
      }
    : undefined;

export const logger = pino({
  level,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.body.password',
      'req.body.token',
      'password',
      'passwordHash',
      'token',
      'jwtSecret',
      '*.password',
      '*.passwordHash',
      '*.token',
    ],
    censor: '[REDACTED]',
  },
  ...(transport ? { transport } : {}),
});
