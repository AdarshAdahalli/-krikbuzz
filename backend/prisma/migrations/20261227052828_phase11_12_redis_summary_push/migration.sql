-- CreateTable
CREATE TABLE "innings_summaries" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "cycle_id" TEXT NOT NULL,
    "cycle_number" INTEGER NOT NULL,
    "innings_number" INTEGER NOT NULL,
    "batting_team" TEXT NOT NULL,
    "bowling_team" TEXT NOT NULL,
    "final_score" TEXT NOT NULL,
    "overs" TEXT NOT NULL,
    "run_rate" DOUBLE PRECISION NOT NULL,
    "summary" TEXT NOT NULL,
    "highlights" TEXT[],
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "is_fallback" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "innings_summaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simulator_leases" (
    "match_id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "fencing_token" INTEGER NOT NULL DEFAULT 1,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "simulator_leases_pkey" PRIMARY KEY ("match_id")
);

-- CreateTable
CREATE TABLE "push_subscriptions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT,
    "match_id" TEXT NOT NULL DEFAULT 'demo',
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_delivery_logs" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "ball_seq" INTEGER NOT NULL,
    "sent_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "push_delivery_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "innings_summaries_match_id_cycle_number_idx" ON "innings_summaries"("match_id", "cycle_number");

-- CreateIndex
CREATE UNIQUE INDEX "innings_summaries_cycle_id_innings_number_key" ON "innings_summaries"("cycle_id", "innings_number");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscriptions_endpoint_key" ON "push_subscriptions"("endpoint");

-- CreateIndex
CREATE INDEX "push_subscriptions_match_id_enabled_idx" ON "push_subscriptions"("match_id", "enabled");

-- CreateIndex
CREATE INDEX "push_subscriptions_user_id_idx" ON "push_subscriptions"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "push_delivery_logs_match_id_ball_seq_key" ON "push_delivery_logs"("match_id", "ball_seq");

-- AddForeignKey
ALTER TABLE "innings_summaries" ADD CONSTRAINT "innings_summaries_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "innings_summaries" ADD CONSTRAINT "innings_summaries_cycle_id_fkey" FOREIGN KEY ("cycle_id") REFERENCES "match_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "simulator_leases" ADD CONSTRAINT "simulator_leases_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_delivery_logs" ADD CONSTRAINT "push_delivery_logs_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
