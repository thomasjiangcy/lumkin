---
name: presentations
description: Making and changing PowerPoint files
---

Use python-pptx in a script. If they gave you a file or a template, change that one and use its own layouts, colours and fonts, instead of what's below. Save it under a new name.

# What goes on a slide

First write the deck as a list of titles. Each title says the point of its slide in a short sentence, such as "Food is a third of the cost", not "Costs". Read alone, the titles tell the whole story. If one slide makes two points, make it two slides.

- Few words. People can't read and listen at once, so what's said out loud goes in the notes.
- Show it: one large number, a chart, a table with a few rows, two things side by side, steps in a row, a picture. Two slides in a row shouldn't look the same, and few of them are a list of bullets.
- Titles are 28 to 36 points, text 18 to 24, and never under 14.
- One main colour, one for what matters most, and greys. Strong contrast between words and what's behind them.
- Everything sits on the same margins, with room around it. No lines under titles, no decoration that says nothing.

# Making one

python-pptx starts with an old, narrow template with centred titles. start_deck puts that right, and sets the fonts and colours everything else takes over. Copy it and add_slide as they are, with your own font and colours, instead of writing your own.

```python
import re
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE
from pptx.enum.dml import MSO_THEME_COLOR as Theme
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.opc.constants import RELATIONSHIP_TYPE
from pptx.util import Inches, Pt

def start_deck(font="Calibri", dark="1F3A4D", colours=("2F7F86", "E08A3C", "7A8B99", "B9C7CF", "5B6C8F", "C9A24B")):
    deck = Presentation()
    master = deck.slide_master
    for place in [*deck.slide_layouts, master]:
        for shape in place.placeholders:
            left, top, width, height = shape.left, shape.top, shape.width, shape.height
            shape.left, shape.top, shape.width, shape.height = int(left * 4 / 3), top, int(width * 4 / 3), height
    deck.slide_width = Inches(13.333)
    for place in [deck.slide_layouts.get_by_name("Title Only"), master]:
        title = next(shape for shape in place.placeholders if shape.placeholder_format.type == 1)
        title.left, title.top, title.width, title.height = Inches(0.7), Inches(0.5), Inches(11.93), Inches(1.1)
        title.text_frame.margin_left = 0
    style = master.element.find(".//{*}titleStyle/{*}lvl1pPr")
    style.set("algn", "l")
    style.find("{*}defRPr").set("sz", "3200")
    style.find("{*}defRPr").set("b", "1")
    theme = master.part.part_related_by(RELATIONSHIP_TYPE.THEME)
    text = theme.blob.decode()
    text = re.sub(r'(<a:(?:major|minor)Font>\s*<a:latin typeface=")[^"]*', rf"\g<1>{font}", text)
    for name, colour in {"dk2": dark, **{f"accent{at}": each for at, each in enumerate(colours, 1)}}.items():
        text = re.sub(rf"(<a:{name}>).*?(</a:{name}>)", rf'\g<1><a:srgbClr val="{colour}"/>\g<2>', text, flags=re.S)
    theme._blob = text.encode()
    return deck

def add_slide(deck, title, notes=""):
    slide = deck.slides.add_slide(deck.slide_layouts.get_by_name("Title Only"))
    slide.shapes.title.text = title
    slide.shapes.title.text_frame.vertical_anchor = MSO_ANCHOR.TOP
    slide.shapes.title.text_frame.paragraphs[0].runs[0].font.color.theme_color = Theme.TEXT_2
    for shape in list(slide.placeholders):
        if shape.placeholder_format.idx >= 10:
            shape._element.getparent().remove(shape._element)
    if notes:
        slide.notes_slide.notes_text_frame.text = notes
    return slide

def add_text(slide, words, left, top, width, height, size=20, bold=False, colour=Theme.TEXT_1, align=PP_ALIGN.LEFT):
    frame = slide.shapes.add_textbox(Inches(left), Inches(top), Inches(width), Inches(height)).text_frame
    frame.word_wrap = True
    frame.margin_left = frame.margin_right = 0
    for at, line in enumerate(words if isinstance(words, list) else [words]):
        paragraph = frame.paragraphs[0] if at == 0 else frame.add_paragraph()
        paragraph.alignment, paragraph.space_after = align, Pt(size * 0.4)
        run = paragraph.add_run()
        run.text, run.font.size, run.font.bold = line, Pt(size), bold
        run.font.color.theme_color = colour
    return frame

def add_panel(slide, left, top, width, height, colour=Theme.TEXT_2):
    panel = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(left), Inches(top), Inches(width), Inches(height))
    panel.fill.solid()
    panel.fill.fore_color.theme_color = colour
    panel.line.fill.background()
    panel.shadow.inherit = False
    return panel

deck = start_deck()

opening = add_slide(deck, "A weekend by the sea for $456", "Say who's coming.")
opening.background.fill.solid()
opening.background.fill.fore_color.theme_color = Theme.TEXT_2
title = opening.shapes.title
title.left, title.top, title.width, title.height = Inches(0.7), Inches(2.6), Inches(9), Inches(1.6)
title.text_frame.paragraphs[0].runs[0].font.size = Pt(44)
title.text_frame.paragraphs[0].runs[0].font.color.theme_color = Theme.BACKGROUND_1
add_text(opening, "6 and 7 March", 0.7, 4.4, 9, 0.6, 22, colour=Theme.BACKGROUND_1)

costs = add_slide(deck, "Food is what we can still bring down", "The ferry price is fixed.")
data = CategoryChartData()
data.categories = ["Food", "Ferry", "Tent"]
data.add_series("Cost", (263.5, 192, 0))
chart = costs.shapes.add_chart(XL_CHART_TYPE.BAR_CLUSTERED, Inches(0.7), Inches(1.9), Inches(7.4), Inches(4.8), data).chart
chart.has_legend = chart.has_title = False
chart.value_axis.visible = chart.value_axis.has_major_gridlines = False
chart.category_axis.reverse_order = True
chart.category_axis.tick_labels.font.size = Pt(18)
bars = chart.plots[0]
bars.gap_width, bars.vary_by_categories, bars.has_data_labels = 60, False, True
bars.data_labels.font.size, bars.data_labels.number_format = Pt(18), '"$"0'
bars.data_labels.number_format_is_linked = False
bars.series[0].format.fill.solid()
bars.series[0].format.fill.fore_color.theme_color = Theme.ACCENT_1
add_text(costs, "$66", 8.9, 2.4, 3.7, 1.2, 66, True, Theme.ACCENT_1)
add_text(costs, "per person for food", 8.9, 3.7, 3.7, 0.8, 20)
deck.save("weekend.pptx")
```

