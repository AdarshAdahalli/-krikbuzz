import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { getActiveCycleAskSnapshot } from '../repositories/matchStatsRepository.js';
import { formatOvers, calculateRunRate } from '../simulator/cricketEngine.js';
import { matchEventBus, type InningsCompletedEvent } from '../simulator/matchEvents.js';
import { logger } from '../utils/logger.js';
import { matchWsHub } from '../websocket/wsHub.js';
import { getAIProvider, type AIProvider } from './aiProvider.js';
import { aiScheduler } from './aiScheduler.js';

export const inningsSummaryOutputSchema = z.object({
  summary: z.string().trim().min(12).max(260),
});

export interface SerializedInningsSummary {
  id: string;
  matchId: string;
  cycle: number;
  inningsNumber: number;
  battingTeamName: string;
  bowlingTeamName: string;
  finalScore: string;
  overs: string;
  summary: string;
  highlights: string[];
  provider: string;
  model: string;
  isFallback: boolean;
  createdAt: string;
}

export interface InningsFacts {
  matchId: string;
  cycleId: string;
  cycleNumber: number;
  inningsNumber: number;
  battingTeamName: string;
  bowlingTeamName: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: string;
  extras: number;
  fours: number;
  sixes: number;
  target: number | null;
  finalScore: string;
  deterministicHighlights: [string, string, string];
  allowedPlayerNames: string[];
  allowedNumbers: Set<string>;
}

let summaryProviderOverride: AIProvider | null = null;

export function setInningsSummaryProviderOverride(provider: AIProvider | null): void {
  summaryProviderOverride = provider;
}

export function buildDeterministicHighlights(params: {
  runs: number;
  wickets: number;
  overs: string;
  extras: number;
  fours: number;
  sixes: number;
  topBatter: { name: string; runs: number; balls: number } | null;
  bestBowler: { name: string; wickets: number; runs: number; overs: string } | null;
  bestOver: { overNumber: number; runs: number } | null;
}): [string, string, string] {
  const h1 = params.topBatter
    ? `Top scorer: ${params.topBatter.name} scored ${params.topBatter.runs} off ${params.topBatter.balls} balls.`
    : `Final score reached ${params.runs}/${params.wickets} in ${params.overs} overs.`;

  const h2 = params.bestBowler
    ? `Best bowler: ${params.bestBowler.name} took ${params.bestBowler.wickets} wicket${params.bestBowler.wickets === 1 ? '' : 's'} for ${params.bestBowler.runs} runs (${params.bestBowler.overs} ov).`
    : `Bowling unit conceded ${params.extras} extras across ${params.overs} overs.`;

  const h3 = params.bestOver
    ? `Highest over: Over ${params.bestOver.overNumber} yielded ${params.bestOver.runs} runs (${params.fours} fours, ${params.sixes} sixes overall).`
    : `Boundary count: ${params.fours} fours and ${params.sixes} sixes, with ${params.extras} extras.`;

  return [h1, h2, h3];
}

export function buildFallbackSummary(facts: InningsFacts): string {
  const rateText = facts.legalBalls > 0 ? ` at ${facts.runRate} RPO` : '';
  const targetText =
    facts.inningsNumber === 1
      ? ` Target set: ${facts.runs + 1}.`
      : facts.target !== null
        ? facts.runs >= facts.target
          ? ` Successfully chased target ${facts.target}.`
          : ` Finished ${Math.max(0, facts.target - 1 - facts.runs)} run(s) short of target ${facts.target}.`
        : '';
  return `${facts.battingTeamName} posted ${facts.finalScore} in ${facts.overs} overs${rateText}.${targetText}`;
}

export function validateInningsSummaryText(text: string, facts: InningsFacts): boolean {
  const normalized = text.trim();
  if (normalized.length < 12 || normalized.length > 260) {
    return false;
  }
  const lower = normalized.toLowerCase();
  if (!lower.includes(facts.battingTeamName.toLowerCase()) && !normalized.includes(facts.finalScore)) {
    return false;
  }
  if (!normalized.includes(facts.finalScore)) {
    return false;
  }
  // Reject any multi-digit number not present in the verified innings facts to prevent hallucinations.
  const numbersInText = normalized.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
  for (const num of numbersInText) {
    if (!facts.allowedNumbers.has(num)) {
      return false;
    }
  }
  // Reject hallucinated match victories in an innings recap when not verified.
  if (facts.inningsNumber === 1 && /\b(?:defeated|won\s+by|victory|beat)\b/i.test(lower)) {
    return false;
  }
  // Reject invented player/team references (basic banned speculation terms).
  if (/\b(?:crowd|stadium|rain|weather|umpire|drs|review|pitch report|ipl|world cup|speed|km\/h|mph)\b/i.test(lower)) {
    return false;
  }
  return true;
}

