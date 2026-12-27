import http from 'node:http';
import {
  commentaryQueue,
  recoverRecentPendingCommentary,
} from './ai/commentaryService.js';
import { inningsSummaryService } from './ai/inningsSummaryService.js';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { disconnectPrisma } from './config/prisma.js';
import { recoverPendingPredictionSettlements } from './services/predictionService.js';
import { pushNotificationService } from './services/pushNotificationService.js';
import { redisBus } from './services/redisBus.js';
import { demoMatchSimulator } from './simulator/matchSimulatorService.js';
import { logger } from './utils/logger.js';
import { matchWsHub } from './websocket/wsHub.js';

const app = createApp();

// Dedicated HTTP server instance with native `ws` WebSocket hub attached.
export const server = http.createServer(app);
matchWsHub.attach(server);

let isShuttingDown = false;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  logger.info({ signal }, 'Graceful shutdown initiated');

  const forceExitTimer = setTimeout(() => {
    logger.error('Graceful shutdown timed out; forcing exit');
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  try {
    await demoMatchSimulator.stop();
    inningsSummaryService.stop();
    pushNotificationService.stop();
    await commentaryQueue.stop();
    await matchWsHub.close();
    await redisBus.close();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      });
    });
    await disconnectPrisma();
    clearTimeout(forceExitTimer);
    logger.info('HTTP server, simulator, and database closed cleanly');
    process.exit(0);
  } catch (err) {
    clearTimeout(forceExitTimer);
    logger.error({ err }, 'Error during graceful shutdown');
    process.exit(1);
  }
}

server.listen(env.PORT, () => {
  logger.info(
    {
      port: env.PORT,
      env: env.NODE_ENV,
      healthUrl: `http://localhost:${env.PORT}/api/health`,
      frontendOrigin: env.FRONTEND_URL,
    },
    'Krikbuzz Live backend listening',
  );

  if (env.NODE_ENV !== 'test' && env.DATABASE_URL.trim().length > 0) {
    void redisBus
      .start()
      .catch((err: unknown) => {
        logger.warn({ err: String(err) }, 'Redis startup error; continuing in degraded mode');
      })
      .finally(() => {
        commentaryQueue.setLeaderCheck(
          () => !redisBus.isEnabled() || demoMatchSimulator.getStatus().isLeader,
        );
        commentaryQueue.start();
        inningsSummaryService.start();
        pushNotificationService.start();
        demoMatchSimulator.start();
        void recoverPendingPredictionSettlements().catch((err: unknown) => {
          logger.error({ err }, 'Pending prediction settlement recovery failed on startup');
        });
        // Defer startup backfill slightly so leader lease acquisition settles first (prevents duplicate jobs across instances).
        setTimeout(() => {
          if (!redisBus.isEnabled() || demoMatchSimulator.getStatus().isLeader) {
            void recoverRecentPendingCommentary('demo', 8).catch((err: unknown) => {
              logger.error({ err }, 'Recent pending commentary recovery failed on startup');
            });
            void inningsSummaryService.recoverLatestCompletedInnings('demo').catch((err: unknown) => {
              logger.warn({ err: String(err) }, 'Innings summary recovery failed on startup');
            });
          }
        }, 4_000).unref();
      });
  }
});

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  logger.error({ reason }, 'Unhandled promise rejection');
});
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception; shutting down');
  process.exit(1);
});
