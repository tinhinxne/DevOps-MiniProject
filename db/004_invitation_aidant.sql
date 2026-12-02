-- =====================================================================
--  004 : invitation d'un aidant par e-mail (acceptation / refus)
--  À exécuter sur une base PostgreSQL EXISTANTE (les nouvelles bases
--  reçoivent déjà tout ça via schema_postgresql.sql).
--  Idempotent : on peut le lancer plusieurs fois sans erreur, y compris
--  sur une base qui a déjà ces éléments.
-- =====================================================================

-- 1. Le type d'état d'une invitation
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'statut_invitation') THEN
    CREATE TYPE statut_invitation AS ENUM ('EN_ATTENTE', 'ACCEPTE', 'REFUSE');
  END IF;
END
$$;

-- 2. Les colonnes de proche_notifie utilisées par routes/aidants.js
ALTER TABLE proche_notifie
  ADD COLUMN IF NOT EXISTS statut statut_invitation NOT NULL DEFAULT 'EN_ATTENTE';

ALTER TABLE proche_notifie
  ADD COLUMN IF NOT EXISTS token UUID NOT NULL DEFAULT gen_random_uuid();

ALTER TABLE proche_notifie
  ADD COLUMN IF NOT EXISTS repondu_le TIMESTAMPTZ;

-- 3. Un token = une seule invitation (même index que sur la base de Tinhinane)
CREATE UNIQUE INDEX IF NOT EXISTS idx_proche_token ON proche_notifie(token);