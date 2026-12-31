---
name: word-files
description: Making and changing Word files
---

Use python-docx in a script. Its own part of Word is small, so the pieces below fill the gaps. Copy the ones you need.

If they gave you a file, change that file. Never rebuild it from its text: everything they set up would be lost. Save under a new name, and leave theirs as it was.

# Making one

```python
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

def part_of(parent, tag, **values):
    part = OxmlElement(tag)
    for key, value in values.items():
        part.set(qn("w:" + key), str(value))
    parent.append(part)
    return part

def look(style, name, size, colour=None, bold=None, before=0, after=6):
    style.font.size, style.font.bold = Pt(size), bold
    if colour:
        style.font.color.rgb = RGBColor.from_string(colour)
    for line in list(style.element.iter(qn("w:pBdr"))):
        line.getparent().remove(line)
    fonts = style.element.get_or_add_rPr().get_or_add_rFonts()
    fonts.attrib.clear()
    for script in ("ascii", "hAnsi", "cs", "eastAsia"):
        fonts.set(qn("w:" + script), "Microsoft YaHei" if script == "eastAsia" else name)
    style.paragraph_format.space_before, style.paragraph_format.space_after = Pt(before), Pt(after)

def add_table(doc, rows, widths, numbers=()):
    table = doc.add_table(len(rows), len(widths))
    table.autofit = False
    settings = table._tbl.tblPr
    lines = part_of(settings, "w:tblBorders")
    for side in ("top", "bottom", "insideH"):
        part_of(lines, "w:" + side, val="single", sz=4, space=0, color="BFC5CC")
    room = part_of(settings, "w:tblCellMar")
    for side, size in (("top", 60), ("left", 100), ("bottom", 60), ("right", 100)):
        part_of(room, "w:" + side, w=size, type="dxa")
    for column, width in zip(table.columns, widths):
        column.width = Cm(width)
    for at, row in enumerate(rows):
        for column, (cell, said) in enumerate(zip(table.rows[at].cells, row)):
            cell.width = Cm(widths[column])
            words = cell.paragraphs[0]
            words.paragraph_format.space_after = Pt(0)
            words.add_run(str(said)).bold = at == 0
            if column in numbers:
                words.alignment = WD_ALIGN_PARAGRAPH.RIGHT
            if at == 0:
                part_of(cell._tc.get_or_add_tcPr(), "w:shd", val="clear", color="auto", fill="EEF1F4")
    part_of(table.rows[0]._tr.get_or_add_trPr(), "w:tblHeader")
    return table

def add_page_number(paragraph):
    for kind, words in (("begin", None), (None, "PAGE"), ("end", None)):
        run = paragraph.add_run()._r
        if kind:
            part_of(run, "w:fldChar", fldCharType=kind)
        else:
            part_of(run, "w:instrText").text = words

def start_numbers_again(doc, first):
    lists = doc.part.numbering_part.element
    style = doc.styles["List Number"].element
    current = lists.num_having_numId(style.pPr.numPr.numId.val)
    fresh = lists.add_num(current.abstractNumId.val)
    fresh.add_lvlOverride(0).add_startOverride(1)
    return [setattr(each.paragraph_format.element.get_or_add_pPr().get_or_add_numPr().get_or_add_numId(), "val", fresh.numId) for each in first]

doc = Document()
page = doc.sections[0]
page.page_width, page.page_height = Cm(21), Cm(29.7)
page.left_margin = page.right_margin = Cm(2.3)
page.top_margin = page.bottom_margin = Cm(2)

look(doc.styles["Normal"], "Calibri", 11)
look(doc.styles["Title"], "Calibri", 24, "1F3A4D", True, after=4)
look(doc.styles["Heading 1"], "Calibri", 15, "1F3A4D", True, before=16, after=4)

doc.add_paragraph("Weekend plan", "Title")
doc.add_paragraph("Two days by the sea, for four people.")
doc.add_paragraph("Before we go", "Heading 1")
for step in ("Book the ferry", "Pack the tent"):
    doc.add_paragraph(step, "List Number")
doc.add_paragraph("On the day", "Heading 1")
start_numbers_again(doc, [doc.add_paragraph(step, "List Number") for step in ("Leave at 8:00", "Meet at the pier")])
doc.add_paragraph("What it costs", "Heading 1")
add_table(doc, [["What", "Who pays", "Cost"], ["Ferry", "Ana", "$48"], ["Food", "Ben", "$60"]], [8, 5, 3.4], numbers=[2])
add_page_number(page.footer.paragraphs[0])
doc.core_properties.title, doc.core_properties.author = "Weekend plan", ""
doc.save("plan.docx")
```

