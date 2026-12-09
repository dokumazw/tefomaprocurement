"""Build the Procureline User Manual and Sales Deck PDFs from the HTML in this folder.

    python -I "docs/USER MANUAL/source/build.py"            # both
    python -I "docs/USER MANUAL/source/build.py" manual     # or deck

The screenshots in shots-png/ are of a fictional demo organisation (Acme
Industrial) on the development system; they become JPEGs in img/. Each HTML
file carries its own print CSS. Edge prints it; for the manual the chapter
pages are then found in the PDF and written into the contents (two passes),
and the running footer is stamped on every page between the covers.
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time

import pymupdf
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.dirname(HERE)
SHOTS, IMG, FONTS = (os.path.join(HERE, d) for d in ('shots-png', 'img', 'fonts'))
EDGE_CANDIDATES = [
    r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
    r'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
    r'C:\Program Files\Google\Chrome\Application\chrome.exe',
]
NAVY, MUTED = (7 / 255, 26 / 255, 59 / 255), (102 / 255, 112 / 255, 133 / 255)

# Optional crops, in CSS pixels of the 1440 x 900 screenshots: name -> (left, top, right, bottom).
CROPS: dict[str, tuple[int, int, int, int]] = {}
SCALE = 1.5   # the screenshots were taken at 1.5 device pixels per CSS pixel


# Screens whose empty lower part is kept: centred cards and dialogs over the page.
KEEP_FULL_HEIGHT = {'sign-in', 'register', 'grv-detail', 'new-requisition', 'create-rfq'}


def trim_bottom(im: Image.Image) -> Image.Image:
    """Cut away the empty page below the content, judged right of the sidebar.

    A list with three rows leaves most of a 900 px screen blank, and a blank
    half-screen is what pushes a figure onto the next page.
    """
    import numpy as np
    w, h = im.size
    area = np.asarray(im.crop((round(380 * SCALE), 0, w, h)).convert('L'), dtype=np.int16)
    bg = int(np.median(area[-30:, -300:]))
    busy = np.where((np.abs(area - bg) > 10).sum(axis=1) > 4)[0]
    if not len(busy):
        return im
    bottom = max(int(busy.max()) + round(34 * SCALE), round(420 * SCALE))
    return im if bottom >= h - round(40 * SCALE) else im.crop((0, 0, w, bottom))


def save_jpeg(im: Image.Image, dst: str) -> None:
    if im.width > 1800:
        im = im.resize((1800, round(im.height * 1800 / im.width)), Image.LANCZOS)
    im.save(dst, 'JPEG', quality=85, optimize=True, progressive=True)


def jpegs() -> None:
    """shots-png/*.png -> img/*.jpg (trimmed, for the manual) and img/full/*.jpg (whole
    screen, for the deck's browser frames), 1800 px wide at most, re-made when the PNG is newer."""
    os.makedirs(os.path.join(IMG, 'full'), exist_ok=True)
    for name in sorted(os.listdir(SHOTS)):
        if not name.endswith('.png'):
            continue
        stem = name[:-4]
        src, dst = os.path.join(SHOTS, name), os.path.join(IMG, stem + '.jpg')
        full = os.path.join(IMG, 'full', stem + '.jpg')
        newest = max(os.path.getmtime(src), os.path.getmtime(__file__))
        if all(os.path.exists(p) and os.path.getmtime(p) >= newest for p in (dst, full)):
            continue
        im = Image.open(src).convert('RGB')
        save_jpeg(im, full)
        if stem in CROPS:
            l, t, r, b = (round(v * SCALE) for v in CROPS[stem])
            im = im.crop((l, t, r, b))
        elif stem not in KEEP_FULL_HEIGHT:
            im = trim_bottom(im)
        save_jpeg(im, dst)


def browser() -> str:
    for path in EDGE_CANDIDATES:
        if os.path.exists(path):
            return path
    sys.exit('No Edge or Chrome found to print with')


def print_pdf(html_path: str, pdf_path: str) -> None:
    """Print with a throwaway profile, so a running browser never takes the job over."""
    url = 'file:///' + os.path.abspath(html_path).replace('\\', '/')
    if os.path.exists(pdf_path):
        os.remove(pdf_path)
    profile = tempfile.mkdtemp(prefix='procureline-print-')
    try:
        subprocess.run(
            [browser(), '--headless=new', '--disable-gpu', '--no-pdf-header-footer', '--allow-file-access-from-files',
             f'--user-data-dir={profile}', '--run-all-compositor-stages-before-draw', '--virtual-time-budget=15000',
             f'--print-to-pdf={os.path.abspath(pdf_path)}', url],
            check=True, capture_output=True, timeout=240,
        )
        last = -1
        for _ in range(120):
            if os.path.exists(pdf_path):
                size = os.path.getsize(pdf_path)
                if size and size == last:
                    return
                last = size
            time.sleep(0.5)
        raise RuntimeError(f'{pdf_path} was not produced')
    finally:
        shutil.rmtree(profile, ignore_errors=True)


def squash(text: str) -> str:
    return re.sub(r'\s+', '', text).replace('’', "'").lower()


def chapter_pages(pdf_path: str, rows: list[tuple[str, str]]) -> dict[str, int]:
    """Page index (0-based) where each chapter title is printed, after the contents."""
    doc = pymupdf.open(pdf_path)
    pages = [[squash(l) for l in p.get_text().splitlines() if l.strip()] for p in doc]
    found, cursor = {}, 2
    for ch, title in rows:
        key = squash(title)
        hit = next((p for p in range(cursor, len(pages)) if key in pages[p]), None)
        if hit is None:
            hit = next((p for p in range(cursor, len(pages)) if key in ''.join(pages[p])), None)
        if hit is not None:
            found[ch] = hit
            cursor = hit
        else:
            print(f'  chapter {ch} "{title}" not found in the PDF')
    doc.close()
    return found


TOC_ROW = re.compile(r'(<div class="toc-row" data-ch="(\d+)"><span class="n">\d+</span><a href="#ch\d+">([^<]+)</a>'
                     r'<span class="d">[^<]*</span><span class="pg">)(\d+)(</span></div>)')


def unescape(text: str) -> str:
    return text.replace('&amp;', '&').replace('&#39;', "'")


def stamp_footer(pdf_path: str, title: str) -> None:
    doc = pymupdf.open(pdf_path)
    semibold = pymupdf.Font(fontfile=os.path.join(FONTS, 'Inter-SemiBold.ttf'))
    regular = pymupdf.Font(fontfile=os.path.join(FONTS, 'Inter-Regular.ttf'))
    last = len(doc) - 1
    for i, page in enumerate(doc):
        if i == 0 or i == last:
            continue
        # Edge leaves its own scaling transform open in the page content; wrap it
        # so the footer is drawn in plain page coordinates.
        if not page.is_wrapped:
            page.wrap_contents()
        w, h = page.rect.width, page.rect.height
        left, right, base = 51.0, w - 51.0, h - 28.0
        brand = pymupdf.TextWriter(page.rect)
        brand.append((left, base), 'Procureline', font=semibold, fontsize=7.2)
        brand.write_text(page, color=NAVY)
        tw = pymupdf.TextWriter(page.rect)
        tw.append((left + semibold.text_length('Procureline ', 7.2), base), title, font=regular, fontsize=7.2)
        tw.write_text(page, color=MUTED)
        num = str(i)
        tw3 = pymupdf.TextWriter(page.rect)
        tw3.append((right - regular.text_length(num, 7.2), base), num, font=regular, fontsize=7.2)
        tw3.write_text(page, color=MUTED)
    doc.save(pdf_path + '.tmp', garbage=3, deflate=True)
    doc.close()
    os.replace(pdf_path + '.tmp', pdf_path)


def set_meta(pdf_path: str, title: str, subject: str) -> None:
    doc = pymupdf.open(pdf_path)
    doc.set_metadata({'title': title, 'author': 'Procureline', 'subject': subject, 'creator': 'Procureline',
                      'producer': 'Procureline', 'keywords': 'Procureline, procurement'})
    doc.save(pdf_path + '.tmp', garbage=3, deflate=True)
    doc.close()
    os.replace(pdf_path + '.tmp', pdf_path)


def build_manual() -> str:
    html_path = os.path.join(HERE, 'manual.html')
    pdf_path = os.path.join(OUT, 'Procureline-User-Manual.pdf')
    for attempt in range(3):
        print_pdf(html_path, pdf_path)
        html = open(html_path, encoding='utf-8').read()
        rows = [(m.group(2), unescape(m.group(3))) for m in TOC_ROW.finditer(html)]
        found = chapter_pages(pdf_path, rows)
        changed = 0

        def fix(m: re.Match) -> str:
            nonlocal changed
            page = found.get(m.group(2))
            if page is None or str(page) == m.group(4):
                return m.group(0)
            changed += 1
            return f'{m.group(1)}{page}{m.group(5)}'

        html = TOC_ROW.sub(fix, html)
        if not changed:
            break
        print(f'  contents: {changed} page number(s) corrected, printing again')
        with open(html_path, 'w', encoding='utf-8', newline='') as f:
            f.write(html)
    stamp_footer(pdf_path, 'User Manual')
    set_meta(pdf_path, 'Procureline User Manual', 'How to use Procureline, for every role and for suppliers')
    return pdf_path


def build_deck() -> str:
    pdf_path = os.path.join(OUT, 'Procureline-Sales-Deck.pdf')
    print_pdf(os.path.join(HERE, 'deck.html'), pdf_path)
    set_meta(pdf_path, 'Procureline: requisitions, sourcing, orders and payment in one system', 'Procureline sales deck')
    return pdf_path


def main(argv: list[str]) -> int:
    which = argv[1:] or ['manual', 'deck']
    jpegs()
    for name in which:
        path = build_manual() if name == 'manual' else build_deck()
        doc = pymupdf.open(path)
        print(f'{os.path.basename(path)}: {len(doc)} pages, {os.path.getsize(path) / 1e6:.1f} MB')
        doc.close()
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
