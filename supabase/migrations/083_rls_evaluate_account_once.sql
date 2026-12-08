-- ============================================================
-- 083_rls_evaluate_account_once.sql — read policies of contacts,
-- conversations and messages stop calling is_account_member() per row
--
-- The policies asked "is this row's account yours?" once for every row
-- scanned (measured: 278 ms to count 2k conversations, 1 ms without).
-- Now the caller's accounts are resolved once per statement and rows are
-- compared against that list.
--
-- Who sees and writes what does NOT change: my_account_ids() is built on
-- is_account_member() itself.
--
-- messages_modify was FOR ALL, so its per-row check also ran on every
-- SELECT. It becomes three write policies with the same expression. It
-- added nothing to reads: whoever passes the 'agent' check also passes
-- the 'viewer' one.
--
-- Idempotent — safe to re-run. Apply in a single transaction.
-- ============================================================

CREATE OR REPLACE FUNCTION public.my_account_ids(
  min_role account_role_enum DEFAULT 'viewer'
)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.account_id
  FROM profiles p
  WHERE p.user_id = auth.uid()
    AND is_account_member(p.account_id, min_role);
$$;

GRANT EXECUTE ON FUNCTION public.my_account_ids(account_role_enum)
  TO anon, authenticated, service_role;

-- ARRAY(SELECT ...) is what makes Postgres run it once and use the
-- account_id index.
DROP POLICY IF EXISTS contacts_select ON contacts;
CREATE POLICY contacts_select ON contacts FOR SELECT
  USING (account_id = ANY (ARRAY(SELECT public.my_account_ids('viewer'))));

DROP POLICY IF EXISTS conversations_select ON conversations;
CREATE POLICY conversations_select ON conversations FOR SELECT
  USING (account_id = ANY (ARRAY(SELECT public.my_account_ids('viewer'))));

DROP POLICY IF EXISTS messages_select ON messages;
CREATE POLICY messages_select ON messages FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM conversations c
    WHERE c.id = messages.conversation_id
      AND c.account_id = ANY (ARRAY(SELECT public.my_account_ids('viewer')))
  ));

DROP POLICY IF EXISTS messages_modify ON messages;

DROP POLICY IF EXISTS messages_insert ON messages;
CREATE POLICY messages_insert ON messages FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM conversations c
    WHERE c.id = messages.conversation_id
      AND is_account_member(c.account_id, 'agent')
  ));

DROP POLICY IF EXISTS messages_update ON messages;
CREATE POLICY messages_update ON messages FOR UPDATE
  USING (EXISTS (
    SELECT 1 FROM conversations c
    WHERE c.id = messages.conversation_id
      AND is_account_member(c.account_id, 'agent')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM conversations c
    WHERE c.id = messages.conversation_id
      AND is_account_member(c.account_id, 'agent')
  ));

DROP POLICY IF EXISTS messages_delete ON messages;
CREATE POLICY messages_delete ON messages FOR DELETE
  USING (EXISTS (
    SELECT 1 FROM conversations c
    WHERE c.id = messages.conversation_id
      AND is_account_member(c.account_id, 'agent')
  ));

NOTIFY pgrst, 'reload schema';
