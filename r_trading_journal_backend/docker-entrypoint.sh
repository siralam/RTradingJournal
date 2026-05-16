#!/bin/sh
set -e

# Apply any pending Prisma migrations before the API starts so a fresh
# Droplet (or a redeploy with new migrations) self-initializes its schema.
echo "Running prisma migrate deploy..."
npx prisma migrate deploy

echo "Starting API..."
exec node dist/src/main
