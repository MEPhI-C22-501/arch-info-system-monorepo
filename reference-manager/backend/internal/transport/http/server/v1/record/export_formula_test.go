package recordhndl

import (
	"bytes"
	"testing"
	"time"
	"uuid"

	"github.com/xuri/excelize/v2"

	"github.com/MEPhI-C22-501/arch-info-system-monorepo/reference-manager/internal/domains/record"
)

type named struct{ Name string }

// TestExportKeepsFormulaTextAsText covers item X-4 of the security check: a value that starts with "=", "+", "-" or
// "@" is written as a text cell without a formula, so Excel shows it and never computes it (formula injection).
func TestExportKeepsFormulaTextAsText(t *testing.T) {
	t.Parallel()

	payloads := []string{`=HYPERLINK("https://evil.example","open")`, "+1+1", "-2+3", "@SUM(A1:A2)", `=cmd|' /C calc'!A0`}

	desc := &record.Descriptor[named]{
		Singular: "position",
		Plural:   "positions",
		Export: []record.ExportColumn[named]{
			{Title: "Name", Value: func(x *record.Expanded[named]) any { return x.Fields.Name }},
		},
	}

	records := make([]*record.Expanded[named], 0, len(payloads))
	for i, p := range payloads {
		records = append(records, &record.Expanded[named]{
			Record:      record.Record[named]{ID: int64(i + 1), Fields: named{Name: p}},
			Revision:    1,
			LastChanger: uuid.MustParse("3fa85f64-5717-4562-b3fc-2c963f66afa6"),
			CreatedAt:   time.Date(2026, 11, 30, 10, 0, 0, 0, time.UTC),
			UpdatedAt:   time.Date(2026, 11, 30, 10, 0, 0, 0, time.UTC),
		})
	}

	var buf bytes.Buffer
	if err := writeExcel(&buf, desc, records); err != nil {
		t.Fatalf("write export: %v", err)
	}

	f, err := excelize.OpenReader(&buf)
	if err != nil {
		t.Fatalf("open export: %v", err)
	}
	defer f.Close()

	sheet := f.GetSheetName(0)
	for i, p := range payloads {
		cell, _ := excelize.CoordinatesToCellName(1, i+2)

		formula, err := f.GetCellFormula(sheet, cell)
		if err != nil || formula != "" {
			t.Fatalf("%s: expected no formula, got %q (%v)", cell, formula, err)
		}

		kind, err := f.GetCellType(sheet, cell)
		if err != nil || (kind != excelize.CellTypeSharedString && kind != excelize.CellTypeInlineString) {
			t.Fatalf("%s: expected a text cell, got type %v (%v)", cell, kind, err)
		}

		value, err := f.GetCellValue(sheet, cell)
		if err != nil || value != p {
			t.Fatalf("%s: expected the text %q, got %q (%v)", cell, p, value, err)
		}
	}
}
