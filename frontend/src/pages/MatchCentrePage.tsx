import { useState } from 'react';
import {
  ClipboardList,
  MessageSquare,
  MessageSquareText,
  Sparkles,
  Target,
  Trophy,
  WifiOff,
} from 'lucide-react';
import { AskMatchPanel } from '../components/ai/AskMatchPanel';
import { FanChatPanel } from '../components/chat/FanChatPanel';
import { BallByBallFeed } from '../components/commentary/BallByBallFeed';
import { RecentDeliveries } from '../components/commentary/RecentDeliveries';
import { NotificationToggle } from '../components/common/NotificationToggle';
import { LeaderboardTable } from '../components/leaderboard/LeaderboardTable';
import { PredictionPanel } from '../components/predictions/PredictionPanel';
import { InningsSummaryCard } from '../components/scoreboard/InningsSummaryCard';
import { LiveScoreboard } from '../components/scoreboard/LiveScoreboard';
import { ScorecardPanel } from '../components/scoreboard/ScorecardPanel';
import { useMatchWebSocket } from '../hooks/useMatchWebSocket';
import { useMatchStore } from '../store/useMatchStore';

type MobileTab = 'live' | 'scorecard' | 'predict' | 'chat' | 'ask';
type LeftDesktopTab = 'commentary' | 'scorecard';
type RightDesktopTab = 'predict' | 'leaderboard' | 'chat' | 'ask';

const MOBILE_TABS: Array<{ id: MobileTab; label: string; icon: typeof MessageSquareText }> = [
  { id: 'live', label: 'Live', icon: MessageSquareText },
  { id: 'scorecard', label: 'Scorecard', icon: ClipboardList },
  { id: 'predict', label: 'Predict', icon: Target },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'ask', label: 'Ask AI', icon: Sparkles },
];

const RIGHT_TABS: Array<{ id: RightDesktopTab; label: string; icon: typeof Target }> = [
  { id: 'predict', label: 'Predict', icon: Target },
  { id: 'leaderboard', label: 'Standings', icon: Trophy },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'ask', label: 'Ask AI', icon: Sparkles },
];

interface MatchCentrePageProps {
  matchId?: string;
}

