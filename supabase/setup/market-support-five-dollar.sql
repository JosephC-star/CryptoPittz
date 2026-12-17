begin;
alter table public.market_support_receipts
  drop constraint market_support_receipts_usd_cents_check,
  add constraint market_support_receipts_usd_cents_check
    check (usd_cents = 500 or (usd_cents between 1000 and 10000 and usd_cents % 1000 = 0));
commit;
