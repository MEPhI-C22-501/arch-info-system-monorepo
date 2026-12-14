package postgres

import (
	"context"
	"errors"
	"testing"

	"github.com/pashagolub/pgxmock/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestCheckSchema(t *testing.T) {
	t.Parallel()

	row := func(version int64, dirty bool) func(m pgxmock.PgxConnIface) {
		return func(m pgxmock.PgxConnIface) {
			m.ExpectQuery(schemaVersionQuery).WillReturnRows(pgxmock.NewRows([]string{"version", "dirty"}).AddRow(version, dirty))
		}
	}

	testCases := map[string]struct {
		setup func(m pgxmock.PgxConnIface)
		err   string
	}{
		"the expected version":                  {setup: row(14, false)},
		"a newer schema serves the older build": {setup: row(15, false)},
		"an older schema":                       {setup: row(13, false), err: "schema version is 13, the service needs at least 14"},
		"a migration that failed halfway":       {setup: row(14, true), err: "schema version 14 is dirty"},
		"no table before the first schema changes": {setup: func(m pgxmock.PgxConnIface) {
			m.ExpectQuery(schemaVersionQuery).WillReturnError(errors.New("relation does not exist"))
		}, err: "read schema version"},
	}

	for name, tc := range testCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			mock, err := pgxmock.NewConn(pgxmock.QueryMatcherOption(pgxmock.QueryMatcherEqual))
			require.NoError(t, err)
			tc.setup(mock)

			err = checkSchema(context.Background(), mock, 14)
			if tc.err == "" {
				assert.NoError(t, err)
			} else {
				assert.ErrorContains(t, err, tc.err)
			}
			assert.NoError(t, mock.ExpectationsWereMet())
		})
	}
}
