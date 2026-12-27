import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../config/prisma.js';
import { getActiveCycleAskSnapshot } from '../repositories/matchStatsRepository.js';
import {
  calculateEconomy,
  calculateStrikeRate,
  formatOvers,
} from '../simulator/cricketEngine.js';
import { AppError } from '../utils/appError.js';

export interface ScorecardBatterRow {
  playerId: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
  isOnStrike: boolean;
  isNotOutActive: boolean;
}

export interface ScorecardBowlerRow {
  playerId: string;
  name: string;
  overs: string;
  legalBalls: number;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
  economy: number;
  isCurrentBowler: boolean;
}

export interface ScorecardInningsDTO {
  inningsNumber: number;
  battingTeam: { id: string; name: string };
  bowlingTeam: { id: string; name: string };
  runs: number;
  wickets: number;
  overs: string;
  legalBalls: number;
  extras: number;
  wides: number;
  noBalls: number;
  target: number | null;
  isCompleted: boolean;
  currentPartnership: { runs: number; balls: number } | null;
  batting: ScorecardBatterRow[];
  bowling: ScorecardBowlerRow[];
}

export async function getMatchScorecardHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawId = req.params.id;
    const matchId = typeof rawId === 'string' ? rawId.trim() : '';
    if (!matchId) {
      throw new AppError(400, 'INVALID_MATCH_ID', 'Match ID is required');
    }

    const snapshot = await getActiveCycleAskSnapshot(prisma, matchId);
    if (!snapshot) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);
    }

    const teamMap = new Map([
      [snapshot.homeTeam.id, snapshot.homeTeam],
      [snapshot.awayTeam.id, snapshot.awayTeam],
    ]);

    const inningsList: ScorecardInningsDTO[] = snapshot.innings.map((inn) => {
      const innBalls = snapshot.balls.filter((b) => b.inningsNumber === inn.inningsNumber);

      const batters = new Map<
        string,
        {
          playerId: string;
          name: string;
          runs: number;
          balls: number;
          fours: number;
          sixes: number;
          isOut: boolean;
          dismissal: string | null;
        }
      >();
      const bowlers = new Map<
        string,
        {
          playerId: string;
          name: string;
          legalBalls: number;
          runsConceded: number;
          wickets: number;
          wides: number;
          noBalls: number;
        }
      >();

      let partnershipRuns = 0;
      let partnershipBalls = 0;

      for (const b of innBalls) {
        const bt = batters.get(b.strikerId) ?? {
          playerId: b.strikerId,
          name: b.strikerName,
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          isOut: false,
          dismissal: null,
        };
        bt.runs += b.runsOffBat;
        if (b.extraType !== 'WIDE') bt.balls += 1;
        if (b.isBoundaryFour) bt.fours += 1;
        if (b.isBoundarySix) bt.sixes += 1;
        batters.set(b.strikerId, bt);

        // Ensure non-striker appears in batting table even if they haven't faced a ball yet.
        if (!batters.has(b.nonStrikerId)) {
          const nsName =
            snapshot.players.find((p) => p.id === b.nonStrikerId)?.name ?? b.nonStrikerId;
          batters.set(b.nonStrikerId, {
            playerId: b.nonStrikerId,
            name: nsName,
            runs: 0,
            balls: 0,
            fours: 0,
            sixes: 0,
            isOut: false,
            dismissal: null,
          });
        }

        if (b.isWicket) {
          const dismissedId = b.dismissedPlayerId ?? b.strikerId;
          const outBatter = batters.get(dismissedId);
          if (outBatter) {
            outBatter.isOut = true;
            outBatter.dismissal = b.dismissalType
              ? b.dismissalType.replace('_', ' ').toLowerCase()
              : 'out';
          }
          partnershipRuns = 0;
          partnershipBalls = 0;
        } else {
          partnershipRuns += b.totalRuns;
          if (b.isLegalDelivery) partnershipBalls += 1;
        }

        const bw = bowlers.get(b.bowlerId) ?? {
          playerId: b.bowlerId,
          name: b.bowlerName,
          legalBalls: 0,
          runsConceded: 0,
          wickets: 0,
          wides: 0,
          noBalls: 0,
        };
        if (b.isLegalDelivery) bw.legalBalls += 1;
        if (b.extraType !== 'BYE' && b.extraType !== 'LEG_BYE') {
          bw.runsConceded += b.totalRuns;
        }
        if (b.isWicket && b.dismissalType !== 'RUN_OUT') bw.wickets += 1;
        if (b.extraType === 'WIDE') bw.wides += 1;
        if (b.extraType === 'NO_BALL') bw.noBalls += 1;
        bowlers.set(b.bowlerId, bw);
      }

      const isActiveInnings =
        inn.inningsNumber === snapshot.currentInningsNumber && !inn.isCompleted;

      return {
        inningsNumber: inn.inningsNumber,
        battingTeam: teamMap.get(inn.battingTeamId) ?? snapshot.homeTeam,
        bowlingTeam: teamMap.get(inn.bowlingTeamId) ?? snapshot.awayTeam,
        runs: inn.runs,
        wickets: inn.wickets,
        overs: formatOvers(inn.legalBalls),
        legalBalls: inn.legalBalls,
        extras: inn.extras,
        wides: inn.wides,
        noBalls: inn.noBalls,
        target: inn.target,
        isCompleted: inn.isCompleted,
        currentPartnership:
          isActiveInnings && innBalls.length > 0
            ? { runs: partnershipRuns, balls: partnershipBalls }
            : null,
        batting: [...batters.values()].map((bt) => ({
          ...bt,
          strikeRate: calculateStrikeRate(bt.runs, bt.balls),
          isOnStrike: isActiveInnings && bt.playerId === inn.strikerId,
          isNotOutActive:
            isActiveInnings && (bt.playerId === inn.strikerId || bt.playerId === inn.nonStrikerId),
        })),
        bowling: [...bowlers.values()].map((bw) => ({
          ...bw,
          overs: formatOvers(bw.legalBalls),
          economy: calculateEconomy(bw.runsConceded, bw.legalBalls),
          isCurrentBowler: isActiveInnings && bw.playerId === inn.currentBowlerId,
        })),
      };
    });

    res.status(200).json({
      matchId: snapshot.matchId,
      title: snapshot.title,
      cycle: snapshot.cycleNumber,
      currentInnings: snapshot.currentInningsNumber,
      innings: inningsList,
    });
  } catch (err) {
    next(err);
  }
}
