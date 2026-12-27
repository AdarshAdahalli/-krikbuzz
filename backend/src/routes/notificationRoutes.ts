import { Router } from 'express';
import {
  getPushStatusHandler,
  getVapidPublicKeyHandler,
  subscribePushHandler,
  unsubscribePushHandler,
} from '../controllers/notificationController.js';

export const notificationRouter = Router();

notificationRouter.get('/notifications/vapid-public-key', getVapidPublicKeyHandler);
notificationRouter.get('/notifications/status', getPushStatusHandler);
notificationRouter.post('/notifications/subscribe', subscribePushHandler);
notificationRouter.delete('/notifications/unsubscribe', unsubscribePushHandler);
