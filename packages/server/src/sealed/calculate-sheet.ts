export const calculateSheet = String.raw`#!/usr/bin/python3 -I
import pathlib, posixpath, shutil, subprocess, sys, tempfile, zipfile
from copy import copy
from lxml import etree

main = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
link = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
most = 20

def read(book, part):
    return etree.fromstring(book.read(part), etree.XMLParser(resolve_entities=False, huge_tree=True))

def sheets_in(book):
    links = read(book, "xl/_rels/workbook.xml.rels")
    targets = {each.get("Id"): posixpath.normpath(posixpath.join("/xl", each.get("Target")))[1:] for each in links}
    named = {sheet.get("name"): targets[sheet.get(link)] for sheet in read(book, "xl/workbook.xml").iter(main + "sheet")}
    return {name: part for name, part in named.items() if "worksheets" in part}

def save(path, original, changed):
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as saved:
        for item in original.infolist():
            root = changed.get(item.filename)
            saved.writestr(copy(item), original.read(item) if root is None else etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True))

if len(sys.argv) != 2:
    sys.exit("Usage: calculate-sheet FILE.xlsx")
path = pathlib.Path(sys.argv[1])
if not path.exists():
    sys.exit(f"{path} doesn't exist.")
if not zipfile.is_zipfile(path):
    sys.exit(f"{path} isn't an .xlsx file.")

with tempfile.TemporaryDirectory() as folder, zipfile.ZipFile(path) as book:
    folder = pathlib.Path(folder)
    sheets = sheets_in(book)
    roots = {name: read(book, part) for name, part in sheets.items()}
    formulas = [(name, cell) for name, root in roots.items() for cell in root.iter(main + "c") if cell.find(main + "f") is not None]
    for _, cell in formulas:
        cell.attrib.pop("t", None)
        for value in cell.findall(main + "v"):
            cell.remove(value)
    save(folder / "book.xlsx", book, {sheets[name]: root for name, root in roots.items()})
    done = subprocess.run(
        ["soffice", "--headless", f"-env:UserInstallation=file://{folder}/profile", "--convert-to", "xlsx", "--outdir", str(folder / "out"), str(folder / "book.xlsx")],
        capture_output=True, text=True,
    )
    if not (folder / "out/book.xlsx").exists():
        sys.exit(f"LibreOffice couldn't open {path}. {done.stderr.strip()[-300:]}")
    with zipfile.ZipFile(folder / "out/book.xlsx") as worked:
        parts = sheets_in(worked)
        results = {(name, cell.get("r")): (cell.get("t"), cell.findtext(main + "v")) for name in roots for cell in read(worked, parts[name]).iter(main + "c") if cell.find(main + "f") is not None}
    problems = []
    for name, cell in formulas:
        kind, value = results.get((name, cell.get("r")), (None, None))
        if kind == "e":
            problems.append(f"{name}!{cell.get('r')} ={cell.findtext(main + 'f') or '(shared formula)'} gives {value}")
        if value is None or value == "#NAME?":
            continue
        if kind in ("str", "b", "e"):
            cell.set("t", kind)
        etree.SubElement(cell, main + "v").text = value
    save(folder / "done.xlsx", book, {sheets[name]: root for name, root in roots.items()})
    shutil.copyfile(folder / "done.xlsx", path)

print(f"Worked out {len(formulas)} formula{'' if len(formulas) == 1 else 's'} in {path} and saved the results in it.")
if problems:
    print(f"{len(problems)} went wrong:")
    print("\n".join(problems[:most]))
    if len(problems) > most:
        print(f"and {len(problems) - most} more")
`;
