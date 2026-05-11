-- Constrain recurring schedule frequency at the database layer. Existing
-- values already match the enum labels enforced by DTO validation.

CREATE TYPE "RecurrenceFrequency" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY');

ALTER TABLE "recurring_cashflows"
    ALTER COLUMN "frequency" TYPE "RecurrenceFrequency" USING "frequency"::"RecurrenceFrequency";

ALTER TABLE "recurring_fx_conversions"
    ALTER COLUMN "frequency" TYPE "RecurrenceFrequency" USING "frequency"::"RecurrenceFrequency";
