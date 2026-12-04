"""Make the print-ready flyer Word file from flyers.json.

One page per flyer: the design's big text, a large QR code for
https://duhsketchcomedy.com/f/<code>, and the code (A1, B3...) small in the
top-right corner so each printed flyer can be matched to where it went.
If flyers.json has a promo, it is printed under the QR code.

    python3 scripts/make_flyers.py [output.docx]
    python3 scripts/make_flyers.py --handbills [output.docx]

--handbills makes quarter-page handbills instead: four copies of one flyer
code per page (cut along the dashed lines), pages grouped by spot from
flyers.json so each stack can be handed out in its place.

Needs: pip install python-docx "qrcode[pil]"
"""
import io
import json
import sys
from pathlib import Path

import qrcode
from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.table import WD_ROW_HEIGHT_RULE, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt

ROOT = Path(__file__).resolve().parent.parent
SITE = "https://duhsketchcomedy.com"


def qr_png(url: str) -> io.BytesIO:
    q = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_Q, box_size=20, border=2)
    q.add_data(url)
    q.make(fit=True)
    buf = io.BytesIO()
    q.make_image(fill_color="black", back_color="white").save(buf, format="PNG")
    buf.seek(0)
    return buf


def main(out: Path) -> None:
    cfg = json.loads((ROOT / "flyers.json").read_text())
    designs, per = cfg["designs"], int(cfg["per_design"])
    promo = (cfg.get("promo") or "").strip()

    doc = Document()
    sec = doc.sections[0]
    sec.orientation = WD_ORIENT.PORTRAIT
    sec.page_width, sec.page_height = Inches(8.5), Inches(11)
    for side in ("left_margin", "right_margin", "top_margin", "bottom_margin"):
        setattr(sec, side, Inches(1))

    normal = doc.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(11)

    first = True
    for letter, text in designs.items():
        long_text = len(text) > 20
        for n in range(1, per + 1):
            code = f"{letter}{n}"
            tag = doc.add_paragraph()
            tag.paragraph_format.page_break_before = not first
            first = False
            tag.alignment = WD_ALIGN_PARAGRAPH.RIGHT
            tag.paragraph_format.space_after = Pt(18)
            r = tag.add_run(code)
            r.font.size = Pt(10)

            head = doc.add_paragraph()
            head.alignment = WD_ALIGN_PARAGRAPH.CENTER
            head.paragraph_format.space_after = Pt(24)
            head.paragraph_format.line_spacing = 0.95
            r = head.add_run(text)
            r.bold = True
            r.font.size = Pt(58 if long_text else 72)

            pic = doc.add_paragraph()
            pic.alignment = WD_ALIGN_PARAGRAPH.CENTER
            pic.paragraph_format.space_after = Pt(0)
            pic.add_run().add_picture(qr_png(f"{SITE}/f/{code}"), width=Inches(4.6 if long_text else 5.2))

            if promo:
                foot = doc.add_paragraph()
                foot.alignment = WD_ALIGN_PARAGRAPH.CENTER
                foot.paragraph_format.space_before = Pt(6)
                foot.paragraph_format.space_after = Pt(0)
                r = foot.add_run(promo)
                r.bold = True
                r.font.size = Pt(24)

    out.parent.mkdir(parents=True, exist_ok=True)
    doc.save(out)
    print(f"Wrote {out} ({len(designs) * per} pages)")


def _cut_lines(table) -> None:
    """Light dashed borders on every cell, as cutting guides."""
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement(f"w:{edge}")
        el.set(qn("w:val"), "dashed")
        el.set(qn("w:sz"), "4")
        el.set(qn("w:color"), "999999")
        borders.append(el)
    table._tbl.tblPr.append(borders)


def _fill_cell(cell, code: str, text: str, promo: str) -> None:
    long_text = len(text) > 20
    tag = cell.paragraphs[0]
    tag.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    tag.paragraph_format.space_before = Pt(4)
    tag.paragraph_format.space_after = Pt(4)
    tag.add_run(code).font.size = Pt(7)

    head = cell.add_paragraph()
    head.alignment = WD_ALIGN_PARAGRAPH.CENTER
    head.paragraph_format.space_after = Pt(8)
    head.paragraph_format.line_spacing = 0.95
    r = head.add_run(text)
    r.bold = True
    r.font.size = Pt(26 if long_text else 32)

    pic = cell.add_paragraph()
    pic.alignment = WD_ALIGN_PARAGRAPH.CENTER
    pic.paragraph_format.space_after = Pt(0)
    pic.add_run().add_picture(qr_png(f"{SITE}/f/{code}"), width=Inches(2.8 if long_text else 3.0))

    if promo:
        foot = cell.add_paragraph()
        foot.alignment = WD_ALIGN_PARAGRAPH.CENTER
        foot.paragraph_format.space_before = Pt(2)
        foot.paragraph_format.space_after = Pt(0)
        r = foot.add_run(promo)
        r.bold = True
        r.font.size = Pt(12)


def handbills(out: Path) -> None:
    cfg = json.loads((ROOT / "flyers.json").read_text())
    designs, per = cfg["designs"], int(cfg["per_design"])
    promo = (cfg.get("promo") or "").strip()
    spots = cfg.get("spots") or {}

    # Group codes by spot (in the order spots first appear), so each stack is together.
    codes = [f"{l}{n}" for l in designs for n in range(1, per + 1)]
    order = list(dict.fromkeys(spots.get(c, "") for c in codes))
    codes.sort(key=lambda c: order.index(spots.get(c, "")))

    doc = Document()
    sec = doc.sections[0]
    sec.orientation = WD_ORIENT.PORTRAIT
    sec.page_width, sec.page_height = Inches(8.5), Inches(11)
    for side in ("left_margin", "right_margin", "top_margin", "bottom_margin"):
        setattr(sec, side, Inches(0.5))
    normal = doc.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(11)
    normal.paragraph_format.space_after = Pt(0)

    for i, code in enumerate(codes):
        t = doc.add_table(rows=2, cols=2)
        t.alignment = WD_TABLE_ALIGNMENT.CENTER
        t.autofit = False
        _cut_lines(t)
        for row in t.rows:
            row.height = Inches(4.9)
            row.height_rule = WD_ROW_HEIGHT_RULE.EXACTLY
            for cell in row.cells:
                cell.width = Inches(3.75)
                _fill_cell(cell, code, designs[code[0]], promo)
        # A tiny paragraph after each sheet (Word needs one between tables) carries the page break.
        gap = doc.add_paragraph()
        gap.paragraph_format.space_after = Pt(0)
        gap.paragraph_format.line_spacing = Pt(1)
        run = gap.add_run()
        run.font.size = Pt(1)
        if i < len(codes) - 1:
            run.add_break(WD_BREAK.PAGE)

    out.parent.mkdir(parents=True, exist_ok=True)
    doc.save(out)
    print(f"Wrote {out} ({len(codes)} pages, {len(codes) * 4} handbills)")


if __name__ == "__main__":
    args = sys.argv[1:]
    if args and args[0] == "--handbills":
        handbills(Path(args[1]) if len(args) > 1 else ROOT / "duh-handbills.docx")
    else:
        main(Path(args[0]) if args else ROOT / "duh-flyers.docx")
