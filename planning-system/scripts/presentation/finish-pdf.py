"""Render the review slides as vector PDF with embedded browser captures."""
import argparse
import json
import math
import os
from pathlib import Path

from PIL import Image
from pypdf import PdfReader
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

REPO = 'https://github.com/MEPhI-C22-501/arch-info-system-monorepo'
WIDTH, HEIGHT, SCALE = 1280, 720, .75
INK, BLUE, LINE = '#16263E', '#225CB5', '#D9E1EC'
CROPS = {
    'demo-project-detail': (0, 0, 1120, 317),
    'demo-structure-detail': (0, 205, 1120, 550),
    'demo-gantt-detail': (0, 228, 1120, 510),
    'demo-compose-detail': (280, 258, 1405, 748),
    'demo-compose-forecast-detail': (280, 113, 1405, 607),
}


def register_fonts():
    fonts = Path(os.environ.get('SystemRoot', 'C:/Windows')) / 'Fonts'
    for face, env, default in [('Arial', 'PLANNING_ARIAL_REGULAR', 'arial.ttf'),
                                ('Arial-Bold', 'PLANNING_ARIAL_BOLD', 'arialbd.ttf')]:
        file = Path(os.environ.get(env) or fonts / default)
        if not file.is_file():
            raise SystemExit(f'Set {env} to the path of {default}')
        pdfmetrics.registerFont(TTFont(face, file))


def wrap(value, face, size, width):
    for paragraph in value.split('\n'):
        line = ''
        for word in paragraph.split():
            candidate = (line + ' ' + word).lstrip()
            if line and pdfmetrics.stringWidth(candidate, face, size) > width:
                yield line
                line = word
            else:
                line = candidate
        yield line


def text(pdf, value, x, y, w, h, size=26, color=INK, bold=False, centered=False, **_):
    face = 'Arial-Bold' if bold else 'Arial'
    step = size * 1.16
    lines = list(wrap(value, face, size, w))
    if len(lines) * step > h + 2 or any(pdfmetrics.stringWidth(line, face, size) > w for line in lines):
        raise ValueError(f'Text does not fit its box: {value!r} ({w}x{h}, {size} px)')
    ascent, descent = pdfmetrics.getAscentDescent(face, size)
    baseline = HEIGHT - y - h/2 + (len(lines)-1)*step/2 - (ascent+descent)/2
    pdf.setFillColor(HexColor(color))
    pdf.setFont(face, size)
    for line in lines:
        if centered:
            pdf.drawCentredString(x+w/2, baseline, line)
        else:
            pdf.drawString(x, baseline, line)
        baseline -= step


def box(pdf, x, y, w, h, fill, outline=None):
    if outline:
        pdf.setStrokeColor(HexColor(outline))
        pdf.setLineWidth(1)
    pdf.setFillColor(HexColor(fill))
    pdf.rect(x, HEIGHT-y-h, w, h, fill=1, stroke=bool(outline))


def edge(pdf, points, arrow, both=False, **_):
    pdf.setStrokeColor(HexColor(BLUE))
    pdf.setFillColor(HexColor(BLUE))
    pdf.setLineWidth(2.4)
    for (x1, y1), (x2, y2) in zip(points, points[1:]):
        pdf.line(x1, HEIGHT-y1, x2, HEIGHT-y2)

    def arrowhead(start, end):
        dx, dy = end[0]-start[0], start[1]-end[1]
        length = math.hypot(dx, dy)
        if length == 0:
            return
        ux, uy = dx/length, dy/length
        x, y = end[0], HEIGHT-end[1]
        shape = pdf.beginPath()
        shape.moveTo(x, y)
        shape.lineTo(x-12*ux+4.5*uy, y-12*uy-4.5*ux)
        shape.lineTo(x-12*ux-4.5*uy, y-12*uy+4.5*ux)
        shape.close()
        pdf.drawPath(shape, stroke=0, fill=1)

    if arrow:
        arrowhead(points[-2], points[-1])
    if both:
        arrowhead(points[1], points[0])


def table(pdf, values, y, h, widths, size, **_):
    row_height = h / len(values)
    for index, row in enumerate(values):
        x = 64
        fill = INK if index == 0 else '#FFFFFF' if index % 2 else '#EFF3F9'
        for width, value in zip(widths, row, strict=True):
            box(pdf, x, y, width, row_height, fill, LINE)
            text(pdf, value, x+12, y+5, width-24, row_height-10, size,
                 INK if index else '#FFFFFF', bold=index == 0)
            x += width
        y += row_height


def node(pdf, label, x, y, w, h, core, **_):
    box(pdf, x, y, w, h, INK if core else '#FFFFFF', INK if core else '#A8BBD3')
    text(pdf, label, x+10, y+5, w-20, h-10, 25, '#FFFFFF' if core else INK, bold=core, centered=True)


def image(pdf, path, position, alt, **_):
    path = Path(path)
    x, y, w, h = (position[key] for key in ('left', 'top', 'width', 'height'))
    with Image.open(path) as original:
        region = CROPS.get(path.stem)
        capture = original.crop(region) if region else original
        scale = min(w / capture.width, h / capture.height)
        iw, ih = capture.width * scale, capture.height * scale
        pdf.drawImage(ImageReader(capture), x+(w-iw)/2, HEIGHT-y-(h+ih)/2, iw, ih)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('deck', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    deck = json.loads(args.deck.read_text(encoding='utf-8'))
    evidence = deck['evidence']
    sha = evidence['commit']
    urls = [
        f'{REPO}/blob/{sha}/planning-system/docs/integration-demo.md',
        f'{REPO}/blob/{sha}/planning-system/docs/145.architecture-decisions.md',
        f'{REPO}/tree/{sha}/planning-system/server',
        f'{REPO}/blob/{sha}/infra/scripts/check-demo.mjs',
        evidence['planningRun'], evidence['infraRun'],
    ]
    register_fonts()
    args.output.parent.mkdir(exist_ok=True, parents=True)
    pdf = canvas.Canvas(str(args.output), pagesize=(WIDTH*SCALE, HEIGHT*SCALE), lang='ru-RU')
    pdf.setTitle('Planning System. Результаты доработки и демонстрация')
    pdf.setSubject(f"{evidence['date']}. Проверяемый код {sha}")
    handlers = {'text': text, 'table': table, 'node': node, 'edge': edge, 'image': image}
    for index, slide in enumerate(deck['slides']):
        pdf.scale(SCALE, SCALE)
        box(pdf, 0, 0, WIDTH, HEIGHT, slide['background'])
        for element in slide['elements']:
            handlers[element['type']](pdf, **element)
        if index == len(deck['slides']) - 1:
            for number, url in enumerate(urls):
                top = 230 + number*64
                pdf.linkURL(url, (64, HEIGHT-top-50, 1216, HEIGHT-top), relative=1, thickness=0)
        pdf.showPage()
    pdf.save()
    verified = PdfReader(args.output)
    assert len(verified.pages) == len(deck['slides'])
    assert len(verified.pages[-1]['/Annots']) == 6
    for page, slide in zip(verified.pages, deck['slides'], strict=True):
        if any(element['type'] == 'image' for element in slide['elements']):
            assert len(page.images) == 1
        assert page.extract_text().strip()
    print(f'{args.output}: {len(verified.pages)} slides')


if __name__ == '__main__':
    main()
