package postgres

import (
	"context"
	"fmt"

	"github.com/MEPhI-C22-501/arch-info-system-monorepo/reference-manager/pkg/ready"
)

// schemaVersionQuery reads the table of golang-migrate, the job of the schema changes keeps one row in it.
const schemaVersionQuery = "SELECT version, dirty FROM schema_migrations"

// SchemaCheck reports whether the schema of the database is at least of the given migration version. A newer schema
// passes: every schema change is compatible with the previous version of the service (NFR-RM-17), so an older build
// keeps serving during a rollout and after a rollback.
func (c *Client) SchemaCheck(version int64) *ready.Check {
	return ready.NewCheck("schema", func(ctx context.Context) error {
		return checkSchema(ctx, c, version)
	})
}

func checkSchema(ctx context.Context, q Querier, want int64) error {
	var (
		version int64
		dirty   bool
	)

	if err := q.QueryRow(ctx, schemaVersionQuery).Scan(&version, &dirty); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}

	if dirty {
		return fmt.Errorf("schema version %d is dirty, its migration failed halfway", version)
	}

	if version < want {
		return fmt.Errorf("schema version is %d, the service needs at least %d", version, want)
	}

	return nil
}
