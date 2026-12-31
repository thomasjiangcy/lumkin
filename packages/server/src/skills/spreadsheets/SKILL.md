---
name: spreadsheets
description: Making and changing Excel files
---

Use openpyxl in a script. If they gave you a file, change that file and save it under a new name. Never rebuild it from its values.

# Making one

```python
import datetime
from openpyxl import Workbook
from openpyxl.chart import BarChart, Reference
from openpyxl.chart.shapes import GraphicalProperties
from openpyxl.drawing.line import LineProperties
from openpyxl.formatting.rule import CellIsRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

ink, line = "1F3A4D", Side(style="thin", color="BFC5CC")
typed = Font(name="Calibri", size=11, color="1F5FBF")

def head(sheet, row, names):
    for column, name in enumerate(names, 1):
        cell = sheet.cell(row, column, name)
        cell.font = Font(name="Calibri", size=11, bold=True, color=ink)
        cell.fill = PatternFill("solid", fgColor="EEF1F4")
        cell.border = Border(bottom=line)
        cell.alignment = Alignment(horizontal="left" if column == 1 else "right", vertical="center", wrap_text=True)

book = Workbook()
sheet = book.active
sheet.title = "Budget"
sheet["A1"] = "Weekend budget"
sheet["A1"].font = Font(name="Calibri", size=16, bold=True, color=ink)
sheet["A2"], sheet["B2"] = "People", 4
sheet["A3"], sheet["B3"] = "Leaving", datetime.date(2027, 3, 6)
sheet["B2"].font = sheet["B3"].font = typed
sheet["B3"].number_format = "d mmm yyyy"

head(sheet, 5, ["What", "Planned", "Spent", "Left"])
first = 6
for row, (what, planned, spent) in enumerate([("Ferry", 200, 192), ("Food", 240, 263.5), ("Tent", 80, 0)], first):
    sheet.append([what, planned, spent, f"=B{row}-C{row}"])
    sheet.cell(row, 2).font = sheet.cell(row, 3).font = typed
last = sheet.max_row
total = last + 1
sheet.append(["Total", *(f"=SUM({column}{first}:{column}{last})" for column in "BCD")])
sheet.append(["Per person", f"=B{total}/$B$2", f"=C{total}/$B$2"])
for cell in sheet[total]:
    cell.font, cell.border = Font(name="Calibri", size=11, bold=True), Border(top=line)
for row in sheet.iter_rows(min_row=first, max_row=sheet.max_row, min_col=2, max_col=4):
    for cell in row:
        cell.number_format = '#,##0.00;[Red]-#,##0.00;"-"'

sheet.conditional_formatting.add(f"D{first}:D{last}", CellIsRule(operator="lessThan", formula=["0"], fill=PatternFill("solid", bgColor="FBE3E0")))
for column, width in {"A": 18, "B": 13, "C": 13, "D": 13}.items():
    sheet.column_dimensions[column].width = width
sheet.freeze_panes = f"B{first}"

chart = BarChart()
chart.add_data(Reference(sheet, min_col=2, max_col=3, min_row=5, max_row=last), titles_from_data=True)
chart.set_categories(Reference(sheet, min_col=1, min_row=first, max_row=last))
chart.title, chart.height, chart.width = "Planned and spent", 7, 13
chart.x_axis.delete = chart.y_axis.delete = False
chart.y_axis.majorGridlines.spPr = GraphicalProperties(ln=LineProperties(solidFill="E3E7EB"))
for series, colour in zip(chart.series, ("B9C7CF", "2F7F86")):
    series.graphicalProperties.solidFill = colour
sheet.add_chart(chart, "F5")

sheet.page_setup.orientation, sheet.page_setup.paperSize = "landscape", sheet.PAPERSIZE_A4
sheet.page_setup.fitToWidth, sheet.page_setup.fitToHeight = 1, 0
sheet.sheet_properties.pageSetUpPr.fitToPage = True
sheet.print_title_rows = "5:5"
book.save("budget.xlsx")
```

- Whatever can be worked out is a formula, so it still holds when they change a number. Don't work it out in Python and write the result.
- A number someone may change, such as a rate, a price or how many people, sits once in its own cell with a label, and formulas point to it. Numbers to type in are blue, formulas black.
- Dates are real dates, amounts are real numbers with a number format, and codes and phone numbers are text, so they keep their zeros. The unit goes in the heading.
- Name the font every time you make a Font, also for bold, or that cell falls back to another one. A heading lines up with what's under it: right for numbers, left for words.
- Columns are wide enough for what's in them, or it shows as ####. Keep headings in view with freeze_panes, and leave no empty rows inside a table.
- One table to a sheet when there's much data, with the answer people want first, not last.
- Use functions that every program has: SUMIFS, COUNTIFS, INDEX with MATCH, IFERROR. Newer ones such as XLOOKUP only work with _xlfn. in front, and FILTER, SORT, UNIQUE and LET don't work well when written from a script.
- Only add a chart when it shows something the table doesn't.

# Changing one

```python
from copy import copy
from openpyxl import load_workbook

book = load_workbook("budget.xlsx")
sheet = book["Budget"]

def like(cell, model):
    cell.font, cell.fill, cell.border = copy(model.font), copy(model.fill), copy(model.border)
    cell.alignment, cell.number_format = copy(model.alignment), model.number_format

sheet["C8"] = 75
sheet["E5"] = "Paid by"
like(sheet["E5"], sheet["D5"])
sheet.column_dimensions["E"].width = 12
book.save("budget-changed.xlsx")
```

- Look first at how the file works: its sheets, formulas, named cells, hidden rows, and where its totals reach. Follow its own style, not the one above.
- insert_rows and delete_rows don't change any formula, so totals would point to the wrong rows. Put new rows where the formulas already reach, or move and rewrite every formula, conditional format and chart that's affected.
- Never save a file you opened with data_only=True: its formulas are gone.
- openpyxl loses shapes, text boxes, slicers and some charts when it saves. Before you change their file, look with unzip -l for xl/slicers, xl/pivotTables, xl/charts and xl/drawings. If there are any it may lose, change the cells in the sheet's XML instead: unzip it, change it, and zip it again with [Content_Types].xml first.
- For a .xlsm, open it with keep_vba=True and keep the ending. Turn a .xls into a .xlsx first, with soffice --headless --convert-to xlsx.

# Work out the formulas, then look

openpyxl saves formulas without their results, so the file looks empty in previews on a phone or in email. Every time you've saved:

calculate-sheet budget.xlsx

It works out every formula, saves the results in the same file without changing anything else, and lists the ones that give an error. Fix those and run it again. Then check one or two totals yourself, in another way.

If there's no such command, use soffice --headless --convert-to xlsx --outdir done budget.xlsx and send that one.

Look at it as they'll see it, also after a small change:

soffice --headless --convert-to pdf --outdir /tmp/look budget.xlsx

Then open /tmp/look/budget.pdf with workspace__read. Look for ####, cut off words, wrong formats, an empty chart and pages that break badly. With a very long sheet, look at a copy with only its first rows. Looking means opening the PDF with workspace__read, which shows you the pages. Taking the text out of it doesn't show what's wrong. Fix what you find and look again.

# Send it

Keep the finished file in the working folder and send it with thread__send_files. A link or a path in your reply gives them nothing. Say in a line or two what's in it, and which cells to change, not how you made it.
