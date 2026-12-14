# Prints every sheet of an .xlsx as JSON on stdout: {"Sheet": [[cell, ...], ...]}, row 1 first, so list index + 1 is
# the Excel row number. Times become "HH:MM", dates "YYYY-MM-DD[ HH:MM]". Values only: formulas are not run.
# Reads the file in place and writes nothing. Needs openpyxl (already installed on the dev machine).
# Usage: python -P scripts/workbook-to-json.py "C:/path/to/workbook.xlsx" | node scripts/import-workbook.ts
import datetime
import json
import sys

import openpyxl


def cell(v):
    if isinstance(v, datetime.datetime):
        return v.strftime('%Y-%m-%d %H:%M') if (v.hour or v.minute) else v.strftime('%Y-%m-%d')
    if isinstance(v, datetime.time):
        return v.strftime('%H:%M')
    if isinstance(v, datetime.date):
        return v.strftime('%Y-%m-%d')
    return v


if len(sys.argv) != 2:
    sys.exit('Usage: python -P scripts/workbook-to-json.py <file.xlsx>')
wb = openpyxl.load_workbook(sys.argv[1], read_only=True, data_only=True)
json.dump({ws.title: [[cell(c) for c in row] for row in ws.iter_rows(min_row=1, min_col=1, values_only=True)]
           for ws in wb.worksheets}, sys.stdout)  # ASCII-escaped, so Windows consoles never choke on symbols
