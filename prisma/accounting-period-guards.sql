BEGIN;

CREATE OR REPLACE FUNCTION summa_assert_period_open(company_id text, entry_date date)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  period_closed boolean;
BEGIN
  -- Company deletion cascades through both journals and periods.
  IF NOT EXISTS (SELECT 1 FROM "Company" WHERE id = company_id) THEN
    RETURN;
  END IF;

  -- Serialize journal writes with closing even on the first use of a month.
  INSERT INTO "AccountingPeriod" AS period ("companyId", year, month, closed, "updatedAt")
  VALUES (company_id, extract(year FROM entry_date), extract(month FROM entry_date), false, now())
  ON CONFLICT ("companyId", year, month) DO UPDATE
  SET closed = period.closed
  RETURNING closed INTO period_closed;

  IF period_closed THEN
    RAISE EXCEPTION 'SUMMA_PERIOD_CLOSED:%', to_char(entry_date, 'MM/YYYY');
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION summa_guard_journal_period()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND OLD."fiscalYearClosingId" IS NOT NULL
     AND EXISTS (SELECT 1 FROM "Company" WHERE id = OLD."companyId") THEN
    RAISE EXCEPTION 'SUMMA_FISCAL_JOURNAL_LOCKED';
  END IF;
  IF TG_OP <> 'DELETE' AND NEW."fiscalYearClosingId" IS NOT NULL THEN
    IF TG_OP <> 'INSERT' OR NEW.origin <> 'CIERRE_EJERCICIO' OR NEW.status <> 'POSTED'
       OR NOT EXISTS (
         SELECT 1 FROM "FiscalYearClosing" close
         WHERE close.id = NEW."fiscalYearClosingId" AND close."companyId" = NEW."companyId"
           AND close."postedAt" IS NULL
           AND (
             (NEW."fiscalClosingStep" IN ('RESULTADO', 'PATRIMONIO') AND NEW.kind = 'CIERRE'
               AND NEW.date = make_date(close.year, 12, 31))
             OR (NEW."fiscalClosingStep" = 'APERTURA' AND NEW.kind = 'APERTURA'
               AND NEW.date = make_date(close.year + 1, 1, 1))
           )
       ) THEN
      RAISE EXCEPTION 'SUMMA_FISCAL_JOURNAL_LOCKED';
    END IF;
    IF NEW.kind = 'CIERRE' THEN
      RETURN NEW;
    END IF;
  END IF;

  IF TG_OP <> 'INSERT' THEN
    PERFORM summa_assert_period_open(OLD."companyId", OLD.date);
  END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND (
    NEW."companyId" <> OLD."companyId" OR
    date_trunc('month', NEW.date::timestamp) <> date_trunc('month', OLD.date::timestamp)
  )) THEN
    PERFORM summa_assert_period_open(NEW."companyId", NEW.date);
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION summa_guard_journal_line_period()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  entry record;
BEGIN
  FOR entry IN
    SELECT "companyId", date, kind, "fiscalYearClosingId" FROM "JournalEntry"
    WHERE id IN (
      CASE WHEN TG_OP <> 'INSERT' THEN OLD."journalId" END,
      CASE WHEN TG_OP <> 'DELETE' THEN NEW."journalId" END
    )
    ORDER BY "companyId", date, id
    FOR SHARE
  LOOP
    IF entry."fiscalYearClosingId" IS NOT NULL THEN
      IF TG_OP <> 'INSERT' OR NOT EXISTS (
        SELECT 1 FROM "FiscalYearClosing" close
        WHERE close.id = entry."fiscalYearClosingId" AND close."postedAt" IS NULL
      ) THEN
        RAISE EXCEPTION 'SUMMA_FISCAL_JOURNAL_LOCKED';
      END IF;
      IF entry.kind = 'CIERRE' THEN
        CONTINUE;
      END IF;
    END IF;
    PERFORM summa_assert_period_open(entry."companyId", entry.date);
  END LOOP;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS summa_journal_period ON "JournalEntry";
CREATE TRIGGER summa_journal_period
BEFORE INSERT OR UPDATE OR DELETE ON "JournalEntry"
FOR EACH ROW EXECUTE FUNCTION summa_guard_journal_period();

DROP TRIGGER IF EXISTS summa_journal_line_period ON "JournalLine";
CREATE TRIGGER summa_journal_line_period
BEFORE INSERT OR UPDATE OR DELETE ON "JournalLine"
FOR EACH ROW EXECUTE FUNCTION summa_guard_journal_line_period();

CREATE OR REPLACE FUNCTION summa_guard_fiscal_period_reopen()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.closed AND NOT NEW.closed AND EXISTS (
    SELECT 1 FROM "FiscalYearClosing"
    WHERE "companyId" = OLD."companyId" AND year = OLD.year AND "postedAt" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'SUMMA_FISCAL_PERIOD_LOCKED';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS summa_fiscal_period_reopen ON "AccountingPeriod";
CREATE TRIGGER summa_fiscal_period_reopen
BEFORE UPDATE OF closed ON "AccountingPeriod"
FOR EACH ROW EXECUTE FUNCTION summa_guard_fiscal_period_reopen();

COMMIT;
