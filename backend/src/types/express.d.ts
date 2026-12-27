import type { User } from '@krikbuzz/shared';

declare global {
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

export {};
