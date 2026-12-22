-- Read-only pre-flight for 20261223150000_money_rpcs.sql. Expect: new_functions = 0 (first apply), and the six bodies = the md5s below (read on live 2026-12-22).
SELECT
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('create_itemised_expense', 'ensure_claim_link', 'convert_to_plain_expense', 'delete_expense',
      'set_payment_status', 'dispute_payment', 'add_settlement_carryover', '_removed_from_trip')) AS new_functions,
  (SELECT jsonb_object_agg(p.proname, md5(p.prosrc) = x.m) FROM pg_proc p JOIN (VALUES ('save_expense', '9c339d465a1955fc2f831a1c26708814'), ('_receipt_begin', '1e73f23e07e7a4e219f026ac0add8565'),
      ('reitemize_expense', 'a5df997379204ac0b60898e5b65afedf'), ('respond_to_receipt', '8e51f8f78674882fefd9939d10bb9ee4'),
      ('_receipt_token_lookup', 'd1ca6e0c26138688c96157c3bb17d60b'), ('record_payment', 'f59cc6eb3d59ec4220153079466cab0a')) AS x(n, m) ON x.n = p.proname
    WHERE p.pronamespace = 'public'::regnamespace) AS bodies_as_expected;
