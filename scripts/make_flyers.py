"""Make the print-ready flyer Word file from flyers.json.

One page per flyer: the design's big text, a large QR code for
https://duhsketchcomedy.com/f/<code>, and the code (A1, B3...) small in the
top-right corner so each printed flyer can be matched to where it went.
If flyers.json has a promo, it is printed under the QR code.

    python3 scripts/make_flyers.py [output.docx]

Needs: pip install python-docx "qrcode[pil]"
"""
import io
import json
import sys
from pathlib import Path

import qrcode
from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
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


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "duh-flyers.docx")
