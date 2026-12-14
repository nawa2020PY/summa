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
    SELECT "companyId", date FROM "JournalEntry"
    WHERE id IN (
      CASE WHEN TG_OP <> 'INSERT' THEN OLD."journalId" END,
      CASE WHEN TG_OP <> 'DELETE' THEN NEW."journalId" END
    )
    ORDER BY "companyId", date, id
    FOR SHARE
  LOOP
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

COMMIT;
