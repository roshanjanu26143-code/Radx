# Fills a downloaded template the way a person does in Excel: python3 fill.py template.xlsx out.xlsx '<json rows, keyed by column title>'
import json, sys, openpyxl
book = openpyxl.load_workbook(sys.argv[1]); sheet = book.worksheets[0]
titles = [str(c.value).rstrip(' *') for c in sheet[1]]
for r, row in enumerate(json.load(open(sys.argv[3])), 2):
    for k, v in row.items(): sheet.cell(r, titles.index(k) + 1).value = v
book.save(sys.argv[2]); print(json.dumps({'sheets': book.sheetnames, 'lists': len(sheet.data_validations.dataValidation), 'text': sheet.column_dimensions['B'].number_format if hasattr(sheet.column_dimensions['B'], 'number_format') else ''}))
