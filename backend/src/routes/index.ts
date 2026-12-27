import { Router } from 'express';
import { authRouter } from './authRoutes.js';
import { healthRouter } from './healthRoutes.js';
import { matchRouter } from './matchRoutes.js';
import { notificationRouter } from './notificationRoutes.js';

export const apiRouter = Router();

apiRouter.use(healthRouter);
apiRouter.use(authRouter);
apiRouter.use(matchRouter);
apiRouter.use(notificationRouter);