- The title always goes in the slide's own title, so it shows in the outline and can be read out loud.
- Make charts and tables with add_chart and add_table, not as pictures, so they can be changed.
- Text doesn't shrink to fit, and the box you give it doesn't grow. Allow about 0.017 inches of height per point for each line.
- For a picture, keep its shape: give add_picture only a width or a height.
- Calibri, Cambria, Arial and Times New Roman take the same room here as in their PowerPoint.

# Changing one

Change words in the run that holds them, so they keep their look. Setting the text of a whole shape or paragraph loses it. When a sentence is cut into several runs, put the new words in the first and empty the others.

```python
from copy import deepcopy
from pptx import Presentation

linked = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"

def copy_slide(deck, slide):
    made = deck.slides.add_slide(slide.slide_layout)
    for shape in list(made.shapes):
        shape._element.getparent().remove(shape._element)
    links = {
        each.rId: made.part.relate_to(each.target_ref if each.is_external else each.target_part, each.reltype, each.is_external)
        for each in slide.part.rels.values()
        if not each.reltype.endswith(("/slideLayout", "/notesSlide"))
    }
    background = slide._element.cSld.find("{*}bg")
    if background is not None:
        made._element.cSld.insert(0, deepcopy(background))
    for shape in slide.shapes:
        made.shapes._spTree.append(deepcopy(shape._element))
    for each in made._element.iter():
        for key, value in each.attrib.items():
            if key.startswith(linked) and value in links:
                each.set(key, links[value])
    return made

def move_slide(deck, slide, to):
    order = deck.slides._sldIdLst
    item = next(each for each in order if each.id == slide.slide_id)
    order.remove(item)
    order.insert(to, item)

def remove_slide(deck, slide):
    order = deck.slides._sldIdLst
    item = next(each for each in order if each.id == slide.slide_id)
    deck.part.drop_rel(item.rId)
    order.remove(item)

deck = Presentation("weekend.pptx")
opening, costs = deck.slides
closing = copy_slide(deck, opening)
closing.shapes.title.text_frame.paragraphs[0].runs[0].text = "Shall we book it?"
move_slide(deck, closing, 1)
remove_slide(deck, costs)
deck.save("weekend-changed.pptx")
```

- A copied slide shares its charts with the first one, so make a new chart on the copy. To change a chart's numbers, use chart.replace_data.
- With a template, take the layout that fits, fill in its placeholders and remove the ones left empty. Remove its example slides.
- python-pptx doesn't open .ppt or .potx. Make a .pptx first with soffice --headless --convert-to pptx.

# Look before you send

Every time, also after a small change:

soffice --headless --convert-to pdf --outdir /tmp/look weekend.pptx

Then open /tmp/look/weekend.pdf with workspace__read and look at every slide. Look for words that run out of their box, over something else or off the slide, a title on two lines that touches what's under it, uneven gaps, words that are hard to read on their background, empty placeholders and slides that look the same. Expect to find something the first time. Looking means opening the PDF with workspace__read, which shows you the pages. Taking the text out of it doesn't show what's wrong. Fix what you find and look again.

# Send it

Keep the finished file in the working folder and send it with thread__send_files. A link or a path in your reply gives them nothing. Say in a line or two what's in it, not how you made it.