- Paper is A4, or Letter for someone in North America.
- Headings, lists and spacing come from styles, never from bold text, typed bullets or empty lines. Change a style once instead of each paragraph.
- Calibri, Cambria, Arial, Times New Roman and Courier New take the same room here as in their Word. With another font, lines and pages can break elsewhere than you see here.
- One or two fonts and one colour are enough. A page that's mostly text needs a clear order more than decoration.
- For somewhere to write in a form, use an empty table cell with a line under it, never a row of underscores.
- For a chart, run pip install matplotlib and add it as a picture with doc.add_picture(path, width=Cm(15)).

# Changing one

Word cuts a sentence into runs, often in the middle of a word, so the words you look for are rarely in one run. isolate gives you runs that hold exactly those words and keep their formatting. everywhere goes through tables, text boxes, headers and footers too, which doc.paragraphs leaves out.

```python
import datetime
from copy import deepcopy
from itertools import count
from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.text.paragraph import Paragraph
from docx.text.run import Run

def everywhere(doc):
    edges = [edge._element for page in doc.sections for edge in (page.header, page.footer) if not edge.is_linked_to_previous]
    return [Paragraph(each, doc) for part in [doc.element.body, *edges] for each in part.iter(qn("w:p"))]

def isolate(paragraph, words):
    start, at, found = "".join(run.text for run in paragraph.runs).index(words), 0, []
    end = start + len(words)
    for run in paragraph.runs:
        text, begins = run.text, at
        at += len(text)
        if at <= start or begins >= end:
            continue
        first, last = max(start - begins, 0), min(end - begins, len(text))
        if first > 0:
            run._r.addprevious(deepcopy(run._r))
            Run(run._r.getprevious(), paragraph).text = text[:first]
        if last < len(text):
            run._r.addnext(deepcopy(run._r))
            Run(run._r.getnext(), paragraph).text = text[last:]
        if last - first < len(text):
            run.text = text[first:last]
        found.append(run)
    return found

def replace(paragraph, words, new):
    first, *others = isolate(paragraph, words)
    first.text = new
    for run in others:
        run._r.getparent().remove(run._r)

numbers = count(9000)

def track(paragraph, words, new):
    runs = isolate(paragraph, words)
    added = deepcopy(runs[0]._r)
    Run(added, paragraph).text = new
    place = runs[0]._r
    for tag, parts in (("w:ins", [added]), ("w:del", [run._r for run in runs])):
        change = OxmlElement(tag)
        change.set(qn("w:id"), str(next(numbers)))
        change.set(qn("w:author"), "Lumkin")
        change.set(qn("w:date"), datetime.datetime.now(datetime.UTC).strftime("%Y-%m-%dT%H:%M:%SZ"))
        place.addprevious(change)
        place = change
        change.extend(parts)
    for text in list(place.iter(qn("w:t"))):
        text.tag = qn("w:delText")
        text.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")

doc = Document("plan.docx")
for paragraph in everywhere(doc):
    if "Two days" in paragraph.text:
        replace(paragraph, "four people", "five people")
    if "Leave at 8:00" in paragraph.text:
        track(paragraph, "8:00", "7:30")
    if "Ferry" in paragraph.text:
        doc.add_comment(isolate(paragraph, "Ferry"), "Is this for the return trip too?", author="Lumkin", initials="L")
doc.save("plan-changed.docx")
```

- Track changes when somebody has to agree to them: a contract, or a text someone else wrote. Change only the words that differ, not whole paragraphs. For anything else, just make the change, and say what you changed.
- To accept tracked changes, remove every w:del and w:moveFrom, and put what's inside each w:ins and w:moveTo in its place. To refuse them, do the opposite, and turn w:delText back into w:t.
- New text gets the formatting of what's around it: copy a paragraph or table row with deepcopy, then change its words.
- When filling in a form, only fill in what you know, and ask for the rest. Don't move or restyle anything. A field may be an empty cell, a w:sdt (put the words in its w:sdtContent and remove w:showingPlcHdr), or a tick box (w14:checked, along with the ☐ or ☒ that's shown).
- What python-docx can't reach is still there in doc.element.body, or in the file's XML: unzip it, change it, and zip it again with [Content_Types].xml first.
- python-docx doesn't open .doc, .docm or .dotx. Make a .docx first with soffice --headless --convert-to docx, and say if macros are lost.

# Look before you send

Every time, also after a small change:

soffice --headless --convert-to pdf --outdir /tmp/look plan.docx

Then open /tmp/look/plan.pdf with workspace__read and look at each page as the person who gets it. Look for words cut off or on top of each other, a heading alone at the bottom of a page, a table that runs off the page or breaks badly, a last page with two lines on it, different fonts, and leftover example text. Looking means opening the PDF with workspace__read, which shows you the pages. Taking the text out of it doesn't show what's wrong. Fix what you find and look again.

# Send it

Keep the finished file in the working folder and send it with thread__send_files. A link or a path in your reply gives them nothing. Say in a line or two what's in it, and what you left for them to fill in, not how you made it.
