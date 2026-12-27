-- AlterTable
ALTER TABLE "balls" ADD COLUMN     "delivery_type" TEXT NOT NULL DEFAULT 'DOT',
ADD COLUMN     "is_free_hit" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "legal_balls_after_ball" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "runs_after_ball" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "wickets_after_ball" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "innings" ADD COLUMN     "is_free_hit" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "last_bowler_id" TEXT,
ADD COLUMN     "next_batter_index" INTEGER NOT NULL DEFAULT 2;

-- AlterTable
ALTER TABLE "matches" ALTER COLUMN "format" SET DEFAULT 'T20',
ALTER COLUMN "total_overs" SET DEFAULT 20;
