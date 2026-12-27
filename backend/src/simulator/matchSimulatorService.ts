import { MatchStatus, type Ball, type Innings, type Player, type Team } from '@prisma/client';
import { DEMO_MATCH_ID } from '@krikbuzz/shared';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { redisBus } from '../services/redisBus.js';
import { computeOverEligibility } from '../services/predictionService.js';
import {
  releaseSimulatorLease,
  tryAcquireOrRenewSimulatorLease,
} from '../services/simulatorLeader.js';
import { AppError } from '../utils/appError.js';
import { logger } from '../utils/logger.js';
import {
  applyDelivery,
  BALLS_PER_OVER,
  calculateRequiredRunRate,
  calculateRunRate,
  determineMatchResult,
  formatOvers,
  MAX_OVERS_PER_BOWLER,
  pickDeliveryOutcome,
  selectNextBowler,
  type DeliveryOutcomeInput,
  type EngineInningsState,
  type EnginePlayer,
} from './cricketEngine.js';
import {
  matchEventBus,
  type InningsCompletedEvent,
  type MatchCompletedEvent,
  type OverCompletedEvent,
  type OverStartedEvent,
} from './matchEvents.js';

export interface SerializedBall {
  type: 'ball';
  seq: number;
  id: string;
  matchId: string;
  cycle: number;
  innings: number;
  over: number;
  ballInOver: number;
  legalBallInOver: number | null;
  isLegalDelivery: boolean;
  deliveryType: string;
  strikerId: string;
  strikerName: string;
  nonStrikerId: string;
  nonStrikerName: string;
  bowlerId: string;
  bowlerName: string;
  runsOffBat: number;
  extraRuns: number;
  extraType: string;
  totalRuns: number;
  isBoundaryFour: boolean;
  isBoundarySix: boolean;
  isFreeHit: boolean;
  isWicket: boolean;
  dismissalType: string | null;
  dismissedPlayerId: string | null;
  runsAfterBall: number;
  wicketsAfterBall: number;
  legalBallsAfterBall: number;
  scoreAfterBall: string;
  oversAfterBall: string;
  commentary?: string | null;
  commentarySource?: string | null;
  timestamp: string;
}

export interface SerializedScoreboard {
  matchId: string;
  cycle: number;
  status: string;
  inningsNumber: number;
  battingTeam: {
    id: string;
    name: string;
    shortName: string;
    primaryColor: string | null;
  };
  bowlingTeam: {
    id: string;
    name: string;
    shortName: string;
    primaryColor: string | null;
  };
  runs: number;
  wickets: number;
  overs: string;
  legalBalls: number;
  extras: number;
  wides: number;
  noBalls: number;
  fours: number;
  sixes: number;
  runRate: number;
  requiredRunRate: number | null;
  target: number | null;
  runsNeeded: number | null;
  ballsRemaining: number | null;
  isFreeHit: boolean;
  striker: { id: string; name: string; role: string } | null;
  nonStriker: { id: string; name: string; role: string } | null;
  bowler: { id: string; name: string; role: string } | null;
  lastSeq: number;
  lastResult: string | null;
  predictionWindow?: {
    cycle: number;
    innings: number;
    eligibleOver: number | null;
    lockedOver: number | null;
    totalOvers: number;
    lastSeq: number;
    allowFutureOvers?: boolean;
  };
}

export interface SimulationResult {
  ball: SerializedBall;
  scoreboard: SerializedScoreboard;
  committedAtMs: number;
  events: {
    overStarted: OverStartedEvent | null;
    overCompleted: OverCompletedEvent | null;
    inningsCompleted: InningsCompletedEvent | null;
    matchCompleted: MatchCompletedEvent | null;
  };
}

export interface SimulateDeliveryOptions {
  outcome?: DeliveryOutcomeInput;
  rng?: () => number;
  leaseGuard?: {
    ownerId: string;
    fencingToken: number;
  };
}

interface RosterCacheEntry {
  players: EnginePlayer[];
  playerMap: Map<string, EnginePlayer>;
}

interface InningsRuntimeCache {
  inningsId: string;
  overNumber: number;
  overBallCount: number;
  overRuns: number;
  overWickets: number;
  bowlerLegalBalls: Map<string, number>;
  syncedLastSeq: number;
}

const rosterCache = new Map<string, RosterCacheEntry>();
const runtimeCache = new Map<string, InningsRuntimeCache>();

function toEnginePlayer(player: Player): EnginePlayer {
  return {
    id: player.id,
    name: player.name,
    role: player.role,
    battingOrder: player.battingOrder,
  };
}

async function getTeamRoster(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  teamId: string,
): Promise<RosterCacheEntry> {
  const cached = rosterCache.get(teamId);
  if (cached) {
    return cached;
  }
  const dbPlayers = await tx.player.findMany({
    where: { teamId },
    orderBy: { battingOrder: 'asc' },
  });
  const players = dbPlayers.map(toEnginePlayer);
  const entry: RosterCacheEntry = {
    players,
    playerMap: new Map(players.map((p) => [p.id, p])),
  };
  rosterCache.set(teamId, entry);
  return entry;
}

function serializeTeam(team: Team) {
  return {
    id: team.id,
    name: team.name,
    shortName: team.shortName,
    primaryColor: team.primaryColor,
  };
}