export async function gatherInningsFacts(
  matchId: string,
  cycleNumber: number,
  inningsNumber: number,
): Promise<InningsFacts | null> {
  const snapshot = await getActiveCycleAskSnapshot(prisma, matchId, cycleNumber);
  if (!snapshot) {
    return null;
  }
  const cycleRow = await prisma.matchCycle.findUnique({
    where: { matchId_cycleNumber: { matchId, cycleNumber } },
    select: { id: true },
  });
  if (!cycleRow) {
    return null;
  }
  const inn = snapshot.innings.find((i) => i.inningsNumber === inningsNumber);
  if (!inn) {
    return null;
  }

  const battingTeamName =
    inn.battingTeamId === snapshot.homeTeam.id ? snapshot.homeTeam.name : snapshot.awayTeam.name;
  const bowlingTeamName =
    inn.bowlingTeamId === snapshot.homeTeam.id ? snapshot.homeTeam.name : snapshot.awayTeam.name;

  const innBalls = snapshot.balls.filter((b) => b.inningsNumber === inningsNumber);
  const battingMap = new Map<string, { name: string; runs: number; balls: number }>();
  const bowlingMap = new Map<string, { name: string; wickets: number; runs: number; legalBalls: number }>();
  const overMap = new Map<number, number>();

  for (const b of innBalls) {
    const bat = battingMap.get(b.strikerId) ?? { name: b.strikerName, runs: 0, balls: 0 };
    bat.runs += b.runsOffBat;
    if (b.extraType !== 'WIDE') bat.balls += 1;
    battingMap.set(b.strikerId, bat);

    const bowl = bowlingMap.get(b.bowlerId) ?? {
      name: b.bowlerName,
      wickets: 0,
      runs: 0,
      legalBalls: 0,
    };
    if (b.isLegalDelivery) bowl.legalBalls += 1;
    if (b.extraType !== 'BYE' && b.extraType !== 'LEG_BYE') bowl.runs += b.totalRuns;
    if (b.isWicket && b.dismissalType !== 'RUN_OUT') bowl.wickets += 1;
    bowlingMap.set(b.bowlerId, bowl);

    overMap.set(b.overNumber, (overMap.get(b.overNumber) ?? 0) + b.totalRuns);
  }

  const topBatter = [...battingMap.values()].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] ?? null;
  const bestBowlerRaw =
    [...bowlingMap.values()].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] ?? null;
  const bestBowler = bestBowlerRaw
    ? {
        name: bestBowlerRaw.name,
        wickets: bestBowlerRaw.wickets,
        runs: bestBowlerRaw.runs,
        overs: formatOvers(bestBowlerRaw.legalBalls),
      }
    : null;
  const bestOverEntry = [...overMap.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] ?? null;
  const bestOver = bestOverEntry
    ? { overNumber: bestOverEntry[0], runs: bestOverEntry[1] }
    : null;

  const overs = formatOvers(inn.legalBalls);
  const runRate = calculateRunRate(inn.runs, inn.legalBalls).toFixed(2);
  const finalScore = `${inn.runs}/${inn.wickets}`;
  const deterministicHighlights = buildDeterministicHighlights({
    runs: inn.runs,
    wickets: inn.wickets,
    overs,
    extras: inn.extras,
    fours: inn.fours,
    sixes: inn.sixes,
    topBatter,
    bestBowler,
    bestOver,
  });

  const allowedNumbers = new Set<string>([
    String(inn.runs),
    String(inn.wickets),
    String(inn.runs + 1),
    String(inn.extras),
    String(inn.fours),
    String(inn.sixes),
    String(inn.inningsNumber),
    String(inn.legalBalls),
    overs,
    runRate,
    String(Math.floor(inn.legalBalls / 6)),
    '1',
    '2',
    '3',
    '4',
    '6',
    '10',
    '20',
  ]);
  if (inn.target !== null) {
    allowedNumbers.add(String(inn.target));
    allowedNumbers.add(String(Math.max(0, inn.target - 1 - inn.runs)));
    allowedNumbers.add(String(Math.max(0, inn.target - inn.runs)));
  }
  if (topBatter) {
    allowedNumbers.add(String(topBatter.runs));
    allowedNumbers.add(String(topBatter.balls));
  }
  if (bestBowler) {
    allowedNumbers.add(String(bestBowler.wickets));
    allowedNumbers.add(String(bestBowler.runs));
    allowedNumbers.add(bestBowler.overs);
  }
  if (bestOver) {
    allowedNumbers.add(String(bestOver.overNumber));
    allowedNumbers.add(String(bestOver.runs));
  }

  return {
    matchId,
    cycleId: cycleRow.id,
    cycleNumber,
    inningsNumber,
    battingTeamName,
    bowlingTeamName,
    runs: inn.runs,
    wickets: inn.wickets,
    legalBalls: inn.legalBalls,
    overs,
    runRate,
    extras: inn.extras,
    fours: inn.fours,
    sixes: inn.sixes,
    target: inn.target,
    finalScore,
    deterministicHighlights,
    allowedPlayerNames: snapshot.players.map((p) => p.name),
    allowedNumbers,
  };
}

