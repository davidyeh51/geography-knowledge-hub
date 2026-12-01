-- ============================================================================
-- 地理學習知識庫 (Geography Learning Knowledge Hub)
-- Supabase PostgreSQL Schema & Row Level Security (RLS)
-- 安全原則：
--   1. 前端僅使用公開 SUPABASE_URL 與 Edge Function 端點，絕不暴露 service_role key
--   2. 所有資料表啟用 RLS 並對 anon/authenticated 預設拒絕 (deny-all)，
--      所有讀寫均經由 60 天輪替金鑰驗證的 Edge Function (geo-knowledge-hub) 執行
--   3. 存取金鑰採 256-bit 隨機金鑰 (geo_<64hex>)，資料庫僅存 SHA-256 雜湊值
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.geo_hub_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text NOT NULL,
  role text NOT NULL DEFAULT 'reader' CHECK (role IN ('admin', 'reader')),
  audience text NOT NULL DEFAULT 'team' CHECK (audience IN ('personal', 'team')),
  digest text NOT NULL UNIQUE,
  key_hint text NOT NULL DEFAULT '',
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '60 days'),
  revoked_at timestamptz,
  rotated_from uuid REFERENCES public.geo_hub_keys(id) ON DELETE SET NULL,
  last_used_at timestamptz,
  usage_count integer NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_geo_hub_keys_active
  ON public.geo_hub_keys (digest)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_geo_hub_keys_issued
  ON public.geo_hub_keys (issued_at DESC);

ALTER TABLE public.geo_hub_keys ENABLE ROW LEVEL SECURITY;

CREATE POLICY "geo_hub_keys_deny_all"
  ON public.geo_hub_keys FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

CREATE TABLE IF NOT EXISTS public.geo_hub_decks (
  id text PRIMARY KEY,
  pillar text NOT NULL CHECK (pillar IN ('G1', 'G2', 'G3', 'G4')),
  book_author text NOT NULL DEFAULT '',
  publish_date text NOT NULL,
  payload jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_geo_hub_decks_pillar
  ON public.geo_hub_decks (pillar, publish_date DESC);

ALTER TABLE public.geo_hub_decks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "geo_hub_decks_deny_all"
  ON public.geo_hub_decks FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

CREATE TABLE IF NOT EXISTS public.geo_hub_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deck_id text NOT NULL REFERENCES public.geo_hub_decks(id) ON DELETE CASCADE,
  slide_no integer CHECK (slide_no IS NULL OR (slide_no >= 1 AND slide_no <= 50)),
  category text NOT NULL DEFAULT 'insight'
    CHECK (category IN ('insight', 'team_discussion', 'application', 'further_reading')),
  author_label text NOT NULL,
  author_key_id uuid REFERENCES public.geo_hub_keys(id) ON DELETE SET NULL,
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_geo_hub_notes_deck_created
  ON public.geo_hub_notes (deck_id, created_at DESC);

ALTER TABLE public.geo_hub_notes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "geo_hub_notes_deny_all"
  ON public.geo_hub_notes FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

CREATE TABLE IF NOT EXISTS public.geo_hub_audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid,
  actor_label text NOT NULL,
  event_type text NOT NULL,
  target_label text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_geo_hub_audit_logs_created
  ON public.geo_hub_audit_logs (created_at DESC);

ALTER TABLE public.geo_hub_audit_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "geo_hub_audit_logs_deny_all"
  ON public.geo_hub_audit_logs FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

-- 原子化 60 天金鑰發行／輪替／撤銷 RPC (採 SECURITY INVOKER，僅 service_role 可過 RLS)
CREATE OR REPLACE FUNCTION public.geo_hub_change_key(
  actor uuid,
  operation text,
  target uuid DEFAULT NULL,
  new_digest text DEFAULT NULL,
  new_hint text DEFAULT '',
  new_label text DEFAULT NULL,
  new_role text DEFAULT NULL,
  new_audience text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor public.geo_hub_keys%ROWTYPE;
  v_target public.geo_hub_keys%ROWTYPE;
  v_active_admins integer;
  v_new_id uuid;
BEGIN
  SELECT * INTO v_actor
  FROM public.geo_hub_keys
  WHERE id = actor AND revoked_at IS NULL AND expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN RETURN NULL; END IF;

  IF operation = 'rotate_self' THEN
    IF new_digest IS NULL OR length(new_digest) <> 64 THEN RETURN NULL; END IF;
    UPDATE public.geo_hub_keys SET revoked_at = now() WHERE id = v_actor.id AND revoked_at IS NULL;
    INSERT INTO public.geo_hub_keys (label, role, audience, digest, key_hint, issued_at, expires_at, rotated_from)
    VALUES (v_actor.label, v_actor.role, v_actor.audience, new_digest, COALESCE(new_hint, ''), now(), now() + interval '60 days', v_actor.id)
    RETURNING id INTO v_new_id;
    RETURN v_new_id;
  END IF;

  IF v_actor.role <> 'admin' THEN RETURN NULL; END IF;

  IF operation = 'issue' THEN
    IF new_digest IS NULL OR length(new_digest) <> 64 OR new_label IS NULL THEN RETURN NULL; END IF;
    INSERT INTO public.geo_hub_keys (label, role, audience, digest, key_hint, issued_at, expires_at)
    VALUES (new_label, COALESCE(new_role, 'reader'), COALESCE(new_audience, 'team'), new_digest, COALESCE(new_hint, ''), now(), now() + interval '60 days')
    RETURNING id INTO v_new_id;
    RETURN v_new_id;
  END IF;

  SELECT * INTO v_target FROM public.geo_hub_keys WHERE id = target AND revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF operation = 'rotate' THEN
    IF new_digest IS NULL OR length(new_digest) <> 64 THEN RETURN NULL; END IF;
    UPDATE public.geo_hub_keys SET revoked_at = now() WHERE id = v_target.id;
    INSERT INTO public.geo_hub_keys (label, role, audience, digest, key_hint, issued_at, expires_at, rotated_from)
    VALUES (v_target.label, v_target.role, v_target.audience, new_digest, COALESCE(new_hint, ''), now(), now() + interval '60 days', v_target.id)
    RETURNING id INTO v_new_id;
    RETURN v_new_id;
  END IF;

  IF operation = 'revoke' THEN
    IF v_target.role = 'admin' THEN
      SELECT count(*) INTO v_active_admins FROM public.geo_hub_keys
      WHERE role = 'admin' AND revoked_at IS NULL AND expires_at > now();
      IF v_active_admins <= 1 THEN RETURN NULL; END IF;
    END IF;
    UPDATE public.geo_hub_keys SET revoked_at = now() WHERE id = v_target.id;
    RETURN v_target.id;
  END IF;

  RETURN NULL;
END;
$$;
