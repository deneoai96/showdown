-- REVIEW ONLY. Revert the application first and take an approved private backup
-- if required. This removes receipt acknowledgements, not artist submissions.
begin;
drop trigger record_receipt on showdown_backstage.invites;
drop function public.showdown_backstage_receipt_v1(text);
drop function showdown_backstage.receipt(text);
drop function showdown_backstage.record_receipt();
drop table showdown_backstage.receipts;
notify pgrst, 'reload schema';
commit;
