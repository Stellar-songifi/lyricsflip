import { MigrationInterface, QueryRunner } from "typeorm";

export class SyncSchema1796029618561 implements MigrationInterface {
    name = 'SyncSchema1796029618561'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE IF NOT EXISTS "round_players" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "roundId" character varying NOT NULL, "playerId" character varying NOT NULL, "score" integer, "rank" integer, "isActive" boolean NOT NULL DEFAULT false, "joinedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_8f88b2148711d16cf89ac9499da" PRIMARY KEY ("id"))`);
        await queryRunner.query(`DO $$ BEGIN CREATE TYPE "public"."challenges_type_enum" AS ENUM('daily', 'weekly'); EXCEPTION WHEN duplicate_object THEN null; END $$;`);
        await queryRunner.query(`CREATE TABLE IF NOT EXISTS "challenges" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "creatorId" character varying NOT NULL, "type" "public"."challenges_type_enum" NOT NULL DEFAULT 'daily', "status" character varying NOT NULL DEFAULT 'active', "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_1e664e93171e20fe4d6125466af" PRIMARY KEY ("id"))`);
        await queryRunner.query(`ALTER TABLE "player_stats" DROP COLUMN IF EXISTS "totalPoints"`);
        await queryRunner.query(`ALTER TABLE "player_stats" DROP COLUMN IF EXISTS "correctAnswers"`);
        await queryRunner.query(`ALTER TABLE "player_stats" DROP COLUMN IF EXISTS "totalAnswers"`);
        await queryRunner.query(`ALTER TABLE "player_stats" DROP COLUMN IF EXISTS "bestRoundScore"`);
        await queryRunner.query(`ALTER TABLE "game_results" ADD COLUMN IF NOT EXISTS "totalPoints" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "game_results" ADD COLUMN IF NOT EXISTS "correctAnswers" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "game_results" ADD COLUMN IF NOT EXISTS "totalAnswers" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "game_results" ADD COLUMN IF NOT EXISTS "bestRoundScore" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "songs" ALTER COLUMN "status" SET DEFAULT 'submitted'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "songs" ALTER COLUMN "status" SET DEFAULT 'draft'`);
        await queryRunner.query(`ALTER TABLE "game_results" DROP COLUMN IF EXISTS "bestRoundScore"`);
        await queryRunner.query(`ALTER TABLE "game_results" DROP COLUMN IF EXISTS "totalAnswers"`);
        await queryRunner.query(`ALTER TABLE "game_results" DROP COLUMN IF EXISTS "correctAnswers"`);
        await queryRunner.query(`ALTER TABLE "game_results" DROP COLUMN IF EXISTS "totalPoints"`);
        await queryRunner.query(`ALTER TABLE "player_stats" ADD COLUMN IF NOT EXISTS "bestRoundScore" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "player_stats" ADD COLUMN IF NOT EXISTS "totalAnswers" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "player_stats" ADD COLUMN IF NOT EXISTS "correctAnswers" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "player_stats" ADD COLUMN IF NOT EXISTS "totalPoints" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`DROP TABLE IF EXISTS "challenges"`);
        await queryRunner.query(`DROP TYPE IF EXISTS "public"."challenges_type_enum"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "round_players"`);
    }
}
