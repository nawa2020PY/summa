-- Ejecutar en la DB local ANTES o junto a `npx prisma db push`
-- si ya existía JournalKind con MANUAL / REAPERTURA / VALUACION_ME.

-- 1) Mapear valores viejos de kind
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'JournalEntry' AND column_name = 'kind'
  ) THEN
    UPDATE "JournalEntry" SET kind = 'NORMAL' WHERE kind IN ('MANUAL', 'REAPERTURA', 'VALUACION_ME');
  END IF;
END $$;
