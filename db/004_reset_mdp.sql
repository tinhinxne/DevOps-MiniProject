CREATE TABLE IF NOT EXISTS reset_mdp (
    utilisateur_id UUID PRIMARY KEY REFERENCES utilisateur(id) ON DELETE CASCADE,
    code_hash      TEXT        NOT NULL,
    expire_at      TIMESTAMPTZ NOT NULL,
    tentatives     INT         NOT NULL DEFAULT 0
);