function serializeSummaryRow(row: {
  id: string;
  matchId: string;
  cycleNumber: number;
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  finalScore: string;
  overs: string;
  summary: string;
  highlights: string[];
  provider: string;
  model: string;
  isFallback: boolean;
  createdAt: Date;
}): SerializedInningsSummary {
  return {
    id: row.id,
    matchId: row.matchId,
    cycle: row.cycleNumber,
    inningsNumber: row.inningsNumber,
    battingTeamName: row.battingTeam,
    bowlingTeamName: row.bowlingTeam,
    finalScore: row.finalScore,
    overs: row.overs,
    summary: row.summary,
    highlights: row.highlights.slice(0, 3),
    provider: row.provider,
    model: row.model,
    isFallback: row.isFallback,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function generateAndPersistInningsSummary(
  matchId: string,
  cycleNumber: number,
  inningsNumber: number,
): Promise<SerializedInningsSummary | null> {
  const facts = await gatherInningsFacts(matchId, cycleNumber, inningsNumber);
  if (!facts) {
    return null;
  }

  // Idempotency guard: if an AI summary already exists for this cycle+innings, return it directly.
  const existing = await prisma.inningsSummary.findUnique({
    where: {
      cycleId_inningsNumber: {
        cycleId: facts.cycleId,
        inningsNumber: facts.inningsNumber,
      },
    },
  });
  if (existing && !existing.isFallback) {
    return serializeSummaryRow(existing);
  }

  const provider = summaryProviderOverride ?? getAIProvider();
  let summaryText = buildFallbackSummary(facts);
  let highlights: [string, string, string] = facts.deterministicHighlights;
  let usedProvider = 'fallback';
  let usedModel = 'deterministic-v1';
  let isFallback = true;

  try {
    const promptFacts = [
      `Batting team: ${facts.battingTeamName}`,
      `Bowling team: ${facts.bowlingTeamName}`,
      `Innings: ${facts.inningsNumber}`,
      `Final score: ${facts.finalScore} in ${facts.overs} overs (RR ${facts.runRate})`,
      `Fours: ${facts.fours}, Sixes: ${facts.sixes}, Extras: ${facts.extras}`,
      facts.inningsNumber === 1
        ? `Target set: ${facts.runs + 1}`
        : facts.target !== null
          ? `Chase target: ${facts.target}`
          : '',
      `Verified highlight 1: ${facts.deterministicHighlights[0]}`,
      `Verified highlight 2: ${facts.deterministicHighlights[1]}`,
      `Verified highlight 3: ${facts.deterministicHighlights[2]}`,
    ]
      .filter(Boolean)
      .join('\n');

    const verifiedBase = buildFallbackSummary(facts);
    const runCall = () =>
      provider.generateStructuredJson({
        systemPrompt:
          'Paraphrase the given cricket innings recap into 1 natural factual sentence. Return ONLY JSON {"summary": "..."}. Keep the EXACT batting team name and EXACT final score (e.g. 206/3) and EVERY number unchanged. NEVER say defeated, won, or add new facts.',
        userPrompt: `${verifiedBase}\nKey facts:\n${promptFacts}`,
        schema: inningsSummaryOutputSchema,
        timeoutMs: 25_000,
        temperature: 0.1,
        numPredict: 65,
      });
    const result = await (summaryProviderOverride
      ? runCall()
      : aiScheduler.schedule('normal', `innings_summary:${cycleNumber}.${inningsNumber}`, runCall));

    if (validateInningsSummaryText(result.summary, facts)) {
      summaryText = result.summary.trim();
      // Keep the 3 deterministic factual highlights verbatim to guarantee 0% stat hallucination.
      highlights = facts.deterministicHighlights;
      usedProvider = provider.name;
      usedModel = provider.model;
      isFallback = false;
    } else {
      logger.warn(
        { matchId, cycleNumber, inningsNumber, candidate: result.summary },
        'AI innings summary failed factual validation; using honest deterministic fallback',
      );
    }
  } catch (err) {
    logger.warn(
      { matchId, cycleNumber, inningsNumber, err: String(err) },
      'AI innings summary generation failed; using honest deterministic fallback',
    );
  }

  const saved = await prisma.inningsSummary.upsert({
    where: {
      cycleId_inningsNumber: {
        cycleId: facts.cycleId,
        inningsNumber: facts.inningsNumber,
      },
    },
    create: {
      matchId,
      cycleId: facts.cycleId,
      cycleNumber: facts.cycleNumber,
      inningsNumber: facts.inningsNumber,
      battingTeam: facts.battingTeamName,
      bowlingTeam: facts.bowlingTeamName,
      finalScore: facts.finalScore,
      overs: facts.overs,
      runRate: Number.parseFloat(facts.runRate) || 0,
      summary: summaryText,
      highlights: [...highlights],
      provider: usedProvider,
      model: usedModel,
      isFallback,
    },
    update: {
      battingTeam: facts.battingTeamName,
      bowlingTeam: facts.bowlingTeamName,
      finalScore: facts.finalScore,
      overs: facts.overs,
      runRate: Number.parseFloat(facts.runRate) || 0,
      summary: summaryText,
      highlights: [...highlights],
      provider: usedProvider,
      model: usedModel,
      isFallback,
    },
  });

  const serialized = serializeSummaryRow(saved);

  matchWsHub.broadcastMatchEvent(matchId, {
    type: 'innings_summary',
    matchId,
    cycle: serialized.cycle,
    inningsNumber: serialized.inningsNumber,
    summary: serialized,
  });

  return serialized;
}

export async function getMatchInningsSummaries(
  matchId: string,
  cycleNumber?: number,
): Promise<SerializedInningsSummary[]> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, currentCycleNumber: true },
  });
  if (!match) {
    return [];
  }
  const targetCycle = cycleNumber ?? match.currentCycleNumber;
  const rows = await prisma.inningsSummary.findMany({
    where: {
      matchId,
      cycleNumber: targetCycle,
    },
    orderBy: [{ inningsNumber: 'asc' }],
  });

  // Fallback to latest available summaries across cycles if current cycle has not completed an innings yet.
  const effectiveRows =
    rows.length > 0
      ? rows
      : await prisma.inningsSummary.findMany({
          where: { matchId },
          orderBy: [{ createdAt: 'desc' }],
          take: 4,
        });

  return effectiveRows.map(serializeSummaryRow);
}

