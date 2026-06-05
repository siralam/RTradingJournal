-- A recurring FX template's future occurrences cannot predict the FX rate, so
-- `toAmount` is no longer specified on the template. Each generated FXConversion
-- now derives its toAmount from the LATEST FX rate at generation time
-- (PortfolioService.convertAmount). Drop the now-meaningless column. Already
-- generated one-off `fx_conversions` rows keep their own toAmount.
ALTER TABLE "recurring_fx_conversions" DROP COLUMN "toAmount";
