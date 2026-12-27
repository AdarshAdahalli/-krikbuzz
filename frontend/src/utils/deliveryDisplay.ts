import type { LiveBall } from '../types/match';

export function getDeliveryBadgeClasses(ball: LiveBall): string {
  if (ball.isWicket) {
    return 'border-[#EF4444]/60 bg-[#EF4444]/20 text-[#EF4444]';
  }
  if (ball.isBoundarySix) {
    return 'border-[#A78BFA]/60 bg-[#A78BFA]/20 text-[#A78BFA]';
  }
  if (ball.isBoundaryFour) {
    return 'border-[#22C55E]/60 bg-[#22C55E]/20 text-[#22C55E]';
  }
  if (ball.extraType === 'WIDE' || ball.extraType === 'NO_BALL') {
    return 'border-[#FBBF24]/60 bg-[#FBBF24]/18 text-[#FBBF24]';
  }
  if (ball.totalRuns === 0) {
    return 'border-[#26364D] bg-[#0F192B] text-[#94A3B8]';
  }
  return 'border-[#38BDF8]/40 bg-[#38BDF8]/15 text-[#38BDF8]';
}

export function formatDeliveryChip(ball: LiveBall): string {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'WIDE') return ball.extraRuns > 1 ? `Wd+${ball.extraRuns}` : 'Wd';
  if (ball.extraType === 'NO_BALL') {
    return ball.runsOffBat > 0 ? `Nb+${ball.runsOffBat}` : 'Nb';
  }
  return String(ball.totalRuns);
}

export function getDeliveryAriaLabel(ball: LiveBall): string {
  const prefix = `Over ${ball.over}.${ball.ballInOver}`;
  if (ball.isWicket) return `${prefix}: Wicket`;
  if (ball.extraType === 'WIDE') return `${prefix}: Wide, ${ball.extraRuns} extra run`;
  if (ball.extraType === 'NO_BALL') {
    return `${prefix}: No ball, ${ball.totalRuns} total run${ball.totalRuns === 1 ? '' : 's'}`;
  }
  if (ball.isBoundarySix) return `${prefix}: Six runs`;
  if (ball.isBoundaryFour) return `${prefix}: Four runs`;
  if (ball.totalRuns === 0) return `${prefix}: Dot ball, zero runs`;
  return `${prefix}: ${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'}`;
}