export class InningsSummaryService {
  private isStarted = false;
  private readonly inFlight = new Set<string>();

  private readonly handleInningsCompletedBound = (event: InningsCompletedEvent) => {
    const key = `${event.matchId}:${event.cycleNumber}:${event.inningsNumber}`;
    if (this.inFlight.has(key)) {
      return;
    }
    this.inFlight.add(key);
    void generateAndPersistInningsSummary(
      event.matchId,
      event.cycleNumber,
      event.inningsNumber,
    )
      .catch((err: unknown) => {
        logger.error({ err, event }, 'Innings summary job failed');
      })
      .finally(() => {
        this.inFlight.delete(key);
      });
  };

  public start(): void {
    if (this.isStarted) {
      return;
    }
    this.isStarted = true;
    matchEventBus.onEvent('innings_completed', this.handleInningsCompletedBound);
    logger.info('AI innings summary listener started');
  }

  public stop(): void {
    if (!this.isStarted) {
      return;
    }
    this.isStarted = false;
    matchEventBus.offEvent('innings_completed', this.handleInningsCompletedBound);
    logger.info('AI innings summary listener stopped');
  }

  public async recoverLatestCompletedInnings(matchId: string = 'demo'): Promise<void> {
    try {
      const completed = await prisma.innings.findMany({
        where: { matchId, isCompleted: true },
        orderBy: { updatedAt: 'desc' },
        take: 2,
        include: { cycle: { select: { cycleNumber: true } } },
      });
      for (const inn of completed) {
        const existing = await prisma.inningsSummary.findUnique({
          where: {
            cycleId_inningsNumber: {
              cycleId: inn.cycleId,
              inningsNumber: inn.inningsNumber,
            },
          },
          select: { id: true, isFallback: true },
        });
        if (!existing || existing.isFallback) {
          await generateAndPersistInningsSummary(matchId, inn.cycle.cycleNumber, inn.inningsNumber);
        }
      }
    } catch (err) {
      logger.warn({ err: String(err), matchId }, 'Startup innings summary recovery failed');
    }
  }
}

export const inningsSummaryService = new InningsSummaryService();
