"""Steps 2 and 4 of the icons, see make-icons.sh. Run by the Python of ComfyUI, which has Pillow and SciPy.

cut_icons.py sheet   lays the poses out on two black sheets
cut_icons.py cut     cuts the painted sheets into public/assets/ui, without their background
"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).parent.parent
ICONS = ROOT / 'assets-src/ui/icons'
SHEETS = [['sword', 'axe', 'glaive', 'maul'], ['thorn', 'shield', 'tonic', 'shard']]
REPAINTED = {'maul'}  # got another outline than its model has, so only the picture says where it ends
CELL, AIR, SIZE = 720, 40, 768

def places():
    for sheet, names in enumerate(SHEETS):
        for i, name in enumerate(names): yield sheet, name, i % 2, i // 2

def sheet():
    sheets = [Image.new('RGB', (2 * CELL, 2 * CELL)) for _ in SHEETS]
    for n, name, x, y in places():
        pose = Image.open(ICONS / f'pose/{name}.png').convert('RGBA').resize((CELL - 2 * AIR,) * 2, Image.LANCZOS)
        sheets[n].paste(pose, (x * CELL + AIR, y * CELL + AIR), pose)
    for n, picture in enumerate(sheets): picture.save(ICONS / f'sheet-{n}.png')

def save(colour, alpha, name):
    """Its middle in the middle, and as large as the frame allows."""
    ys, xs = np.where(alpha > 0.02)
    picture = Image.fromarray(np.dstack([colour, alpha * 255]).clip(0, 255).astype('uint8'), 'RGBA').crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))
    picture.thumbnail((SIZE - 8, SIZE - 8), Image.LANCZOS)
    out = Image.new('RGBA', (SIZE, SIZE)); out.paste(picture, ((SIZE - picture.width) // 2, (SIZE - picture.height) // 2))
    out.save(ROOT / f'public/assets/ui/{name}.webp', quality=90)

def cut():
    for n, name, x, y in places():
        art = Image.open(ICONS / f'art-{n}-large.png').convert('RGB')
        cell = art.width // 2
        colour = np.asarray(art.crop((x * cell, y * cell, (x + 1) * cell, (y + 1) * cell))).astype(float)
        air = round(AIR / CELL * cell)
        pose = Image.new('L', (cell, cell)); pose.paste(Image.open(ICONS / f'pose/{name}.png').getchannel('A').resize((cell - 2 * air,) * 2, Image.LANCZOS), (air, air))
        shape = np.asarray(pose) > 128
        # Black that touches the border is background, but it may not eat far into the shape we know: a grip in the shade is black too.
        dark = ndimage.gaussian_filter(colour.max(axis=2), 1) < (7 if name in REPAINTED else 14)
        if name not in REPAINTED: dark &= ~ndimage.binary_erosion(shape, iterations=round(cell * 0.03))
        labels, _ = ndimage.label(dark)
        solid = ndimage.binary_fill_holes(labels != labels[0, 0]) if name != 'sword' else labels != labels[0, 0]
        if name not in REPAINTED: solid &= ndimage.binary_dilation(shape, iterations=round(cell * 0.03))
        labels, count = ndimage.label(solid)
        solid = labels == 1 + np.argmax(ndimage.sum(solid, labels, range(1, count + 1)))
        save(colour, ndimage.gaussian_filter(ndimage.binary_erosion(solid, iterations=2).astype(float), 1.2), name)
    # The motes glow: outside of the stone only their light is kept.
    colour = np.asarray(Image.open(ICONS / 'motes.png').convert('RGB')).astype(float)
    light = colour.max(axis=2)
    stone = ndimage.gaussian_filter(ndimage.binary_fill_holes(ndimage.binary_opening(light > 95, iterations=2)).astype(float), 1.2)
    alpha = np.maximum(stone, np.clip((light - 8) / 247, 0, 1))
    save(np.where(stone[..., None] > 0.5, colour, colour * 255 / np.maximum(light, 1)[..., None]), alpha, 'motes')

{'sheet': sheet, 'cut': cut}[sys.argv[1]]()