export function MatchCentrePage({ matchId = 'demo' }: MatchCentrePageProps) {
  useMatchWebSocket(matchId);

  const connectionStatus = useMatchStore((s) => s.connectionStatus);
  const lastError = useMatchStore((s) => s.lastError);
  const scoreboard = useMatchStore((s) => s.scoreboard);
  const balls = useMatchStore((s) => s.balls);
  const lastSeq = useMatchStore((s) => s.lastSeq);
  const lastLiveBallSeq = useMatchStore((s) => s.lastLiveBallSeq);
  const lastAnnouncement = useMatchStore((s) => s.lastAnnouncement);
  const leaderboard = useMatchStore((s) => s.leaderboard);
  const leaderboardCycle = useMatchStore((s) => s.leaderboardCycle);
  const leaderboardLoading = useMatchStore((s) => s.leaderboardLoading);
  const leaderboardError = useMatchStore((s) => s.leaderboardError);
  const inningsSummaries = useMatchStore((s) => s.inningsSummaries);
  const isShowingCachedScorecard = useMatchStore((s) => s.isShowingCachedScorecard);
  const cachedUpdatedAt = useMatchStore((s) => s.cachedUpdatedAt);

  const [mobileTab, setMobileTab] = useState<MobileTab>('live');
  const [leftTab, setLeftTab] = useState<LeftDesktopTab>('commentary');
  const [rightTab, setRightTab] = useState<RightDesktopTab>('predict');
  const [firstInningsScore, setFirstInningsScore] = useState<string | null>(null);

  const latestLiveBall =
    lastLiveBallSeq > 0 ? (balls.find((b) => b.seq === lastLiveBallSeq) ?? null) : null;

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {lastAnnouncement}
      </div>

      {/* Offline cached scorecard banner (never label cached scores as live) */}
      {(isShowingCachedScorecard || connectionStatus === 'offline') && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#FBBF24]/40 bg-[#FBBF24]/10 px-3.5 py-2.5 text-xs text-[#FBBF24]"
        >
          <span className="inline-flex items-center gap-2 font-semibold">
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            Offline — Showing last updated scorecard.
          </span>
          {cachedUpdatedAt && (
            <span className="tabular-nums text-[11px] text-[#FBBF24]/85">
              Last synced {new Date(cachedUpdatedAt).toLocaleTimeString()}
            </span>
          )}
        </div>
      )}

      {/* Full-width scoreboard (sticky compact on mobile) */}
      <LiveScoreboard
        scoreboard={scoreboard}
        connectionStatus={connectionStatus}
        lastError={lastError}
        latestLiveBall={latestLiveBall}
        firstInningsScore={firstInningsScore}
      />

      {/* Wicket push alert opt-in bar */}
      <div className="flex items-center justify-end">
        <NotificationToggle matchId={matchId} />
      </div>

      {/* Recent deliveries strip */}
      <RecentDeliveries balls={balls} />

      {/* Mobile 5-tab navigation */}
      <div
        role="tablist"
        aria-label="Match centre sections"
        className="grid grid-cols-5 gap-1 rounded-xl border border-[#26364D] bg-[#0F192B] p-1 lg:hidden"
      >
        {MOBILE_TABS.map(({ id, label, icon: Icon }) => {
          const isActive = mobileTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setMobileTab(id)}
              className={`flex flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-2 text-[11px] font-semibold transition ${
                isActive
                  ? 'bg-[#20D995] text-[#080F1E]'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </div>

      {/* Main content area: Desktop 2-col, Mobile active tab (all panels kept mounted to preserve state) */}
      <div className="grid gap-5 lg:grid-cols-12 lg:items-start">
        {/* LEFT COLUMN (Commentary & Scorecard) */}
        <div className="space-y-4 lg:col-span-7">
          {/* Desktop Left Tabs */}
          <div
            role="tablist"
            aria-label="Match feed views"
            className="hidden items-center gap-1 rounded-xl border border-[#26364D] bg-[#0F192B] p-1 lg:inline-flex"
          >
            <button
              type="button"
              role="tab"
              aria-selected={leftTab === 'commentary'}
              onClick={() => setLeftTab('commentary')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                leftTab === 'commentary'
                  ? 'bg-[#20D995] text-[#080F1E]'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
              Commentary
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={leftTab === 'scorecard'}
              onClick={() => setLeftTab('scorecard')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                leftTab === 'scorecard'
                  ? 'bg-[#20D995] text-[#080F1E]'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
              Scorecard
            </button>
          </div>

          <div
            className={`${mobileTab === 'live' ? 'block' : 'hidden'} ${
              leftTab === 'commentary' ? 'lg:block' : 'lg:hidden'
            }`}
          >
            <BallByBallFeed balls={balls} />
          </div>

          <div
            className={`space-y-4 ${mobileTab === 'scorecard' ? 'block' : 'hidden'} ${
              leftTab === 'scorecard' ? 'lg:block' : 'lg:hidden'
            }`}
          >
            <InningsSummaryCard summaries={inningsSummaries} />
            <ScorecardPanel
              matchId={matchId}
              lastSeq={lastSeq}
              onFirstInningsSummary={setFirstInningsScore}
            />
          </div>
        </div>

        {/* RIGHT COLUMN (Predict, Standings, Chat, Ask AI) */}
        <div className="space-y-4 lg:sticky lg:top-20 lg:col-span-5">
          {/* Desktop Right Tabs */}
          <div
            role="tablist"
            aria-label="Interactive match tools"
            className="hidden grid-cols-4 gap-1 rounded-xl border border-[#26364D] bg-[#0F192B] p-1 lg:grid"
          >
            {RIGHT_TABS.map(({ id, label, icon: Icon }) => {
              const isActive = rightTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setRightTab(id)}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition ${
                    isActive
                      ? 'bg-[#20D995] text-[#080F1E]'
                      : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>

          <div
            className={`space-y-4 ${mobileTab === 'predict' ? 'block' : 'hidden'} ${
              rightTab === 'predict' ? 'lg:block' : 'lg:hidden'
            }`}
          >
            <PredictionPanel matchId={matchId} />
            {/* On mobile Predict tab also show live standings right underneath */}
            <div className="lg:hidden">
              <LeaderboardTable
                matchId={matchId}
                entries={leaderboard}
                cycle={leaderboardCycle}
                loading={leaderboardLoading}
                error={leaderboardError}
              />
            </div>
          </div>

          <div
            className={`hidden ${rightTab === 'leaderboard' ? 'lg:block' : 'lg:hidden'}`}
          >
            <LeaderboardTable
              matchId={matchId}
              entries={leaderboard}
              cycle={leaderboardCycle}
              loading={leaderboardLoading}
              error={leaderboardError}
            />
          </div>

          <div
            className={`${mobileTab === 'chat' ? 'block' : 'hidden'} ${
              rightTab === 'chat' ? 'lg:block' : 'lg:hidden'
            }`}
          >
            <FanChatPanel matchId={matchId} />
          </div>

          <div
            className={`${mobileTab === 'ask' ? 'block' : 'hidden'} ${
              rightTab === 'ask' ? 'lg:block' : 'lg:hidden'
            }`}
          >
            <AskMatchPanel matchId={matchId} />
          </div>
        </div>
      </div>
    </div>
  );
}
