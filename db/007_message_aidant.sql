-- PostgreSQL (renumérote le fichier si 006 existe déjà)
CREATE TABLE IF NOT EXISTS message_aidant (
  id         UUID PRIMARY KEY,
  patient_id UUID NOT NULL REFERENCES patient(id) ON DELETE CASCADE,
  contenu    TEXT NOT NULL,
  envoye_le  TIMESTAMPTZ NOT NULL DEFAULT now()
);