function buildScoreboard(params: {
  matchId: string;
  totalOvers: number;
  matchStatus: MatchStatus;
  cycleNumber: number;
  lastSeq: number;
  lastResult: string | null;
  innings: Pick<
    Innings,
    | 'inningsNumber'
    | 'runs'
    | 'wickets'
    | 'legalBalls'
    | 'extras'
    | 'wides'
    | 'noBalls'
    | 'fours'
    | 'sixes'
    | 'target'
    | 'isFreeHit'
    | 'strikerId'
    | 'nonStrikerId'
    | 'currentBowlerId'
  >;
  battingTeam: Team;
  bowlingTeam: Team;
  playerLookup: Map<string, { id: string; name: string; role: string }>;
  predictionWindow?: SerializedScoreboard['predictionWindow'];
}): SerializedScoreboard {
  const { innings, totalOvers } = params;
  const maxLegalBalls = totalOvers * BALLS_PER_OVER;
  const ballsRemaining =
    innings.target !== null ? Math.max(0, maxLegalBalls - innings.legalBalls) : null;
  const runsNeeded = innings.target !== null ? Math.max(0, innings.target - innings.runs) : null;

  const striker = innings.strikerId ? (params.playerLookup.get(innings.strikerId) ?? null) : null;
  const nonStriker = innings.nonStrikerId
    ? (params.playerLookup.get(innings.nonStrikerId) ?? null)
    : null;
  const bowler = innings.currentBowlerId
    ? (params.playerLookup.get(innings.currentBowlerId) ?? null)
    : null;

  return {
    matchId: params.matchId,
    cycle: params.cycleNumber,
    status: params.matchStatus,
    inningsNumber: innings.inningsNumber,
    battingTeam: serializeTeam(params.battingTeam),
    bowlingTeam: serializeTeam(params.bowlingTeam),
    runs: innings.runs,
    wickets: innings.wickets,
    overs: formatOvers(innings.legalBalls),
    legalBalls: innings.legalBalls,
    extras: innings.extras,
    wides: innings.wides,
    noBalls: innings.noBalls,
    fours: innings.fours,
    sixes: innings.sixes,
    runRate: calculateRunRate(innings.runs, innings.legalBalls),
    requiredRunRate: calculateRequiredRunRate(
      innings.target,
      innings.runs,
      innings.legalBalls,
      totalOvers,
    ),
    target: innings.target,
    runsNeeded,
    ballsRemaining,
    isFreeHit: innings.isFreeHit,
    striker: striker ? { id: striker.id, name: striker.name, role: striker.role } : null,
    nonStriker: nonStriker
      ? { id: nonStriker.id, name: nonStriker.name, role: nonStriker.role }
      : null,
    bowler: bowler ? { id: bowler.id, name: bowler.name, role: bowler.role } : null,
    lastSeq: params.lastSeq,
    lastResult: params.lastResult,
    ...(params.predictionWindow ? { predictionWindow: params.predictionWindow } : {}),
  };
}

export function serializeBallRecord(
  ball: Ball,
  cycleNumber: number,
  strikerName: string,
  nonStrikerName: string,
  bowlerName: string,
  commentary: string | null = null,
  commentarySource: string | null = null,
): SerializedBall {
  return {
    type: 'ball',
    seq: ball.seq,
    id: ball.id,
    matchId: ball.matchId,
    cycle: cycleNumber,
    innings: ball.inningsNumber,
    over: ball.overNumber,
    ballInOver: ball.ballInOver,
    legalBallInOver: ball.legalBallInOver,
    isLegalDelivery: ball.isLegalDelivery,
    deliveryType: ball.deliveryType,
    strikerId: ball.strikerId,
    strikerName,
    nonStrikerId: ball.nonStrikerId,
    nonStrikerName,
    bowlerId: ball.bowlerId,
    bowlerName,
    runsOffBat: ball.runsOffBat,
    extraRuns: ball.extraRuns,
    extraType: ball.extraType,
    totalRuns: ball.totalRuns,
    isBoundaryFour: ball.isBoundaryFour,
    isBoundarySix: ball.isBoundarySix,
    isFreeHit: ball.isFreeHit,
    isWicket: ball.isWicket,
    dismissalType: ball.dismissalType,
    dismissedPlayerId: ball.dismissedPlayerId,
    runsAfterBall: ball.runsAfterBall,
    wicketsAfterBall: ball.wicketsAfterBall,
    legalBallsAfterBall: ball.legalBallsAfterBall,
    scoreAfterBall: ball.scoreAfterBall,
    oversAfterBall: ball.oversAfterBall,
    commentary,
    commentarySource,
    timestamp: ball.createdAt.toISOString(),
  };
}

/**
 * Atomically simulates and persists exactly one delivery for the given match.
 * Uses PostgreSQL row-level locking (`SELECT ... FOR UPDATE`) on the match row
 * to guarantee strict monotonic sequence allocation and prevent race conditions
 * between automatic ticks and manual admin simulation calls.
 */
