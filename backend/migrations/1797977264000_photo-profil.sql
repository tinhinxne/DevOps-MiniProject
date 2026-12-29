-- Up Migration
ALTER TABLE utilisateur ADD COLUMN IF NOT EXISTS photo_profil TEXT;

-- Down Migration
ALTER TABLE utilisateur DROP COLUMN IF EXISTS photo_profil;
