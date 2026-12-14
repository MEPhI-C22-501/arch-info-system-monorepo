#!/bin/bash
# checks that every schema change is reversible (NFR-RM-17), run by `task tests:migrations`: applies the migrations one
# by one to an empty database, then reverts them one by one and compares the schema with the one before each of them
set -euo pipefail

cd "$(dirname "$0")/.."

name=reference-manager-migrations-check-$$
work=$(mktemp -d)
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT

docker run -d --name "$name" --tmpfs /var/lib/postgresql \
    -e POSTGRES_DB=reference_manager -e POSTGRES_USER=reference_manager -e POSTGRES_PASSWORD=check -e POSTGRES_APP_PASSWORD=check \
    -v "$PWD/postgres/init:/docker-entrypoint-initdb.d:ro" postgres:18-alpine >/dev/null

# the image restarts the server after the init scripts, so the server of the init answers on the socket only
until docker exec "$name" pg_isready -q -h 127.0.0.1 -U reference_manager -d reference_manager; do sleep 0.5; done

migrate() {
    docker run --rm --network "container:$name" -v "$PWD/migrations:/migrations:ro" migrate/migrate:v4.20.1 \
        -path=/migrations -database='postgres://reference_manager:check@127.0.0.1:5432/reference_manager?sslmode=disable' "$@" 2>&1
}

# the schema without the table of the tool and without extensions: they are created with IF NOT EXISTS and stay after a
# revert, because another schema may use them; \restrict carries a random token in every dump
schema() {
    docker exec "$name" pg_dump -U reference_manager -d reference_manager --schema-only --exclude-table=schema_migrations --exclude-extension='*' |
        grep -vE '^\\(un)?restrict ' >"$work/$1"
}

total=$(find migrations -name '*.up.sql' | wc -l | tr -d ' ')
[ "$total" = "$(find migrations -name '*.down.sql' | wc -l | tr -d ' ')" ] || { echo "a migration has no down file"; exit 1; }

schema 0
for ((i = 1; i <= total; i++)); do
    migrate up 1 || { echo "FAIL: migration $i does not apply"; exit 1; }
    schema "$i"
done

for ((i = total; i >= 1; i--)); do
    migrate down 1 || { echo "FAIL: migration $i does not revert"; exit 1; }
    schema reverted
    if ! diff -u "$work/$((i - 1))" "$work/reverted"; then
        echo "FAIL: the down file of migration $i does not restore the schema before it"
        exit 1
    fi
done

migrate up >/dev/null || { echo "FAIL: the migrations do not apply after the revert"; exit 1; }
schema again
diff -u "$work/$total" "$work/again" || { echo "FAIL: the schema differs after the revert and the repeated apply"; exit 1; }

echo "all $total migrations apply, revert and apply again"
