#!/usr/bin/env python3
"""Generate docmelt's golden corpus from code.

Every file under corpus/files/ is written by this script, so the corpus holds
only synthetic content made for this project (no third-party documents).

Run it in a throwaway venv (test-only; nothing here ships with docmelt):

    uv venv .venv-ref
    uv pip install --python .venv-ref -r bench/requirements.txt
    .venv-ref/Scripts/python -X utf8 bench/make_corpus.py        # Windows
    .venv-ref/bin/python -X utf8 bench/make_corpus.py            # macOS/Linux

`--bench DIR` additionally writes large files for the speed/memory benchmark.
"""

from __future__ import annotations

import argparse
import io
import json
import os
import random
import shutil
import zipfile
from datetime import date, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "corpus" / "files"
FIXED = datetime(2026, 1, 15, 9, 30, 0)
ZIP_TIME = (2026, 1, 15, 9, 30, 0)


# ---------------------------------------------------------------- helpers

def normalize_zip(path: Path) -> None:
    """Rewrite a zip with fixed timestamps so regenerated files are stable."""
    with zipfile.ZipFile(path) as src:
        items = [(i, src.read(i.filename)) for i in src.infolist()]
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as dst:
        for info, data in items:
            new = zipfile.ZipInfo(info.filename, date_time=ZIP_TIME)
            new.compress_type = (
                zipfile.ZIP_STORED if info.filename == "mimetype" else zipfile.ZIP_DEFLATED
            )
            new.external_attr = 0o644 << 16
            dst.writestr(new, data)
    path.write_bytes(buf.getvalue())


