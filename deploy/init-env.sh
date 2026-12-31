#!/bin/sh
# Creates .env with random secrets. Never overwrites an existing one.
set -eu
cd "$(dirname "$0")/.."
if [ -e .env ]; then echo ".env already exists; leaving it alone." >&2; exit 1; fi
umask 077
cat > .env <<EOF
APP_ORIGINS=https://talentx.gptcpalakkad.ac.in
WEB_PORT=6100
INSTITUTION_NAME="Government Polytechnic College, Palakkad"
# Changing POSTGRES_PASSWORD after the first start does not change the database's password.
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -hex 48)
# First login. Used only while the database has no users.
INITIAL_SUPERADMIN_USERNAME=gptcadmin
INITIAL_SUPERADMIN_PASSWORD=Tx-$(openssl rand -hex 10)-A9
# Optional: creates the app's built-in "amanpixel01" owner account. Empty = not created.
OWNER_INITIAL_PASSWORD=
EOF
echo "Created .env. The first login is in it (INITIAL_SUPERADMIN_...)."
