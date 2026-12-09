-- Tabla de asientos predefinidos por persona (compras contado/crédito).
-- Ejecutar si `prisma db push` no aplica enums nuevos en local.

DO $$ BEGIN
  CREATE TYPE "PartyPresetMode" AS ENUM ('PURCHASE_CASH', 'PURCHASE_CREDIT');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "PartyPresetRole" AS ENUM (
    'IVA_10', 'IVA_5', 'GRAVADAS_10', 'GRAVADAS_5', 'EXENTAS', 'CONTRAPARTIDA'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "PartyPresetLine" (
  "id" TEXT PRIMARY KEY,
  "partyId" TEXT NOT NULL REFERENCES "Party"("id") ON DELETE CASCADE,
  "mode" "PartyPresetMode" NOT NULL,
  "role" "PartyPresetRole" NOT NULL,
  "accountId" TEXT NOT NULL REFERENCES "Account"("id"),
  "locked" BOOLEAN NOT NULL DEFAULT false,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "sampleDebit" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "sampleCredit" DECIMAL(18,2) NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX IF NOT EXISTS "PartyPresetLine_partyId_mode_role_key"
  ON "PartyPresetLine"("partyId", "mode", "role");

CREATE INDEX IF NOT EXISTS "PartyPresetLine_partyId_mode_idx"
  ON "PartyPresetLine"("partyId", "mode");
