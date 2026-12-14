package app

import (
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func TestSchemaVersionIsTheLastMigration(t *testing.T) {
	t.Parallel()

	files, err := filepath.Glob("../../../../deployments/migrations/*.up.sql")
	if err != nil || len(files) == 0 {
		t.Fatalf("list migrations: %d files, %v", len(files), err)
	}

	// the numbers have a fixed width, so the glob returns them in order
	number, _, _ := strings.Cut(filepath.Base(files[len(files)-1]), "_")
	last, err := strconv.Atoi(number)
	if err != nil {
		t.Fatalf("parse the number of %s: %v", files[len(files)-1], err)
	}

	if last != schemaVersion {
		t.Errorf("schemaVersion is %d, the last migration is %d: raise the constant in schema.go", schemaVersion, last)
	}
}
