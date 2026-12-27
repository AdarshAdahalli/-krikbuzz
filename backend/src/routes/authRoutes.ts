import { Router } from 'express';
import { loginHandler, signupHandler } from '../controllers/authController.js';
import { authRateLimiter } from '../middleware/rateLimiters.js';

export const authRouter = Router();

authRouter.post('/auth/signup', authRateLimiter, signupHandler);
authRouter.post('/auth/login', authRateLimiter, loginHandler);
