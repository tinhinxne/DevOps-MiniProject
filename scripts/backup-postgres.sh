#!/usr/bin/env bash
# Sauvegarde de la base PostgreSQL de MediTrack avec pg_dump.
#
# Utilisation :
#   export DATABASE_URL="postgresql://utilisateur:motdepasse@hote/neondb?sslmode=require"
#   bash scripts/backup-postgres.sh
#
# Variables facultatives :
#   BACKUP_DIR      dossier des sauvegardes          (défaut : backups)
#   RETENTION_DAYS  durée de conservation en jours   (défaut : 14)
#
# Le fichier produit (backups/medtrack-AAAAMMJJ-HHMMSS.sql.gz) contient les données
# réelles : il ne doit JAMAIS être commité (le dossier backups/ est dans .gitignore).
#
# Restauration sur une base vide :
#   gunzip -c backups/medtrack-XXXX.sql.gz | psql "$DATABASE_URL"

set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL manquant (chaîne de connexion PostgreSQL)}"

BACKUP_DIR="${BACKUP_DIR:-backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

mkdir -p "$BACKUP_DIR"
FICHIER="$BACKUP_DIR/medtrack-$(date +%Y%m%d-%H%M%S).sql.gz"
trap 'rm -f "$FICHIER"' ERR

# Options : pas de propriétaires ni de droits (la restauration marche avec un autre
# utilisateur), et DROP ... IF EXISTS pour pouvoir restaurer sur une base non vide.
OPTIONS=(--no-owner --no-privileges --clean --if-exists)

if command -v pg_dump >/dev/null 2>&1; then
  pg_dump "${OPTIONS[@]}" "$DATABASE_URL" | gzip > "$FICHIER"
elif command -v docker >/dev/null 2>&1; then
  echo "pg_dump introuvable : utilisation de l'image Docker postgres:18-alpine"
  docker run --rm postgres:18-alpine pg_dump "${OPTIONS[@]}" "$DATABASE_URL" | gzip > "$FICHIER"
else
  echo "Erreur : ni pg_dump ni docker n'est installé." >&2
  rm -f "$FICHIER"
  exit 1
fi

# Un fichier presque vide signifie que pg_dump a échoué (mauvaise URL, mot de passe...).
if [ ! -s "$FICHIER" ] || [ "$(wc -c < "$FICHIER")" -lt 200 ]; then
  echo "Erreur : la sauvegarde est vide ou trop petite, elle est supprimée." >&2
  rm -f "$FICHIER"
  exit 1
fi

# Suppression des sauvegardes plus anciennes que RETENTION_DAYS.
find "$BACKUP_DIR" -name 'medtrack-*.sql.gz' -type f -mtime +"$RETENTION_DAYS" -delete

echo "Sauvegarde créée : $FICHIER ($(du -h "$FICHIER" | cut -f1))"