def chart_png(width: int = 240, height: int = 120) -> bytes:
    from PIL import Image, ImageDraw

    img = Image.new("RGB", (width, height), (250, 250, 250))
    d = ImageDraw.Draw(img)
    for i, h in enumerate([40, 75, 55, 95]):
        x0 = 20 + i * 52
        d.rectangle([x0, height - 10 - h, x0 + 36, height - 10], fill=(40, 110, 180))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def write(path: Path, data: bytes | str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(data, str):
        path.write_text(data, encoding="utf-8", newline="\n")
    else:
        path.write_bytes(data)
    return path


# ---------------------------------------------------------------- DOCX

def _docx_core(doc) -> None:
    cp = doc.core_properties
    cp.author = "docmelt corpus"
    cp.created = FIXED
    cp.modified = FIXED
    cp.last_modified_by = "docmelt corpus"
    cp.revision = 1


def _add_hyperlink(paragraph, url: str, text: str) -> None:
    from docx.opc.constants import RELATIONSHIP_TYPE
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    r_id = paragraph.part.relate_to(url, RELATIONSHIP_TYPE.HYPERLINK, is_external=True)
    link = OxmlElement("w:hyperlink")
    link.set(qn("r:id"), r_id)
    run = OxmlElement("w:r")
    t = OxmlElement("w:t")
    t.text = text
    run.append(t)
    link.append(run)
    paragraph._p.append(link)


def make_docx_report(path: Path) -> None:
    from docx import Document
    from docx.enum.text import WD_BREAK
    from docx.shared import Inches

    doc = Document()
    _docx_core(doc)
    doc.add_paragraph("Quarterly Field Report", style="Title")
    doc.add_paragraph(
        "Prepared by the docmelt corpus generator. Every word in this file is synthetic test data."
    )
    doc.add_heading("Summary", level=1)
    p = doc.add_paragraph("Total ")
    p.add_run("revenue").bold = True
    p.add_run(" stayed ")
    p.add_run("steady").italic = True
    p.add_run(" and the ")
    p.add_run("important").underline = True
    p.add_run(" metric field_id rose by 5 * 3 percent.")

    doc.add_heading("Highlights", level=2)
    doc.add_paragraph("Shipped the new ingestion pipeline", style="List Bullet")
    doc.add_paragraph("Closed 42 support tickets", style="List Bullet")
    doc.add_paragraph("Email triage now under 4 hours", style="List Bullet 2")
    doc.add_paragraph("Chat triage now under 1 hour", style="List Bullet 2")
    doc.add_paragraph("Hired two field engineers", style="List Bullet")
    doc.add_paragraph("Collect sensor logs", style="List Number")
    doc.add_paragraph("Clean the readings", style="List Number")
    doc.add_paragraph("Publish the dashboard", style="List Number")

    doc.add_heading("Regional numbers", level=2)
    table = doc.add_table(rows=1, cols=3)
    table.style = "Table Grid"
    hdr = table.rows[0].cells
    hdr[0].text, hdr[1].text, hdr[2].text = "Region", "Units", "Change"
    for region, units, change in [
        ("North", "1,204", "+4.2%"),
        ("South", "987", "-1.3%"),
        ("East", "1,530", "+7.9%"),
        ("West", "1,112", "+0.4%"),
    ]:
        row = table.add_row().cells
        row[0].text, row[1].text, row[2].text = region, units, change

    p = doc.add_paragraph("See the project page at ")
    _add_hyperlink(p, "https://example.com/docmelt/report?id=7", "example.com/docmelt")
    p.add_run(" for the raw data.")

    doc.add_heading("Field notes", level=3)
    p = doc.add_paragraph("First line of the note.")
    p.runs[0].add_break(WD_BREAK.LINE)
    p.add_run("Second line after a manual line break.")
    doc.add_paragraph(
        "Measure twice, convert once.", style="Quote"
    )
    doc.add_paragraph("Unicode check: Café, naïve, Zürich, 東京, Москва, “curly quotes” — and an em dash.")

    pic_par = doc.add_paragraph()
    run = pic_par.add_run()
    shape = run.add_picture(io.BytesIO(chart_png()), width=Inches(2.5))
    shape._inline.docPr.set("descr", "Bar chart of units by region")

    doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
    doc.add_heading("Appendix", level=1)
    doc.add_paragraph(
        "The appendix repeats the method: readings are averaged per hour, outliers beyond "
        "three standard deviations are dropped, and the result is rounded to one decimal."
    )
    doc.save(path)
    normalize_zip(path)


def make_docx_letter(path: Path) -> None:
    from docx import Document

    doc = Document()
    _docx_core(doc)
    doc.add_paragraph("Dear reader,")
    doc.add_paragraph(
        "This letter checks run formatting that converters often lose. The next words are "
        "formatted in different ways."
    )
    p = doc.add_paragraph("Struck: ")
    p.add_run("old price").font.strike = True
    p.add_run(", double struck: ")
    p.add_run("older price").font.double_strike = True
    p.add_run(", superscript: E = mc")
    p.add_run("2").font.superscript = True
    p.add_run(", subscript: H")
    p.add_run("2").font.subscript = True
    p.add_run("O.")
    doc.add_paragraph("Tab\tseparated\tvalues stay on one line.")
    doc.add_heading("Two by two", level=4)
    t = doc.add_table(rows=2, cols=2)
    t.cell(0, 0).text = "left top"
    t.cell(0, 1).text = "right top"
    t.cell(1, 0).text = "left bottom"
    t.cell(1, 1).text = "right bottom"
    doc.add_paragraph("Kind regards,")
    doc.add_paragraph("The corpus generator")
    doc.save(path)
    normalize_zip(path)


def make_docx_math(path: Path) -> None:
    from docx import Document
    from lxml import etree

    doc = Document()
    _docx_core(doc)
    doc.add_paragraph("The quadratic formula follows.")
    m = "http://schemas.openxmlformats.org/officeDocument/2006/math"
    w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    ctrl = '<m:ctrlPr><w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr></m:ctrlPr>'
    def run(t: str) -> str:
        return f'<m:r><w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr><m:t>{t}</m:t></m:r>'
    omml = (
        f'<w:p xmlns:w="{w}" xmlns:m="{m}"><m:oMathPara><m:oMath>'
        + run("x=")
        + f"<m:f><m:fPr>{ctrl}</m:fPr><m:num>" + run("-b±")
        + f'<m:rad><m:radPr><m:degHide m:val="1"/>{ctrl}</m:radPr><m:deg/><m:e>'
        + f"<m:sSup><m:sSupPr>{ctrl}</m:sSupPr><m:e>" + run("b") + "</m:e><m:sup>" + run("2") + "</m:sup></m:sSup>"
        + run("-4ac") + "</m:e></m:rad></m:num>"
        + "<m:den>" + run("2a") + "</m:den></m:f>"
        + "</m:oMath></m:oMathPara></w:p>"
    )
    doc.element.body.insert(1, etree.fromstring(omml))
    doc.add_paragraph("Inline math is common in technical reports.")
    doc.save(path)
    normalize_zip(path)


# ---------------------------------------------------------------- PPTX

def make_pptx(path: Path, n_extra: int = 0) -> None:
    from pptx import Presentation
    from pptx.chart.data import CategoryChartData
    from pptx.enum.chart import XL_CHART_TYPE
    from pptx.util import Inches, Pt

    prs = Presentation()
    cp = prs.core_properties
    cp.author = "docmelt corpus"
    cp.created = FIXED
    cp.modified = FIXED
    cp.revision = 1

    s = prs.slides.add_slide(prs.slide_layouts[0])
    s.shapes.title.text = "docmelt corpus deck"
    s.placeholders[1].text = "Synthetic slides for parity tests"

    s = prs.slides.add_slide(prs.slide_layouts[1])
    s.shapes.title.text = "Why one executable"
    body = s.placeholders[1].text_frame
    body.text = "No Python runtime to install"
    for text, level in [
        ("Works offline", 0),
        ("Same output on Windows, Linux and macOS", 1),
        ("Easy to pin in CI", 0),
    ]:
        para = body.add_paragraph()
        para.text = text
        para.level = level
    s.notes_slide.notes_text_frame.text = "Speaker note: mention the parity suite."

    s = prs.slides.add_slide(prs.slide_layouts[5])
    s.shapes.title.text = "Release checklist"
    rows, cols = 4, 3
    tbl = s.shapes.add_table(rows, cols, Inches(0.5), Inches(1.8), Inches(9), Inches(2)).table
    data = [
        ["Step", "Owner", "Status"],
        ["Build binaries", "ci_bot", "done"],
        ["Run parity", "maintainer", "done"],
        ["Write notes", "maintainer", "open"],
    ]
    for r in range(rows):
        for c in range(cols):
            tbl.cell(r, c).text = data[r][c]

    s = prs.slides.add_slide(prs.slide_layouts[5])
    s.shapes.title.text = "Units per quarter"
    cd = CategoryChartData()
    cd.categories = ["Q1", "Q2", "Q3", "Q4"]
    cd.add_series("North", (120, 135, 150, 160))
    cd.add_series("South", (90, 95.5, 100, 98))
    gf = s.shapes.add_chart(
        XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(1), Inches(1.6), Inches(8), Inches(4.5), cd
    )
    gf.chart.has_title = True
    gf.chart.chart_title.text_frame.text = "Units sold"

    s = prs.slides.add_slide(prs.slide_layouts[6])
    tb = s.shapes.add_textbox(Inches(0.5), Inches(0.4), Inches(9), Inches(1))
    tb.text_frame.text = "Blank layout with a text box\vand a manual line break"
    pic = s.shapes.add_picture(io.BytesIO(chart_png()), Inches(1), Inches(2), Inches(4))
    pic._element.nvPicPr.cNvPr.set("descr", "Column chart image")
    note = s.shapes.add_textbox(Inches(5.5), Inches(2), Inches(4), Inches(1))
    note.text_frame.text = "Text to the right of the picture"

    s = prs.slides.add_slide(prs.slide_layouts[6])
    grp = s.shapes.add_group_shape()
    a = grp.shapes.add_textbox(Inches(1), Inches(1), Inches(3), Inches(1))
    a.text_frame.text = "Grouped box one"
    b = grp.shapes.add_textbox(Inches(1), Inches(2.5), Inches(3), Inches(1))
    b.text_frame.text = "Grouped box two"
    for p in a.text_frame.paragraphs + b.text_frame.paragraphs:
        for r in p.runs:
            r.font.size = Pt(20)

    rng = random.Random(7)
    words = _WORDS
    for i in range(n_extra):
        s = prs.slides.add_slide(prs.slide_layouts[1])
        s.shapes.title.text = f"Section {i + 1}"
        tf = s.placeholders[1].text_frame
        tf.text = " ".join(rng.choice(words) for _ in range(12))
        for _ in range(5):
            tf.add_paragraph().text = " ".join(rng.choice(words) for _ in range(10))
    prs.save(path)
    normalize_zip(path)


# ---------------------------------------------------------------- XLSX

def make_xlsx(path: Path) -> None:
    from openpyxl import Workbook

    wb = Workbook()
    wb.properties.creator = "docmelt corpus"
    wb.properties.created = FIXED
    wb.properties.modified = FIXED
    ws = wb.active
    ws.title = "Sales"
    ws.append(["Region", "Product", "Units", "Price", "Order date", "Shipped", "Note"])
    rows = [
        ["North", "Widget", 120, 2.5, date(2026, 1, 15), True, "first_order"],
        ["South", "Gadget", 75, 10.25, date(2026, 2, 3), False, "pipe | inside"],
        ["East", "Widget", 210, 2.5, date(2026, 2, 28), True, None],
        ["West", "Sprocket", 42, 7.0, date(2026, 3, 9), True, "rush"],
        ["North", "Gadget", 18, 10.25, date(2026, 3, 30), False, "back-order"],
    ]
    for r in rows:
        ws.append(r)
    for row in ws.iter_rows(min_row=2, min_col=5, max_col=5):
        for c in row:
            c.number_format = "yyyy-mm-dd"

    ws2 = wb.create_sheet("Notes")
    ws2.append(["Topic", "Detail"])
    ws2.append(["Source", "Synthetic data from the docmelt corpus generator"])
    ws2.append(["Units", "Pieces shipped per order"])

    ws3 = wb.create_sheet("Résumé 2026")
    ws3.append(["Metric", "Value"])
    ws3.append(["Conversion rate", 0.125])
    ws3.append(["Orders", 465])
    ws3.append(["Average price", 6.5])
    ws3["B2"].number_format = "0.0%"
    wb.save(path)
    normalize_zip(path)


# ---------------------------------------------------------------- PDF

def make_pdf_paper(path: Path, pages_of_filler: int = 0) -> None:
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import ListFlowable, ListItem, PageBreak, Paragraph, SimpleDocTemplate, Spacer

    styles = getSampleStyleSheet()
    doc = SimpleDocTemplate(
        str(path), pagesize=A4, title="A Small Study of Document Conversion",
        author="docmelt corpus", invariant=1,
    )
    story = [
        Paragraph("A Small Study of Document Conversion", styles["Title"]),
        Paragraph("Abstract", styles["Heading2"]),
        Paragraph(
            "We convert office documents into plain Markdown so that language models can read "
            "them. This synthetic paper exists only to test text extraction from a PDF text layer.",
            styles["BodyText"],
        ),
        Paragraph("1. Introduction", styles["Heading2"]),
        Paragraph(
            "Agents often receive binary files. Reading the raw bytes wastes context and returns "
            "nothing useful, while a converted Markdown file keeps headings, lists and tables.",
            styles["BodyText"],
        ),
        Spacer(1, 6),
        ListFlowable(
            [
                ListItem(Paragraph("headings become lines that start with a hash", styles["BodyText"])),
                ListItem(Paragraph("tables become pipe tables", styles["BodyText"])),
                ListItem(Paragraph("images keep their alternative text", styles["BodyText"])),
            ],
            bulletType="bullet",
        ),
        PageBreak(),
        Paragraph("2. Method", styles["Heading2"]),
        Paragraph(
            "Each file in the corpus was generated by a script. We ran two converters on the same "
            "files and compared normalized word sequences.",
            styles["BodyText"],
        ),
        Paragraph("3. Results", styles["Heading2"]),
        Paragraph(
            "Both converters recovered the text layer. Line breaks differ where the layout engines "
            "group words into lines differently.",
            styles["BodyText"],
        ),
    ]
    rng = random.Random(11)
    for i in range(pages_of_filler):
        story.append(PageBreak())
        story.append(Paragraph(f"Filler section {i + 1}", styles["Heading2"]))
        for _ in range(9):
            story.append(Paragraph(" ".join(rng.choice(_WORDS) for _ in range(70)), styles["BodyText"]))
    doc.build(story)


def make_pdf_invoice(path: Path) -> None:
    from reportlab.lib.pagesizes import letter
    from reportlab.pdfgen import canvas

    c = canvas.Canvas(str(path), pagesize=letter, invariant=1)
    c.setTitle("Invoice 2026-001")
    c.setFont("Helvetica-Bold", 16)
    c.drawString(72, 720, "Invoice 2026-001")
    c.setFont("Helvetica", 10)
    c.drawString(72, 700, "Billed to: Example Workshop Ltd, 12 Sample Street, Testville")
    c.drawString(72, 686, "Issued: 2026-01-15    Due: 2026-02-14")
    cols = [72, 260, 340, 430]
    y = 650
    c.setFont("Helvetica-Bold", 10)
    for x, h in zip(cols, ["Item", "Quantity", "Unit price", "Amount"]):
        c.drawString(x, y, h)
    c.setFont("Helvetica", 10)
    lines = [
        ("Sensor kit", "4", "120.00", "480.00"),
        ("Mounting bracket", "10", "8.50", "85.00"),
        ("Calibration service", "1", "200.00", "200.00"),
        ("Shipping", "1", "35.00", "35.00"),
        ("Extended warranty", "2", "49.00", "98.00"),
    ]
    for row in lines:
        y -= 18
        for x, v in zip(cols, row):
            c.drawString(x, y, v)
    y -= 28
    c.setFont("Helvetica-Bold", 10)
    c.drawString(340, y, "Total")
    c.drawString(430, y, "898.00")
    c.setFont("Helvetica", 9)
    c.drawString(72, 120, "Payment terms: 30 days. This invoice is synthetic test data.")
    c.showPage()
    c.save()


# ---------------------------------------------------------------- HTML, text formats

ARTICLE_HTML = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Field Guide to Converting Documents</title>
  <style>body { font-family: sans-serif; } .hidden { display: none; }</style>
  <script>window.analytics = function () { return "this script must not appear"; };</script>
</head>
<body>
  <nav><a href="/">Home</a> | <a href="/guides/">Guides</a></nav>
  <main>
    <article>
      <h1>Field Guide to Converting Documents</h1>
      <p class="lead">A short, <strong>synthetic</strong> article with <em>inline formatting</em>,
      <code>inline_code()</code> and a <a href="https://example.com/docs/start?ref=guide#top" title="Start here">link with a title</a>.</p>
      <h2>Why Markdown</h2>
      <p>Markdown keeps structure: headings, lists &amp; tables survive, while layout noise does not.
      Snake_case_words and 2 * 3 = 6 need escaping.</p>
      <ul>
        <li>Plain text that models read well</li>
        <li>Diff-friendly
          <ul>
            <li>Line based</li>
            <li>Small</li>
          </ul>
        </li>
        <li>Portable</li>
      </ul>
      <ol start="3">
        <li>Third step first</li>
        <li>Fourth step</li>
      </ol>
      <h3>A table</h3>
      <table>
        <thead><tr><th>Format</th><th>Extension</th><th>Notes</th></tr></thead>
        <tbody>
          <tr><td>Word</td><td>.docx</td><td>headings, lists, tables</td></tr>
          <tr><td>Excel</td><td>.xlsx</td><td>one table per sheet</td></tr>
          <tr><td>PDF</td><td>.pdf</td><td>text layer only</td></tr>
        </tbody>
      </table>
      <h3>Code</h3>
      <pre><code>docmelt report.docx -o report.md
docmelt ./inbox -o ./converted</code></pre>
      <blockquote><p>Convert once, read many times.</p></blockquote>
      <p>Line one<br>Line two after a break.</p>
      <p><img src="/img/diagram.png" alt="Pipeline diagram"> An inline image above.</p>
      <p><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" alt="tiny"> Data URI image.</p>
      <p>Links: <a href="mailto:someone@example.com">mail us</a>, <a href="javascript:void(0)">script link</a>,
      <a href="relative/page.html">relative page</a>, <a href="https://example.com/a b/(c)">spaces and parens</a>,
      and <a href="https://example.com/auto">https://example.com/auto</a>.</p>
      <p><input type="checkbox" checked> Done item <input type="checkbox"> Open item</p>
      <dl><dt>Term</dt><dd>Definition of the term.</dd></dl>
      <p>Entities: &lt;tag&gt; &copy; 2026 &mdash; caf&eacute;.</p>
      <hr>
      <p><del>Deleted</del>, <s>struck</s>, <u>underlined</u>, <b>bold</b> and <i>italic</i>.</p>
    </article>
  </main>
  <footer><p>Footer text &middot; synthetic</p></footer>
</body>
</html>
"""

PEOPLE_CSV = (
    "id,name,city,score,comment\r\n"
    '1,Ana Souza,São Paulo,91.5,"likes ""quoted"" text"\r\n'
    "2,Björn Ek,Malmö,78,plain\r\n"
    '3,Chen Wei,上海,88,"comma, inside"\r\n'
    '4,Dana Levi,Haifa,95,"pipe | inside"\r\n'
    '5,Eve Smith,Leeds,,"two\nlines"\r\n'
)

METRICS_TSV = "date\tvisits\tsignups\trate\n2026-01-01\t1200\t36\t0.030\n2026-01-02\t1350\t41\t0.030\n2026-01-03\t980\t22\t0.022\n"

CONFIG_JSON = {
    "name": "docmelt-corpus",
    "version": 1,
    "formats": ["docx", "pptx", "xlsx", "pdf"],
    "limits": {"max_mb": 100, "zip_depth": 3},
    "enabled": True,
    "owner": None,
}

EVENTS_JSONL = (
    '{"ts": "2026-01-15T09:30:00Z", "event": "convert", "format": "docx"}\n'
    '{"ts": "2026-01-15T09:31:10Z", "event": "convert", "format": "pdf"}\n'
)

FEED_RSS = """<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>docmelt corpus news</title>
    <link>https://example.com/news</link>
    <description>Synthetic feed used to test RSS conversion.</description>
    <item>
      <title>Parity suite published</title>
      <link>https://example.com/news/parity</link>
      <pubDate>Thu, 15 Jan 2026 09:30:00 GMT</pubDate>
      <description>&lt;p&gt;The suite compares &lt;strong&gt;normalized text&lt;/strong&gt; per format.&lt;/p&gt;</description>
    </item>
    <item>
      <title>Binaries for three platforms</title>
      <link>https://example.com/news/binaries</link>
      <pubDate>Fri, 16 Jan 2026 10:00:00 GMT</pubDate>
      <description><![CDATA[<p>Windows, Linux and macOS builds are attached to each release.</p>]]></description>
    </item>
  </channel>
</rss>
"""

FEED_ATOM = """<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>docmelt corpus changelog</title>
  <subtitle>Synthetic Atom feed</subtitle>
  <id>urn:uuid:00000000-0000-4000-8000-000000000001</id>
  <updated>2026-01-16T10:00:00Z</updated>
  <entry>
    <title>Version 0.1.0</title>
    <id>urn:uuid:00000000-0000-4000-8000-000000000002</id>
    <updated>2026-01-16T10:00:00Z</updated>
    <summary type="html">&lt;p&gt;First release with &lt;em&gt;eleven&lt;/em&gt; input formats.&lt;/p&gt;</summary>
  </entry>
  <entry>
    <title>Corpus added</title>
    <id>urn:uuid:00000000-0000-4000-8000-000000000003</id>
    <updated>2026-01-15T09:30:00Z</updated>
    <summary>Plain text summary of the corpus entry.</summary>
  </entry>
</feed>
"""

CATALOG_XML = """<?xml version="1.0" encoding="UTF-8"?>
<catalog>
  <part id="p-100">
    <name>Sensor kit</name>
    <price currency="EUR">120.00</price>
  </part>
  <part id="p-200">
    <name>Mounting bracket</name>
    <price currency="EUR">8.50</price>
  </part>
</catalog>
"""

NOTES_TXT = """Plain text notes
================

These notes are synthetic. They check that plain text passes through unchanged,
including Unicode such as Ελληνικά, עברית and 日本語.

- a list-like line
- another line
"""

README_MD = """# Corpus readme

This **Markdown** file should pass through *unchanged*.

| a | b |
|---|---|
| 1 | 2 |
"""


def make_ipynb(path: Path) -> None:
    nb = {
        "cells": [
            {"cell_type": "markdown", "metadata": {}, "source": ["# Sales analysis\n", "\n", "A synthetic notebook with **three** cell types."]},
            {
                "cell_type": "code",
                "execution_count": 1,
                "metadata": {},
                "outputs": [{"name": "stdout", "output_type": "stream", "text": ["465\n"]}],
                "source": ["orders = [120, 75, 210, 42, 18]\n", "print(sum(orders))"],
            },
            {"cell_type": "markdown", "metadata": {}, "source": ["## Next steps\n", "\n", "- plot the series\n", "- share the notebook"]},
            {"cell_type": "raw", "metadata": {}, "source": ["raw cell: passed through as-is"]},
        ],
        "metadata": {
            "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
            "language_info": {"name": "python"},
        },
        "nbformat": 4,
        "nbformat_minor": 5,
    }
    write(path, json.dumps(nb, indent=1, ensure_ascii=False) + "\n")


# ---------------------------------------------------------------- EPUB

def make_epub(path: Path, n_chapters: int = 2) -> None:
    rng = random.Random(5)
    chapters = []
    for i in range(1, n_chapters + 1):
        if i == 1:
            body = (
                "<h1>Chapter 1: The Inbox</h1>"
                "<p>Every morning the inbox filled with <em>binary</em> files.</p>"
                "<p>Some were slides, some were spreadsheets, and one was a scanned receipt.</p>"
            )
        elif i == 2:
            body = (
                "<h1>Chapter 2: The Converter</h1>"
                "<p>A single executable turned each file into <strong>Markdown</strong>.</p>"
                "<ul><li>No installer</li><li>No runtime</li></ul>"
            )
        else:
            body = f"<h1>Chapter {i}</h1>" + "".join(
                "<p>" + " ".join(rng.choice(_WORDS) for _ in range(60)) + "</p>" for _ in range(25)
            )
        chapters.append(
            '<?xml version="1.0" encoding="utf-8"?>\n'
            '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter</title></head>'
            f"<body>{body}</body></html>\n"
        )
    manifest = "\n".join(
        f'    <item id="ch{i}" href="text/chapter{i}.xhtml" media-type="application/xhtml+xml"/>'
        for i in range(1, n_chapters + 1)
    )
    spine = "\n".join(f'    <itemref idref="ch{i}"/>' for i in range(1, n_chapters + 1))
    opf = f"""<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:00000000-0000-4000-8000-0000000000aa</dc:identifier>
    <dc:title>The Converter's Tale</dc:title>
    <dc:creator>A. Writer</dc:creator>
    <dc:creator>B. Editor</dc:creator>
    <dc:language>en</dc:language>
    <dc:publisher>docmelt corpus press</dc:publisher>
    <dc:date>2026-01-15</dc:date>
    <dc:description>A two-chapter synthetic book for conversion tests.</dc:description>
    <meta property="dcterms:modified">2026-01-15T09:30:00Z</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
{manifest}
  </manifest>
  <spine>
{spine}
  </spine>
</package>
"""
    nav = (
        '<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml" '
        'xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body>'
        '<nav epub:type="toc"><ol><li><a href="text/chapter1.xhtml">Chapter 1</a></li></ol></nav></body></html>\n'
    )
    container = (
        '<?xml version="1.0"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
        '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>'
        "</rootfiles></container>\n"
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w") as z:
        def put(name: str, data: str) -> None:
            info = zipfile.ZipInfo(name, date_time=ZIP_TIME)
            info.compress_type = zipfile.ZIP_STORED if name == "mimetype" else zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            z.writestr(info, data.encode("utf-8"))

        put("mimetype", "application/epub+zip")
        put("META-INF/container.xml", container)
        put("OEBPS/content.opf", opf)
        put("OEBPS/nav.xhtml", nav)
        for i, ch in enumerate(chapters, 1):
            put(f"OEBPS/text/chapter{i}.xhtml", ch)


# ---------------------------------------------------------------- images

def make_jpeg(path: Path) -> None:
    from PIL import Image

    img = Image.new("RGB", (320, 200), (200, 220, 240))
    exif = Image.Exif()
    exif[0x010F] = "DocmeltCam"          # Make
    exif[0x0110] = "Corpus One"          # Model
    exif[0x013B] = "Corpus Photographer"  # Artist
    exif[0x010E] = "Synthetic sky gradient"  # ImageDescription
    exif[0x8298] = "Public domain test image"  # Copyright
    exif[0x0132] = "2026:01:15 09:30:00"  # DateTime
    sub = exif.get_ifd(0x8769)
    sub[0x9003] = "2026:01:15 09:30:00"  # DateTimeOriginal
    sub[0x9004] = "2026:01:15 09:30:00"  # DateTimeDigitized (CreateDate)
    gps = exif.get_ifd(0x8825)
    gps[1] = "N"
    gps[2] = (48.0, 51.0, 29.6)
    gps[3] = "E"
    gps[4] = (2.0, 17.0, 40.2)
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, "JPEG", quality=80, exif=exif.tobytes())


def make_png(path: Path) -> None:
    from PIL import Image
    from PIL.PngImagePlugin import PngInfo

    img = Image.open(io.BytesIO(chart_png(300, 160)))
    info = PngInfo()
    info.add_text("Title", "Units by region")
    info.add_text("Author", "docmelt corpus")
    info.add_itxt("Description", "Four bars, synthetic data")
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, "PNG", pnginfo=info)


# ---------------------------------------------------------------- ZIP

def make_zip(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    inner = io.BytesIO()
    with zipfile.ZipFile(inner, "w") as z:
        info = zipfile.ZipInfo("hello.txt", date_time=ZIP_TIME)
        info.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(info, "Hello from a nested archive.\n")
    with zipfile.ZipFile(path, "w") as z:
        def put(name: str, data: bytes) -> None:
            info = zipfile.ZipInfo(name, date_time=ZIP_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            z.writestr(info, data)

        put("readme.txt", b"This archive bundles a few corpus files.\n")
        put("data/people.csv", PEOPLE_CSV.encode("utf-8"))
        put("docs/letter.docx", (OUT / "docx" / "letter.docx").read_bytes())
        put("web/article.html", ARTICLE_HTML.encode("utf-8"))
        put("archive/nested.zip", inner.getvalue())
        put("bin/blob.dat", bytes(range(256)))


# ---------------------------------------------------------------- harder cases

def make_docx_complex(path: Path) -> None:
    from docx import Document
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    doc = Document()
    _docx_core(doc)
    doc.sections[0].header.paragraphs[0].text = "Header text that converters usually skip"
    doc.add_heading("Maintenance log", level=1)
    p = doc.add_paragraph()
    r = p.add_run("Bold and italic together")
    r.bold = True
    r.italic = True
    p.add_run(" next to plain words, then ")
    r = p.add_run("monospace_code")
    r.font.name = "Courier New"
    p.add_run(".")

    doc.add_heading("Merged and nested tables", level=2)
    t = doc.add_table(rows=3, cols=3)
    t.style = "Table Grid"
    t.cell(0, 0).merge(t.cell(0, 2)).text = "Quarter summary (merged across three columns)"
    for c, v in enumerate(["Item", "Count", "Owner"]):
        t.cell(1, c).text = v
    for c, v in enumerate(["Valves", "12", "night_shift"]):
        t.cell(2, c).text = v
    hdr = t.rows[0]._tr
    trPr = hdr.get_or_add_trPr()
    th = OxmlElement("w:tblHeader")
    th.set(qn("w:val"), "true")
    trPr.append(th)

    outer = doc.add_table(rows=1, cols=2)
    outer.style = "Table Grid"
    outer.cell(0, 0).text = "Outer cell with a nested table:"
    inner = outer.cell(0, 1).add_table(rows=2, cols=2)
    inner.cell(0, 0).text = "inner a"
    inner.cell(0, 1).text = "inner b"
    inner.cell(1, 0).text = "inner c"
    inner.cell(1, 1).text = "inner d"

    doc.add_heading("Deeper lists", level=2)
    doc.add_paragraph("Inspect pumps", style="List Number")
    doc.add_paragraph("Check seals", style="List Number 2")
    doc.add_paragraph("Log pressure", style="List Number 2")
    doc.add_paragraph("Replace filters", style="List Number")
    doc.add_paragraph("Cartridge type B", style="List Bullet 3")

    doc.add_heading("Picture without alt text", level=2)
    doc.add_paragraph().add_run().add_picture(io.BytesIO(chart_png(120, 60)))
    doc.add_paragraph("Closing paragraph with a tab\tand trailing spaces   ")
    doc.save(path)
    normalize_zip(path)


def make_pptx_layouts(path: Path) -> None:
    from pptx import Presentation
    from pptx.chart.data import CategoryChartData
    from pptx.enum.chart import XL_CHART_TYPE
    from pptx.util import Inches

    prs = Presentation()
    cp = prs.core_properties
    cp.created = FIXED
    cp.modified = FIXED
    cp.author = "docmelt corpus"
    cp.revision = 1

    s = prs.slides.add_slide(prs.slide_layouts[1])
    # Shapes added in an order that differs from their position on the slide.
    s.placeholders[1].text_frame.text = "Body text added before the title"
    s.shapes.title.text = "Ordering by position"
    banner = s.shapes.add_textbox(Inches(0.2), Inches(0.05), Inches(6), Inches(0.4))
    banner.text_frame.text = "Banner above the title"
    footer = s.shapes.add_textbox(Inches(0.5), Inches(6.8), Inches(6), Inches(0.4))
    footer.text_frame.text = "Footer note at the bottom"

    s = prs.slides.add_slide(prs.slide_layouts[3])
    s.shapes.title.text = "Two columns"
    s.placeholders[1].text_frame.text = "Left column point"
    s.placeholders[2].text_frame.text = "Right column point"
    notes = s.notes_slide.notes_text_frame
    notes.text = "First note paragraph."
    notes.add_paragraph().text = "Second note paragraph."

    s = prs.slides.add_slide(prs.slide_layouts[5])
    s.shapes.title.text = "Merged table cells"
    tbl = s.shapes.add_table(3, 3, Inches(0.5), Inches(1.8), Inches(9), Inches(1.5)).table
    tbl.cell(0, 0).merge(tbl.cell(0, 1))
    tbl.cell(0, 0).text = "Merged header"
    tbl.cell(0, 2).text = "Status"
    for r, row in enumerate([["a_1", "b|2", "ok"], ["c", "d", "late"]], start=1):
        for c, v in enumerate(row):
            tbl.cell(r, c).text = v

    s = prs.slides.add_slide(prs.slide_layouts[5])
    s.shapes.title.text = "Trend"
    cd = CategoryChartData()
    cd.categories = ["Jan", "Feb", "Mar"]
    cd.add_series("Alpha", (1.5, 2.25, 3))
    cd.add_series("Beta", (10, 20, 30))
    cd.add_series("Gamma", (0.1, 0.2, 0.3))
    s.shapes.add_chart(XL_CHART_TYPE.LINE, Inches(1), Inches(1.6), Inches(8), Inches(4.5), cd)
    prs.save(path)
    normalize_zip(path)


def make_xlsx_numbers(path: Path) -> None:
    from openpyxl import Workbook

    wb = Workbook()
    wb.properties.creator = "docmelt corpus"
    wb.properties.created = FIXED
    wb.properties.modified = FIXED
    ws = wb.active
    ws.title = "Numbers"
    ws.append(["label", "big", "signed", "share", "stamp", "count", "mixed"])
    ws.append(["a", 12345678.5, -3, 0.25, datetime(2026, 1, 15, 9, 30), 4, "text"])
    ws.append(["b", 98765432.25, 7.5, 0.5, datetime(2026, 1, 16, 18, 0), None, 12])
    ws.append(["c", 1500000.0, -0.125, 1.0, datetime(2026, 1, 17, 0, 0), 9, 3.5])
    for row in ws.iter_rows(min_row=2, min_col=4, max_col=4):
        for c in row:
            c.number_format = "0%"
    for row in ws.iter_rows(min_row=2, min_col=5, max_col=5):
        for c in row:
            c.number_format = "yyyy-mm-dd hh:mm"
    ws2 = wb.create_sheet("Offset")
    ws2["B3"] = "starts at B3"
    ws2["C3"] = "second"
    ws2["B4"] = 1
    ws2["C4"] = 2
    ws3 = wb.create_sheet("Hidden")
    ws3.append(["secret", "value"])
    ws3.append(["kept", 1])
    ws3.sheet_state = "hidden"
    ws4 = wb.create_sheet("Merged")
    ws4.append(["Region summary", None, None])
    ws4.append(["north", "south", "east"])
    ws4.append([1, 2, 3])
    ws4.merge_cells("A1:C1")
    wb.save(path)
    normalize_zip(path)


def make_pdf_columns(path: Path) -> None:
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import BaseDocTemplate, Frame, PageTemplate, Paragraph

    styles = getSampleStyleSheet()
    w, h = A4
    margin, gap = 50, 20
    col_w = (w - 2 * margin - gap) / 2
    frames = [
        Frame(margin, margin, col_w, h - 2 * margin, id="left"),
        Frame(margin + col_w + gap, margin, col_w, h - 2 * margin, id="right"),
    ]
    doc = BaseDocTemplate(str(path), pagesize=A4, title="Two column field notes", author="docmelt corpus", invariant=1)
    doc.addPageTemplates([PageTemplate(id="two", frames=frames)])
    rng = random.Random(3)
    story = [Paragraph("Two column field notes", styles["Title"])]
    for i in range(1, 9):
        story.append(Paragraph(f"Section {i}", styles["Heading2"]))
        for _ in range(3):
            story.append(Paragraph(" ".join(rng.choice(_WORDS) for _ in range(45)) + ".", styles["BodyText"]))
    doc.build(story)


COMPLEX_HTML = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Complex markup</title></head>
<body>
<header><h1>Release notes <small>v2</small></h1></header>
<blockquote><p>Outer quote</p><blockquote><p>Inner quote</p></blockquote></blockquote>
<table>
  <caption>Build matrix</caption>
  <tr><th colspan="2">Platform</th><th>Status</th></tr>
  <tr><td>windows</td><td>x64</td><td>pass<br>(cached)</td></tr>
  <tr><td>linux</td><td>arm64</td><td><a href="https://example.com/logs/1">log</a></td></tr>
</table>
<pre><code class="language-python">def melt(doc):
    return doc.to_markdown()
</code></pre>
<p>H<sub>2</sub>O and E=mc<sup>2</sup>; press <kbd>Ctrl</kbd>+<kbd>C</kbd>; <abbr title="Markdown">MD</abbr>;
<q>quoted</q>; <span style="color:red">styled span</span>.</p>
<ol>
  <li>first
    <ul><li>bullet under first</li><li>another</li></ul>
  </li>
  <li>second
    <ol><li>nested one</li><li>nested two</li></ol>
  </li>
</ol>
<figure><img src="chart.png" alt="Chart"><figcaption>Figure 1: a chart</figcaption></figure>
<p><a href="https://example.com/docs"><img src="icon.png" alt="docs icon"></a> linked image.</p>
<!-- an HTML comment that must disappear -->
<form><label>Name <input type="text" value="x"></label><select><option>One</option></select></form>
<p>Trailing &amp; entities &hellip; &euro;100</p>
</body></html>
"""


# ---------------------------------------------------------------- bench files

_WORDS = (
    "data model agent token layer table chart slide sheet page index query vector cache "
    "result value field column report source output format parser stream buffer schema "
    "review signal metric budget window prompt answer context memory runtime binary"
).split()


def make_bench(dest: Path) -> None:
    from docx import Document
    from openpyxl import Workbook

    dest.mkdir(parents=True, exist_ok=True)
    rng = random.Random(42)

    doc = Document()
    _docx_core(doc)
    for sec in range(40):
        doc.add_heading(f"Section {sec + 1}", level=1)
        for _ in range(12):
            doc.add_paragraph(" ".join(rng.choice(_WORDS) for _ in range(60)))
        t = doc.add_table(rows=1, cols=4)
        for c, h in enumerate(["Key", "Alpha", "Beta", "Gamma"]):
            t.rows[0].cells[c].text = h
        for r in range(12):
            cells = t.add_row().cells
            cells[0].text = f"row_{r}"
            for c in range(1, 4):
                cells[c].text = str(rng.randint(0, 9999))
    doc.save(dest / "big.docx")

    wb = Workbook()
    ws = wb.active
    ws.title = "Data"
    ws.append(["id", "name", "group", "x", "y", "z", "flag", "label"])
    for i in range(20000):
        ws.append([
            i, f"item_{i}", rng.choice(["a", "b", "c"]), rng.random(), rng.randint(0, 1000),
            round(rng.uniform(-5, 5), 3), rng.random() > 0.5, rng.choice(_WORDS),
        ])
    wb.save(dest / "big.xlsx")

    make_pdf_paper(dest / "big.pdf", pages_of_filler=60)
    make_pptx(dest / "big.pptx", n_extra=120)
    make_epub(dest / "big.epub", n_chapters=40)

    sections = []
    for i in range(400):
        para = " ".join(rng.choice(_WORDS) for _ in range(80))
        rows = "".join(
            f"<tr><td>{rng.choice(_WORDS)}</td><td>{rng.randint(0, 999)}</td></tr>" for _ in range(5)
        )
        sections.append(
            f"<h2>Part {i}</h2><p>{para}</p><ul><li>{rng.choice(_WORDS)}</li><li>{rng.choice(_WORDS)}</li></ul>"
            f"<table><tr><th>k</th><th>v</th></tr>{rows}</table>"
        )
    write(dest / "big.html", "<html><head><title>Big</title></head><body>" + "".join(sections) + "</body></html>")

    lines = ["id,name,group,value,score,label"]
    for i in range(100000):
        lines.append(f"{i},name_{i},{rng.choice('abc')},{rng.randint(0, 99999)},{rng.random():.4f},{rng.choice(_WORDS)}")
    write(dest / "big.csv", "\n".join(lines) + "\n")


# ---------------------------------------------------------------- main

def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--bench", type=Path, help="also write large benchmark files to this folder")
    ap.add_argument("--skip-corpus", action="store_true")
    args = ap.parse_args()

    if not args.skip_corpus:
        if OUT.exists():
            shutil.rmtree(OUT)
        make_docx_report(write(OUT / "docx" / "report.docx", b""))
        make_docx_letter(write(OUT / "docx" / "letter.docx", b""))
        make_docx_math(write(OUT / "docx" / "math.docx", b""))
        make_docx_complex(write(OUT / "docx" / "complex.docx", b""))
        make_pptx(write(OUT / "pptx" / "deck.pptx", b""))
        make_pptx_layouts(write(OUT / "pptx" / "layouts.pptx", b""))
        make_xlsx(write(OUT / "xlsx" / "sales.xlsx", b""))
        make_xlsx_numbers(write(OUT / "xlsx" / "numbers.xlsx", b""))
        make_pdf_paper(write(OUT / "pdf" / "paper.pdf", b""))
        make_pdf_invoice(write(OUT / "pdf" / "invoice.pdf", b""))
        make_pdf_columns(write(OUT / "pdf" / "columns.pdf", b""))
        write(OUT / "html" / "article.html", ARTICLE_HTML)
        write(OUT / "html" / "complex.html", COMPLEX_HTML)
        write(OUT / "csv" / "people.csv", PEOPLE_CSV.encode("utf-8"))
        write(OUT / "csv" / "metrics.tsv", METRICS_TSV)
        write(OUT / "json" / "config.json", json.dumps(CONFIG_JSON, indent=2) + "\n")
        write(OUT / "json" / "events.jsonl", EVENTS_JSONL)
        write(OUT / "xml" / "news.rss", FEED_RSS)
        write(OUT / "xml" / "changelog.atom", FEED_ATOM)
        write(OUT / "xml" / "catalog.xml", CATALOG_XML)
        make_epub(OUT / "epub" / "tale.epub")
        make_ipynb(OUT / "ipynb" / "analysis.ipynb")
        make_zip(OUT / "zip" / "bundle.zip")
        make_jpeg(OUT / "image" / "photo.jpg")
        make_png(OUT / "image" / "chart.png")
        write(OUT / "text" / "notes.txt", NOTES_TXT)
        write(OUT / "text" / "readme.md", README_MD)
        n = sum(1 for p in OUT.rglob("*") if p.is_file())
        print(f"wrote {n} corpus files to {OUT}")

    if args.bench:
        make_bench(args.bench)
        print(f"wrote benchmark files to {args.bench}")


if __name__ == "__main__":
    main()
