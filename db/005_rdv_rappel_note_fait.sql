-- 005 : colonnes déjà utilisées par le backend mais absentes du schéma
--   rendez_vous : rappel, rappel_jour, rappel_heure, rappel_le
--   note        : fait
-- Idempotent. À exécuter sur la base PostgreSQL existante.
ALTER TABLE rendez_vous ADD COLUMN IF NOT EXISTS rappel       VARCHAR(200);
ALTER TABLE rendez_vous ADD COLUMN IF NOT EXISTS rappel_jour  VARCHAR(10)
  CHECK (rappel_jour IN ('MEME_JOUR','1J','2J'));
ALTER TABLE rendez_vous ADD COLUMN IF NOT EXISTS rappel_heure TIME;
ALTER TABLE rendez_vous ADD COLUMN IF NOT EXISTS rappel_le    TIMESTAMPTZ;
ALTER TABLE note ADD COLUMN IF NOT EXISTS fait BOOLEAN NOT NULL DEFAULT FALSE;
