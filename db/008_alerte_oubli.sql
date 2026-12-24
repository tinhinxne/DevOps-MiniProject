-- Date de la dernière alerte d'oublis envoyée à ce proche (évite les e-mails en double)
ALTER TABLE proche_notifie ADD COLUMN IF NOT EXISTS derniere_alerte_le TIMESTAMPTZ;
