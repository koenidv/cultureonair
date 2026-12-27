"""Packs the frames of build_curator.py into sprite sheets: python tools/pack_curator.py FRAMES_DIR public/img/curator"""
import sys, glob, os
from PIL import Image
src, out = sys.argv[1:]; os.makedirs(out, exist_ok=True)
# One square crop for all frames, with the soles of the feet exactly on its lower edge
boxes = [Image.open(f).getchannel('A').point(lambda a: 255 * (a > 40)).getbbox() for f in glob.glob(f'{src}/*.png')]
left, top, right, floor = (f(b[i] for b in boxes) for i, f in enumerate((min, min, max, max)))
side = max(right - left, floor - top) + 8; x = (left + right - side) // 2
crop = (x, floor - side, x + side, floor)
print('crop', crop)
for clip in ('idle', 'talk', 'wave'):
    files = sorted(glob.glob(f'{src}/{clip}_*.png')); assert files, clip
    for suffix, size in (('', 480), ('_s', 312)):
        sheet = Image.new('RGBA', (8 * size, -(-len(files) // 8) * size))
        for i, f in enumerate(files): sheet.paste(Image.open(f).convert('RGBA').crop(crop).resize((size, size), Image.LANCZOS), (i % 8 * size, i // 8 * size))
        sheet.save(f'{out}/{clip}{suffix}.webp', quality=84, alpha_quality=90, method=6)
        print(clip + suffix, len(files), os.path.getsize(f'{out}/{clip}{suffix}.webp') // 1024, 'KB')
