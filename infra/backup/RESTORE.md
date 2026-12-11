# Restoring a backup

Backups run every Sunday 2 AM India time (GitHub > Actions > "Weekly database backup").
Each run keeps one encrypted file for 90 days. The passphrase is in infra/secrets/backup-passphrase.txt
(keep a copy in a password manager: without it the files cannot be opened).

1. GitHub > Actions > pick a green run > download the `arrow-backup-<date>` zip, unzip it.
2. Decrypt (PowerShell or Git Bash, needs OpenSSL; Git for Windows includes it):
   openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass file:infra/secrets/backup-passphrase.txt -in arrow-DATE.dump.enc -out arrow.dump
3. Restore into an EMPTY database (never over the live one):
   pg_restore --no-owner --no-privileges -d "<new database url>" arrow.dump
   Then run the app migrations check (npm run migrate in apps/api) and re-grant the arrow_app login as in docs/FREE-HOSTING.md.
4. Test a restore once every few months; an untested backup is only a hope.
