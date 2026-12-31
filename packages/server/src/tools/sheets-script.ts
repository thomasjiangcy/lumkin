export const sheetsScript = `
import json, posixpath, sys, zipfile
from xml.etree.ElementTree import iterparse

book = zipfile.ZipFile(sys.argv[1])

def each(part, wanted):
    with book.open(part) as opened:
        for _, found in iterparse(opened):
            if found.tag.rpartition("}")[2] == wanted:
                yield found

def inside(cell):
    return {child.tag.rpartition("}")[2]: child for child in cell}

targets = {link.get("Id"): posixpath.normpath(posixpath.join("/xl", link.get("Target")))[1:]
           for link in each("xl/_rels/workbook.xml.rels", "Relationship")}
sheets, without_result = [], 0
for sheet in each("xl/workbook.xml", "sheet"):
    part = targets[next(value for name, value in sheet.items() if name.endswith("}id"))]
    if "worksheets" not in part:
        continue
    rows = 0
    for row in each(part, "row"):
        cells = [(cell, inside(cell)) for cell in row]
        rows += any(cells_in for _, cells_in in cells)
        for cell, parts in cells:
            result = parts.get("v")
            if "f" in parts and cell.get("t") != "str" and (result is None or not result.text):
                without_result += 1
        row.clear()
    sheets.append({"name": sheet.get("name"), "rows": rows})
print(json.dumps({"sheets": sheets, "withoutResult": without_result}))
`;
