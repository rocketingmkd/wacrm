-- ============================================================
-- 082_ai_agent_tools.sql — tools an AI agent may use
--
--   1. ai_agent_tools — which catalog tools (src/lib/ai/tools) each
--      agent has turned on. No rows = no tools, the default.
--   2. ai_tool_runs   — one row per call the model made: done, denied
--      or failed.
--
-- A separate table (not a column on ai_agents) so an app deployed before
-- this migration keeps answering: it just finds no tools.
--
-- Idempotent — safe to re-run.
-- ============================================================

CREATE TABLE IF NOT EXISTS ai_agent_tools (
  agent_id    uuid NOT NULL REFERENCES ai_agents(id) ON DELETE CASCADE,
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  tool        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agent_id, tool)
);

ALTER TABLE ai_agent_tools ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_agent_tools_select ON ai_agent_tools;
CREATE POLICY ai_agent_tools_select ON ai_agent_tools
  FOR SELECT USING (is_account_member(account_id));

-- Admins turn tools on and off, only for agents of their own account.
DROP POLICY IF EXISTS ai_agent_tools_insert ON ai_agent_tools;
CREATE POLICY ai_agent_tools_insert ON ai_agent_tools
  FOR INSERT WITH CHECK (
    is_account_member(account_id, 'admin')
    AND EXISTS (
      SELECT 1 FROM ai_agents a
      WHERE a.id = ai_agent_tools.agent_id AND a.account_id = ai_agent_tools.account_id
    )
  );

DROP POLICY IF EXISTS ai_agent_tools_delete ON ai_agent_tools;
CREATE POLICY ai_agent_tools_delete ON ai_agent_tools
  FOR DELETE USING (is_account_member(account_id, 'admin'));

CREATE TABLE IF NOT EXISTS ai_tool_runs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  agent_id         uuid REFERENCES ai_agents(id) ON DELETE SET NULL,
  -- Snapshot: the log still reads after a rename or delete.
  agent_name       text,
  conversation_id  uuid REFERENCES conversations(id) ON DELETE SET NULL,
  contact_id       uuid REFERENCES contacts(id) ON DELETE SET NULL,
  tool             text NOT NULL,
  input            jsonb NOT NULL DEFAULT '{}',
  status           text NOT NULL CHECK (status IN ('ok', 'denied', 'error')),
  result           text,
  duration_ms      integer,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_tool_runs_account_created
  ON ai_tool_runs(account_id, created_at DESC);

ALTER TABLE ai_tool_runs ENABLE ROW LEVEL SECURITY;

-- Read by admins (inputs carry customer data). Writes come only from the
-- service role, so there is no INSERT/UPDATE/DELETE policy.
DROP POLICY IF EXISTS ai_tool_runs_select ON ai_tool_runs;
CREATE POLICY ai_tool_runs_select ON ai_tool_runs
  FOR SELECT USING (is_account_member(account_id, 'admin'));

NOTIFY pgrst, 'reload schema';