export async function simulateSingleDelivery(
  matchId: string,
  options: SimulateDeliveryOptions = {},
): Promise<SimulationResult> {
  const rng = options.rng ?? Math.random;

  const result = await prisma.$transaction(
    async (tx) => {
      // 1. Acquire row-level lock on the match row (and verify fencing lease when running distributed).
      if (options.leaseGuard) {
        const nowCheck = new Date();
        const guardRows = await tx.$queryRaw<Array<{ id: string; lease_ok: boolean }>>`
          SELECT
            m.id,
            EXISTS (
              SELECT 1 FROM simulator_leases sl
              WHERE sl.match_id = m.id
                AND sl.owner_id = ${options.leaseGuard.ownerId}
                AND sl.fencing_token = ${options.leaseGuard.fencingToken}
                AND sl.expires_at > ${nowCheck}
            ) AS lease_ok
          FROM matches m
          WHERE m.id = ${matchId}
          FOR UPDATE OF m
        `;
        if (guardRows.length === 0) {
          throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);
        }
        if (!guardRows[0]!.lease_ok) {
          throw new AppError(409, 'SIMULATOR_LEASE_LOST', 'Simulator leader lease is no longer valid');
        }
      } else {
        const lockedRows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE
        `;
        if (lockedRows.length === 0) {
          throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);
        }
      }

      // 2. Single composite read for match + teams + latest cycles + innings.
      const match = await tx.match.findUnique({
        where: { id: matchId },
        include: {
          homeTeam: true,
          awayTeam: true,
          cycles: {
            orderBy: { cycleNumber: 'desc' },
            take: 1,
            include: {
              innings: {
                orderBy: { inningsNumber: 'asc' },
              },
            },
          },
        },
      });
      if (!match) {
        throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);
      }

      if (match.status === MatchStatus.COMPLETED && !match.isAlwaysLive) {
        throw new AppError(
          409,
          'MATCH_ALREADY_COMPLETED',
          `Match "${matchId}" is already completed`,
        );
      }

      let cycle = match.cycles.find((c) => c.cycleNumber === match.currentCycleNumber) ?? null;
      if (!cycle) {
        const createdCycle = await tx.matchCycle.create({
          data: {
            matchId: match.id,
            cycleNumber: match.currentCycleNumber,
            status: MatchStatus.LIVE,
            startedAt: new Date(),
          },
          include: { innings: true },
        });
        cycle = createdCycle;
      }

      const activeInnings =
        cycle.innings.find((i) => i.inningsNumber === match.currentInningsNumber) ?? null;
      if (!activeInnings) {
        throw new AppError(
          500,
          'INNINGS_NOT_FOUND',
          `Active innings ${match.currentInningsNumber} missing for match "${matchId}"`,
        );
      }

      const battingTeam =
        activeInnings.battingTeamId === match.homeTeamId ? match.homeTeam : match.awayTeam;
      const bowlingTeam =
        activeInnings.bowlingTeamId === match.homeTeamId ? match.homeTeam : match.awayTeam;

      const [battingRoster, bowlingRoster] = await Promise.all([
        getTeamRoster(tx, battingTeam.id),
        getTeamRoster(tx, bowlingTeam.id),
      ]);

      if (battingRoster.players.length < 2 || bowlingRoster.players.length < 2) {
        throw new AppError(
          500,
          'ROSTER_INCOMPLETE',
          `Teams for match "${matchId}" must have at least 2 players`,
        );
      }

      const currentOverNumber = Math.floor(activeInnings.legalBalls / BALLS_PER_OVER) + 1;

      // Reuse in-memory over/bowler stats cache ONLY when strictly in sync with persisted lastSeq
      // and active innings ID; otherwise re-hydrate directly from PostgreSQL.
      const cachedStats = runtimeCache.get(match.id);
      let overBallCount: number;
      let overRuns: number;
      let overWickets: number;
      let bowlerLegalBalls: Map<string, number>;

      if (
        cachedStats &&
        cachedStats.inningsId === activeInnings.id &&
        cachedStats.overNumber === currentOverNumber &&
        cachedStats.syncedLastSeq === match.lastSeq
      ) {
        overBallCount = cachedStats.overBallCount;
        overRuns = cachedStats.overRuns;
        overWickets = cachedStats.overWickets;
        bowlerLegalBalls = new Map(cachedStats.bowlerLegalBalls);
      } else {
        const [currentOverBalls, bowlerGrouped] = await Promise.all([
          tx.ball.findMany({
            where: {
              inningsId: activeInnings.id,
              overNumber: currentOverNumber,
            },
            select: {
              totalRuns: true,
              isWicket: true,
            },
          }),
          tx.ball.groupBy({
            by: ['bowlerId'],
            where: {
              inningsId: activeInnings.id,
              isLegalDelivery: true,
            },
            _count: { _all: true },
          }),
        ]);
        overBallCount = currentOverBalls.length;
        overRuns = currentOverBalls.reduce((sum, b) => sum + b.totalRuns, 0);
        overWickets = currentOverBalls.reduce((sum, b) => sum + (b.isWicket ? 1 : 0), 0);
        bowlerLegalBalls = new Map(bowlerGrouped.map((row) => [row.bowlerId, row._count._all]));
      }

      const initialStrikerId = activeInnings.strikerId ?? battingRoster.players[0]!.id;
      const initialNonStrikerId = activeInnings.nonStrikerId ?? battingRoster.players[1]!.id;
      const initialBowlerId =
        activeInnings.currentBowlerId ??
        selectNextBowler(
          bowlingRoster.players,
          bowlerLegalBalls,
          activeInnings.lastBowlerId,
          MAX_OVERS_PER_BOWLER,
          rng,
        ).id;

      const engineState: EngineInningsState = {
        runs: activeInnings.runs,
        wickets: activeInnings.wickets,
        legalBalls: activeInnings.legalBalls,
        extras: activeInnings.extras,
        wides: activeInnings.wides,
        noBalls: activeInnings.noBalls,
        byes: activeInnings.byes,
        legByes: activeInnings.legByes,
        fours: activeInnings.fours,
        sixes: activeInnings.sixes,
        target: activeInnings.target,
        isFreeHit: activeInnings.isFreeHit,
        nextBatterIndex: activeInnings.nextBatterIndex,
        strikerId: initialStrikerId,
        nonStrikerId: initialNonStrikerId,
        currentBowlerId: initialBowlerId,
        lastBowlerId: activeInnings.lastBowlerId,
        currentOverBallCount: overBallCount,
        currentOverRuns: overRuns,
        currentOverWickets: overWickets,
      };

      const outcome = options.outcome ?? pickDeliveryOutcome(rng, engineState.isFreeHit);
      const computation = applyDelivery(
        engineState,
        battingRoster.players,
        bowlingRoster.players,
        bowlerLegalBalls,
        outcome,
        match.totalOvers,
        rng,
      );

      const seq = match.nextSeq;
      const now = new Date();

      const createdBall = await tx.ball.create({
        data: {
          matchId: match.id,
          cycleId: cycle.id,
          inningsId: activeInnings.id,
          seq,
          inningsNumber: activeInnings.inningsNumber,
          overNumber: computation.overNumber,
          ballInOver: computation.ballInOver,
          legalBallInOver: computation.legalBallInOver,
          isLegalDelivery: computation.isLegalDelivery,
          deliveryType: computation.deliveryType,
          strikerId: engineState.strikerId,
          nonStrikerId: engineState.nonStrikerId,
          bowlerId: engineState.currentBowlerId,
          runsOffBat: computation.runsOffBat,
          extraRuns: computation.extraRuns,
          extraType: computation.extraType,
          totalRuns: computation.totalRuns,
          isBoundaryFour: computation.isBoundaryFour,
          isBoundarySix: computation.isBoundarySix,
          isFreeHit: computation.wasFreeHit,
          isWicket: computation.isWicket,
          dismissalType: computation.dismissalType,
          dismissedPlayerId: computation.dismissedPlayerId,
          runsAfterBall: computation.nextState.runs,
          wicketsAfterBall: computation.nextState.wickets,
          legalBallsAfterBall: computation.nextState.legalBalls,
          scoreAfterBall: computation.scoreAfterBall,
          oversAfterBall: computation.oversAfterBall,
        },
      });

      const updatedInnings = await tx.innings.update({
        where: { id: activeInnings.id },
        data: {
          runs: computation.nextState.runs,
          wickets: computation.nextState.wickets,
          legalBalls: computation.nextState.legalBalls,
          extras: computation.nextState.extras,
          wides: computation.nextState.wides,
          noBalls: computation.nextState.noBalls,
          fours: computation.nextState.fours,
          sixes: computation.nextState.sixes,
          isFreeHit: computation.nextState.isFreeHit,
          nextBatterIndex: computation.nextState.nextBatterIndex,
          strikerId: computation.nextState.strikerId,
          nonStrikerId: computation.nextState.nonStrikerId,
          currentBowlerId: computation.nextState.currentBowlerId,
          lastBowlerId: computation.nextState.lastBowlerId,
          status: computation.inningsCompleted ? MatchStatus.COMPLETED : MatchStatus.LIVE,
          isCompleted: computation.inningsCompleted,
          startedAt: activeInnings.startedAt ?? now,
          completedAt: computation.inningsCompleted ? now : null,
        },
      });

      if (cycle.status === MatchStatus.UPCOMING) {
        await tx.matchCycle.update({
          where: { id: cycle.id },
          data: { status: MatchStatus.LIVE, startedAt: cycle.startedAt ?? now },
        });
      }

      const overStarted: OverStartedEvent | null = computation.isFirstBallOfOver
        ? {
            matchId: match.id,
            cycleNumber: cycle.cycleNumber,
            inningsNumber: activeInnings.inningsNumber,
            overNumber: computation.overNumber,
            seq,
            triggerDeliveryType: computation.deliveryType,
          }
        : null;

      const overCompleted: OverCompletedEvent | null = computation.overCompleted
        ? {
            matchId: match.id,
            cycleNumber: cycle.cycleNumber,
            inningsNumber: activeInnings.inningsNumber,
            overNumber: computation.overNumber,
            totalRunsInOver: computation.totalRunsInOver,
            wicketsInOver: computation.wicketsInOver,
            legalBallsInOver: BALLS_PER_OVER,
            seq,
          }
        : null;

      let inningsCompleted: InningsCompletedEvent | null = null;
      let matchCompleted: MatchCompletedEvent | null = null;
      let nextCycleNumber = match.currentCycleNumber;
      let nextInningsNumber = match.currentInningsNumber;
      let nextMatchStatus: MatchStatus = MatchStatus.LIVE;
      let lastResult: string | null = null;

      if (computation.inningsCompleted) {
        if (activeInnings.inningsNumber === 1) {
          const target = updatedInnings.runs + 1;
          inningsCompleted = {
            matchId: match.id,
            cycleNumber: cycle.cycleNumber,
            inningsNumber: 1,
            runs: updatedInnings.runs,
            wickets: updatedInnings.wickets,
            legalBalls: updatedInnings.legalBalls,
            target,
            seq,
          };

          await tx.innings.update({
            where: {
              cycleId_inningsNumber: {
                cycleId: cycle.id,
                inningsNumber: 2,
              },
            },
            data: {
              target,
              status: MatchStatus.UPCOMING,
              isCompleted: false,
            },
          });

          nextInningsNumber = 2;
        } else {
          const firstInnings = cycle.innings.find((i) => i.inningsNumber === 1) ?? null;

          const firstTeam =
            firstInnings?.battingTeamId === match.homeTeamId ? match.homeTeam : match.awayTeam;
          const secondTeam = battingTeam;

          const outcomeSummary = determineMatchResult({
            firstInningsBattingTeamId: firstTeam.id,
            firstInningsBattingTeamName: firstTeam.name,
            firstInningsRuns: firstInnings?.runs ?? Math.max(0, (updatedInnings.target ?? 1) - 1),
            secondInningsBattingTeamId: secondTeam.id,
            secondInningsBattingTeamName: secondTeam.name,
            secondInningsRuns: updatedInnings.runs,
            secondInningsWickets: updatedInnings.wickets,
          });

          lastResult = outcomeSummary.resultSummary;

          inningsCompleted = {
            matchId: match.id,
            cycleNumber: cycle.cycleNumber,
            inningsNumber: 2,
            runs: updatedInnings.runs,
            wickets: updatedInnings.wickets,
            legalBalls: updatedInnings.legalBalls,
            target: updatedInnings.target,
            seq,
          };

          await tx.matchCycle.update({
            where: { id: cycle.id },
            data: {
              status: MatchStatus.COMPLETED,
              winnerTeamId: outcomeSummary.winnerTeamId,
              resultSummary: outcomeSummary.resultSummary,
              endedAt: now,
            },
          });

          if (match.isAlwaysLive) {
            nextCycleNumber = cycle.cycleNumber + 1;
            nextInningsNumber = 1;
            nextMatchStatus = MatchStatus.LIVE;

            const firstBatTeam = nextCycleNumber % 2 === 1 ? match.homeTeam : match.awayTeam;
            const secondBatTeam = nextCycleNumber % 2 === 1 ? match.awayTeam : match.homeTeam;
            const [firstRoster, secondRoster] = await Promise.all([
              getTeamRoster(tx, firstBatTeam.id),
              getTeamRoster(tx, secondBatTeam.id),
            ]);

            const nextCycle = await tx.matchCycle.create({
              data: {
                matchId: match.id,
                cycleNumber: nextCycleNumber,
                status: MatchStatus.UPCOMING,
              },
            });

            await tx.innings.createMany({
              data: [
                {
                  matchId: match.id,
                  cycleId: nextCycle.id,
                  inningsNumber: 1,
                  battingTeamId: firstBatTeam.id,
                  bowlingTeamId: secondBatTeam.id,
                  runs: 0,
                  wickets: 0,
                  legalBalls: 0,
                  strikerId: firstRoster.players[0]!.id,
                  nonStrikerId: firstRoster.players[1]!.id,
                  currentBowlerId: secondRoster.players[secondRoster.players.length - 1]!.id,
                },
                {
                  matchId: match.id,
                  cycleId: nextCycle.id,
                  inningsNumber: 2,
                  battingTeamId: secondBatTeam.id,
                  bowlingTeamId: firstBatTeam.id,
                  runs: 0,
                  wickets: 0,
                  legalBalls: 0,
                  strikerId: secondRoster.players[0]!.id,
                  nonStrikerId: secondRoster.players[1]!.id,
                  currentBowlerId: firstRoster.players[firstRoster.players.length - 1]!.id,
                },
              ],
            });

            matchCompleted = {
              matchId: match.id,
              cycleNumber: cycle.cycleNumber,
              nextCycleNumber,
              winnerTeamId: outcomeSummary.winnerTeamId,
              resultSummary: outcomeSummary.resultSummary,
              seq,
            };
          } else {
            nextMatchStatus = MatchStatus.COMPLETED;
            matchCompleted = {
              matchId: match.id,
              cycleNumber: cycle.cycleNumber,
              nextCycleNumber: null,
              winnerTeamId: outcomeSummary.winnerTeamId,
              resultSummary: outcomeSummary.resultSummary,
              seq,
            };
          }
        }
      }

      // Strictly monotonic sequence numbers: ALWAYS increment nextSeq, NEVER reset.
      await tx.match.update({
        where: { id: match.id },
        data: {
          status: nextMatchStatus,
          currentCycleNumber: nextCycleNumber,
          currentInningsNumber: nextInningsNumber,
          nextSeq: seq + 1,
          lastSeq: seq,
        },
      });

      const nextBowlerBalls = new Map(bowlerLegalBalls);
      if (computation.isLegalDelivery) {
        nextBowlerBalls.set(
          engineState.currentBowlerId,
          (nextBowlerBalls.get(engineState.currentBowlerId) ?? 0) + 1,
        );
      }

      const nextCache: InningsRuntimeCache | null = computation.inningsCompleted
        ? null
        : {
            inningsId: activeInnings.id,
            overNumber: Math.floor(computation.nextState.legalBalls / BALLS_PER_OVER) + 1,
            overBallCount: computation.nextState.currentOverBallCount,
            overRuns: computation.nextState.currentOverRuns,
            overWickets: computation.nextState.currentOverWickets,
            bowlerLegalBalls: nextBowlerBalls,
            syncedLastSeq: seq,
          };

      const playerLookup = new Map<string, { id: string; name: string; role: string }>();
      for (const p of battingRoster.players) {
        playerLookup.set(p.id, p);
      }
      for (const p of bowlingRoster.players) {
        playerLookup.set(p.id, p);
      }

      const serializedBall = serializeBallRecord(
        createdBall,
        cycle.cycleNumber,
        playerLookup.get(createdBall.strikerId)?.name ?? createdBall.strikerId,
        playerLookup.get(createdBall.nonStrikerId)?.name ?? createdBall.nonStrikerId,
        playerLookup.get(createdBall.bowlerId)?.name ?? createdBall.bowlerId,
      );

      const predictionWindow: SerializedScoreboard['predictionWindow'] = computation.inningsCompleted
        ? activeInnings.inningsNumber === 1
          ? {
              cycle: cycle.cycleNumber,
              innings: 2,
              eligibleOver: 1,
              lockedOver: null,
              totalOvers: match.totalOvers,
              lastSeq: seq,
              allowFutureOvers: env.ALLOW_FUTURE_OVER_PREDICTIONS,
            }
          : match.isAlwaysLive
            ? {
                cycle: nextCycleNumber,
                innings: 1,
                eligibleOver: 1,
                lockedOver: null,
                totalOvers: match.totalOvers,
                lastSeq: seq,
                allowFutureOvers: env.ALLOW_FUTURE_OVER_PREDICTIONS,
              }
            : {
                cycle: cycle.cycleNumber,
                innings: activeInnings.inningsNumber,
                eligibleOver: null,
                lockedOver: computation.overNumber,
                totalOvers: match.totalOvers,
                lastSeq: seq,
                allowFutureOvers: env.ALLOW_FUTURE_OVER_PREDICTIONS,
              }
        : {
            cycle: cycle.cycleNumber,
            innings: activeInnings.inningsNumber,
            ...computeOverEligibility({
              legalBalls: computation.nextState.legalBalls,
              totalOvers: match.totalOvers,
              ballsInCurrentOver: computation.nextState.currentOverBallCount,
              inningsCompleted: false,
            }),
            totalOvers: match.totalOvers,
            lastSeq: seq,
            allowFutureOvers: env.ALLOW_FUTURE_OVER_PREDICTIONS,
          };

      const scoreboard = buildScoreboard({
        matchId: match.id,
        totalOvers: match.totalOvers,
        matchStatus: nextMatchStatus,
        cycleNumber: cycle.cycleNumber,
        lastSeq: seq,
        lastResult,
        innings: updatedInnings,
        battingTeam,
        bowlingTeam,
        playerLookup,
        predictionWindow,
      });

      return {
        ball: serializedBall,
        scoreboard,
        overTotalRuns: computation.totalRunsInOver,
        nextCache,
        events: {
          overStarted,
          overCompleted,
          inningsCompleted,
          matchCompleted,
        },
      };
    },
    {
      maxWait: 10_000,
      timeout: 20_000,
    },
  );

  const committedAtMs = Date.now();

  // Update in-memory cache strictly AFTER commit.
  if (result.nextCache) {
    runtimeCache.set(matchId, result.nextCache);
  } else {
    runtimeCache.delete(matchId);
  }

  // Emit internal events strictly AFTER the database transaction commits.
  if (result.events.overStarted) {
    matchEventBus.emitSafe('over_started', result.events.overStarted);
  }

  matchEventBus.emitSafe('ball', {
    type: 'ball',
    seq: result.ball.seq,
    matchId: result.ball.matchId,
    cycleNumber: result.ball.cycle,
    inningsNumber: result.ball.innings,
    overNumber: result.ball.over,
    ballInOver: result.ball.ballInOver,
    ball: result.ball as unknown as Record<string, unknown>,
    scoreboard: result.scoreboard as unknown as Record<string, unknown>,
    overTotalRuns: result.overTotalRuns,
    committedAtMs,
  });

  if (result.events.overCompleted) {
    matchEventBus.emitSafe('over_completed', result.events.overCompleted);
  }
  if (result.events.inningsCompleted) {
    matchEventBus.emitSafe('innings_completed', result.events.inningsCompleted);
  }
  if (result.events.matchCompleted) {
    matchEventBus.emitSafe('match_completed', result.events.matchCompleted);
  }

  return {
    ball: result.ball,
    scoreboard: result.scoreboard,
    committedAtMs,
    events: result.events,
  };
}

export async function getMatchScoreboardSnapshot(
  matchId: string,
): Promise<{ lastSeq: number; scoreboard: SerializedScoreboard | null } | null> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      homeTeam: true,
      awayTeam: true,
      cycles: {
        orderBy: { cycleNumber: 'desc' },
        take: 2,
        include: {
          innings: { orderBy: { inningsNumber: 'asc' } },
        },
      },
    },
  });

  if (!match) {
    return null;
  }

  const players = await prisma.player.findMany({
    where: { teamId: { in: [match.homeTeamId, match.awayTeamId] } },
    select: { id: true, name: true, role: true },
  });
  const playerLookup = new Map(players.map((p) => [p.id, p]));

  const activeCycle =
    match.cycles.find((c) => c.cycleNumber === match.currentCycleNumber) ?? match.cycles[0];
  const previousCompletedCycle = match.cycles.find(
    (c) => c.status === MatchStatus.COMPLETED && c.cycleNumber < match.currentCycleNumber,
  );
  const activeInnings =
    activeCycle?.innings.find((i) => i.inningsNumber === match.currentInningsNumber) ??
    activeCycle?.innings[0];

  const battingTeam =
    activeInnings?.battingTeamId === match.homeTeamId ? match.homeTeam : match.awayTeam;
  const bowlingTeam =
    activeInnings?.bowlingTeamId === match.homeTeamId ? match.homeTeam : match.awayTeam;

  const currentOverForWindow = activeInnings
    ? Math.floor(activeInnings.legalBalls / BALLS_PER_OVER) + 1
    : 1;
  const ballsInCurrentOver = activeInnings
    ? await prisma.ball.count({
        where: { inningsId: activeInnings.id, overNumber: currentOverForWindow },
      })
    : 0;
  const predictionWindow = activeInnings
    ? {
        cycle: activeCycle?.cycleNumber ?? match.currentCycleNumber,
        innings: match.currentInningsNumber,
        ...computeOverEligibility({
          legalBalls: activeInnings.legalBalls,
          totalOvers: match.totalOvers,
          ballsInCurrentOver,
          inningsCompleted: activeInnings.isCompleted,
        }),
        totalOvers: match.totalOvers,
        lastSeq: match.lastSeq,
        allowFutureOvers: env.ALLOW_FUTURE_OVER_PREDICTIONS,
      }
    : undefined;

  const scoreboard = activeInnings
    ? buildScoreboard({
        matchId: match.id,
        totalOvers: match.totalOvers,
        matchStatus: match.status,
        cycleNumber: activeCycle?.cycleNumber ?? match.currentCycleNumber,
        lastSeq: match.lastSeq,
        lastResult: previousCompletedCycle?.resultSummary ?? null,
        innings: activeInnings,
        battingTeam,
        bowlingTeam,
        playerLookup,
        predictionWindow,
      })
    : null;

  return { lastSeq: match.lastSeq, scoreboard };
}

export async function listMatchesWithScoreboard() {
  const matches = await prisma.match.findMany({
    include: {
      homeTeam: true,
      awayTeam: true,
      cycles: {
        orderBy: { cycleNumber: 'desc' },
        take: 2,
        include: {
          innings: {
            orderBy: { inningsNumber: 'asc' },
          },
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  const allTeamIds = new Set<string>();
  for (const m of matches) {
    allTeamIds.add(m.homeTeamId);
    allTeamIds.add(m.awayTeamId);
  }

  const players = await prisma.player.findMany({
    where: { teamId: { in: [...allTeamIds] } },
    select: { id: true, name: true, role: true },
  });
  const playerLookup = new Map(players.map((p) => [p.id, p]));

  return matches.map((match) => {
    const activeCycle =
      match.cycles.find((c) => c.cycleNumber === match.currentCycleNumber) ?? match.cycles[0];
    const previousCompletedCycle = match.cycles.find(
      (c) => c.status === MatchStatus.COMPLETED && c.cycleNumber < match.currentCycleNumber,
    );
    const activeInnings =
      activeCycle?.innings.find((i) => i.inningsNumber === match.currentInningsNumber) ??
      activeCycle?.innings[0];

    const battingTeam =
      activeInnings?.battingTeamId === match.homeTeamId ? match.homeTeam : match.awayTeam;
    const bowlingTeam =
      activeInnings?.bowlingTeamId === match.homeTeamId ? match.homeTeam : match.awayTeam;

    const scoreboard = activeInnings
      ? buildScoreboard({
          matchId: match.id,
          totalOvers: match.totalOvers,
          matchStatus: match.status,
          cycleNumber: activeCycle?.cycleNumber ?? match.currentCycleNumber,
          lastSeq: match.lastSeq,
          lastResult: previousCompletedCycle?.resultSummary ?? null,
          innings: activeInnings,
          battingTeam,
          bowlingTeam,
          playerLookup,
        })
      : null;

    return {
      id: match.id,
      title: match.title,
      format: match.format,
      totalOvers: match.totalOvers,
      venue: match.venue,
      status: match.status,
      cycle: match.currentCycleNumber,
      currentInnings: match.currentInningsNumber,
      lastSeq: match.lastSeq,
      isAlwaysLive: match.isAlwaysLive,
      homeTeam: serializeTeam(match.homeTeam),
      awayTeam: serializeTeam(match.awayTeam),
      scoreboard,
      updatedAt: match.updatedAt.toISOString(),
    };
  });
}

export async function getMatchBallsSince(
  matchId: string,
  sinceSeq: number,
  maxSeq?: number,
): Promise<SerializedBall[]> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);
  }

  const balls = await prisma.ball.findMany({
    where: {
      matchId,
      seq: maxSeq !== undefined ? { gt: sinceSeq, lte: maxSeq } : { gt: sinceSeq },
    },
    orderBy: { seq: 'asc' },
    include: {
      cycle: { select: { cycleNumber: true } },
      striker: { select: { name: true } },
      nonStriker: { select: { name: true } },
      bowler: { select: { name: true } },
      aiCommentary: { select: { text: true, provider: true } },
    },
  });

  return balls.map((ball) =>
    serializeBallRecord(
      ball,
      ball.cycle.cycleNumber,
      ball.striker.name,
      ball.nonStriker.name,
      ball.bowler.name,
      ball.aiCommentary?.text ?? null,
      ball.aiCommentary?.provider ?? null,
    ),
  );
}

export class MatchSimulator {
  private readonly matchId: string;
  private readonly intervalMs: number;
  private readonly ownerId: string;
  private timer: NodeJS.Timeout | null = null;
  private leaseTimer: NodeJS.Timeout | null = null;
  private isRunning = false;
  private isTickInFlight = false;
  private isLeader = false;
  private fencingToken: number | null = null;
  private activeTickPromise: Promise<void> | null = null;
  private nextTargetAtMs = 0;

  constructor(matchId: string = DEMO_MATCH_ID, intervalMs: number = env.SIMULATOR_INTERVAL_MS) {
    this.matchId = matchId;
    // Target ~1900ms: ~1100ms headroom below 3000ms limit under Neon RTT jitter, ~800ms above warm Ollama latency.
    this.intervalMs = Math.min(1900, Math.max(500, intervalMs));
    this.ownerId = `${env.INSTANCE_ID}:${process.pid}`;
  }

  public start(): void {
    if (this.isRunning) {
      return;
    }
    this.isRunning = true;
    this.nextTargetAtMs = Date.now() + 100;
    const distributed = redisBus.isEnabled();
    if (distributed) {
      void this.refreshLease();
      this.leaseTimer = setInterval(() => {
        void this.refreshLease();
      }, 2_000);
      this.leaseTimer.unref();
    } else {
      this.isLeader = true;
    }
    logger.info(
      { matchId: this.matchId, intervalMs: this.intervalMs, ownerId: this.ownerId, distributed },
      'Always-live cricket match simulator started',
    );
    this.scheduleNext(100);
  }

  public async stop(): Promise<void> {
    if (!this.isRunning && !this.timer && !this.leaseTimer) {
      return;
    }
    this.isRunning = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.leaseTimer) {
      clearInterval(this.leaseTimer);
      this.leaseTimer = null;
    }
    if (this.activeTickPromise) {
      await this.activeTickPromise;
    }
    if (redisBus.isEnabled() && this.isLeader) {
      await releaseSimulatorLease(this.matchId, this.ownerId);
    }
    this.isLeader = false;
    this.fencingToken = null;
    logger.info({ matchId: this.matchId, ownerId: this.ownerId }, 'Cricket match simulator stopped cleanly');
  }

  public getStatus(): {
    matchId: string;
    isRunning: boolean;
    intervalMs: number;
    isLeader: boolean;
    ownerId: string;
  } {
    return {
      matchId: this.matchId,
      isRunning: this.isRunning,
      intervalMs: this.intervalMs,
      isLeader: this.isLeader,
      ownerId: this.ownerId,
    };
  }

  private async refreshLease(): Promise<void> {
    if (!this.isRunning) {
      return;
    }
    try {
      const lease = await tryAcquireOrRenewSimulatorLease(this.matchId, this.ownerId, 6_000);
      const wasLeader = this.isLeader;
      this.isLeader = lease.acquired;
      this.fencingToken = lease.acquired ? lease.fencingToken : null;
      if (lease.acquired && !wasLeader) {
        logger.info(
          { matchId: this.matchId, ownerId: this.ownerId, fencingToken: lease.fencingToken },
          'Acquired simulator leader lease',
        );
      } else if (!lease.acquired && wasLeader) {
        logger.warn(
          { matchId: this.matchId, ownerId: this.ownerId, currentOwner: lease.ownerId },
          'Lost simulator leader lease; stepping down to standby',
        );
      }
    } catch (err) {
      logger.warn({ err: String(err), matchId: this.matchId }, 'Failed to refresh simulator lease');
      this.isLeader = false;
      this.fencingToken = null;
    }
  }

  private scheduleNext(delayMs: number): void {
    if (!this.isRunning) {
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.executeTick();
    }, delayMs);
    this.timer.unref();
  }

  private async executeTick(): Promise<void> {
    if (!this.isRunning || this.isTickInFlight) {
      return;
    }
    this.isTickInFlight = true;

    const tickTask = (async () => {
      try {
        if (redisBus.isEnabled() && (!this.isLeader || this.fencingToken === null)) {
          return;
        }
        const leaseGuard =
          redisBus.isEnabled() && this.fencingToken !== null
            ? { ownerId: this.ownerId, fencingToken: this.fencingToken }
            : undefined;
        const res = await simulateSingleDelivery(this.matchId, { leaseGuard });
        logger.debug(
          {
            matchId: this.matchId,
            seq: res.ball.seq,
            cycle: res.ball.cycle,
            innings: res.ball.innings,
            over: `${res.ball.over}.${res.ball.ballInOver}`,
            deliveryType: res.ball.deliveryType,
            score: res.ball.scoreAfterBall,
            overs: res.ball.oversAfterBall,
          },
          'Simulated delivery committed',
        );
      } catch (err) {
        if (err instanceof AppError && err.code === 'SIMULATOR_LEASE_LOST') {
          this.isLeader = false;
          this.fencingToken = null;
          logger.warn({ matchId: this.matchId, ownerId: this.ownerId }, 'Tick aborted: lease lost');
        } else {
          logger.error({ err, matchId: this.matchId }, 'Simulator delivery tick failed');
        }
      } finally {
        this.isTickInFlight = false;
        this.activeTickPromise = null;
        // Fixed-rate drift-compensated scheduling anchored to target interval (never bursts).
        const now = Date.now();
        this.nextTargetAtMs = Math.max(now + 200, this.nextTargetAtMs + this.intervalMs);
        this.scheduleNext(this.nextTargetAtMs - now);
      }
    })();

    this.activeTickPromise = tickTask;
    await tickTask;
  }
}

export const demoMatchSimulator = new MatchSimulator(DEMO_MATCH_ID, env.SIMULATOR_INTERVAL_MS);
