import 'dotenv/config';
import { MatchStatus, PrismaClient } from '@prisma/client';
import { SEED_DEMO_MATCH, SEED_TEAMS } from './seed-data.js';

export async function runSeed(client: PrismaClient): Promise<void> {
  const homeTeam = SEED_TEAMS[0]!;
  const awayTeam = SEED_TEAMS[1]!;

  // 1. Upsert teams without overwriting existing records.
  for (const team of SEED_TEAMS) {
    await client.team.upsert({
      where: { id: team.id },
      update: {},
      create: {
        id: team.id,
        name: team.name,
        shortName: team.shortName,
        primaryColor: team.primaryColor,
      },
    });

    // 2. Upsert 11 players per team (22 total).
    for (const player of team.players) {
      await client.player.upsert({
        where: { id: player.id },
        update: {},
        create: {
          id: player.id,
          teamId: team.id,
          name: player.name,
          role: player.role,
          battingOrder: player.battingOrder,
          jerseyNumber: player.jerseyNumber,
        },
      });
    }
  }

  // 3. Ensure permanent demo match exists; never reset progress on re-seed.
  await client.match.upsert({
    where: { id: SEED_DEMO_MATCH.id },
    update: {},
    create: {
      id: SEED_DEMO_MATCH.id,
      title: SEED_DEMO_MATCH.title,
      format: SEED_DEMO_MATCH.format,
      totalOvers: SEED_DEMO_MATCH.totalOvers,
      venue: SEED_DEMO_MATCH.venue,
      status: MatchStatus.UPCOMING,
      homeTeamId: SEED_DEMO_MATCH.homeTeamId,
      awayTeamId: SEED_DEMO_MATCH.awayTeamId,
      currentCycleNumber: SEED_DEMO_MATCH.initialCycleNumber,
      currentInningsNumber: 1,
      nextSeq: 1,
      lastSeq: 0,
      isAlwaysLive: true,
    },
  });

  // 4. Ensure initial match cycle (#1) exists without altering existing cycles.
  const cycle = await client.matchCycle.upsert({
    where: {
      matchId_cycleNumber: {
        matchId: SEED_DEMO_MATCH.id,
        cycleNumber: SEED_DEMO_MATCH.initialCycleNumber,
      },
    },
    update: {},
    create: {
      matchId: SEED_DEMO_MATCH.id,
      cycleNumber: SEED_DEMO_MATCH.initialCycleNumber,
      status: MatchStatus.UPCOMING,
    },
  });

  // 5. Ensure two innings exist at initial 0/0 scoreboard state.
  // Never insert fake deliveries, predictions, chat messages, or AI responses.
  await client.innings.upsert({
    where: {
      cycleId_inningsNumber: {
        cycleId: cycle.id,
        inningsNumber: 1,
      },
    },
    update: {},
    create: {
      matchId: SEED_DEMO_MATCH.id,
      cycleId: cycle.id,
      inningsNumber: 1,
      battingTeamId: homeTeam.id,
      bowlingTeamId: awayTeam.id,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      extras: 0,
      wides: 0,
      noBalls: 0,
      byes: 0,
      legByes: 0,
      fours: 0,
      sixes: 0,
      status: MatchStatus.UPCOMING,
      isCompleted: false,
      strikerId: homeTeam.players[0]!.id,
      nonStrikerId: homeTeam.players[1]!.id,
      currentBowlerId: awayTeam.players[10]!.id,
    },
  });

  await client.innings.upsert({
    where: {
      cycleId_inningsNumber: {
        cycleId: cycle.id,
        inningsNumber: 2,
      },
    },
    update: {},
    create: {
      matchId: SEED_DEMO_MATCH.id,
      cycleId: cycle.id,
      inningsNumber: 2,
      battingTeamId: awayTeam.id,
      bowlingTeamId: homeTeam.id,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      extras: 0,
      wides: 0,
      noBalls: 0,
      byes: 0,
      legByes: 0,
      fours: 0,
      sixes: 0,
      status: MatchStatus.UPCOMING,
      isCompleted: false,
      strikerId: awayTeam.players[0]!.id,
      nonStrikerId: awayTeam.players[1]!.id,
      currentBowlerId: homeTeam.players[10]!.id,
    },
  });
}

async function main(): Promise<void> {
  const client = new PrismaClient();
  try {
    await runSeed(client);
    const [teamCount, playerCount, demoMatch] = await Promise.all([
      client.team.count(),
      client.player.count(),
      client.match.findUnique({
        where: { id: SEED_DEMO_MATCH.id },
        include: {
          cycles: { include: { innings: true } },
        },
      }),
    ]);

    console.log(
      `Seed complete: ${teamCount} teams, ${playerCount} players, demo match=${demoMatch?.id ?? 'missing'}, cycles=${demoMatch?.cycles.length ?? 0}, cycle1 innings=${demoMatch?.cycles[0]?.innings.length ?? 0}`,
    );
  } finally {
    await client.$disconnect();
  }
}

const isDirectExecution =
  process.argv[1] !== undefined && process.argv[1].endsWith('seed.ts');

if (isDirectExecution) {
  main().catch((err: unknown) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
}
