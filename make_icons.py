# Draws Feder's app icons (run by the GitHub Action on deploy)
import math, os, sys
from PIL import Image, ImageDraw

def make(size, path):
    S = size * 4
    im = Image.new('RGB', (S, S))
    d = ImageDraw.Draw(im)
    for y in range(S):
        t = y / S
        d.line([(0, y), (S, y)], fill=(int(40 - 14 * t), int(36 - 12 * t), int(32 - 10 * t)))
    P = lambda x, y: (S * x, S * y)
    top, bot = (0.75, 0.19), (0.31, 0.73)
    dx, dy = top[0] - bot[0], top[1] - bot[1]
    L = math.hypot(dx, dy); nx, ny = -dy / L, dx / L
    a, b = [], []
    for i in range(81):
        t = i / 80; x = bot[0] + dx * t; y = bot[1] + dy * t
        s = math.sin(math.pi * t) ** 0.75
        a.append(P(x + nx * 0.15 * s, y + ny * 0.15 * s))
        b.append(P(x - nx * 0.11 * s, y - ny * 0.11 * s))
    d.polygon(a + b[::-1], fill=(246, 241, 231))
    for t, side, w in [(0.42, 1, 0.15), (0.62, -1, 0.11)]:
        x = bot[0] + dx * t; y = bot[1] + dy * t
        s = math.sin(math.pi * t) ** 0.75 * w
        p0 = P(x + nx * side * 0.02, y + ny * side * 0.02)
        p1 = P(x + nx * side * s * 1.05 - dx / L * 0.07, y + ny * side * s * 1.05 - dy / L * 0.07)
        p2 = P(x + nx * side * s * 1.05 - dx / L * 0.045, y + ny * side * s * 1.05 - dy / L * 0.045)
        d.polygon([p0, p1, p2], fill=(33, 30, 27))
    d.line([P(0.24, 0.80), P(0.70, 0.25)], fill=(201, 125, 62), width=int(S * 0.017))
    r = S * 0.032
    d.ellipse([S * 0.225 - r, S * 0.82 - r, S * 0.225 + r, S * 0.82 + r], fill=(201, 125, 62))
    im.resize((size, size), Image.LANCZOS).save(path)

out = sys.argv[1] if len(sys.argv) > 1 else 'icons'
os.makedirs(out, exist_ok=True)
for s, n in [(512, 'icon-512.png'), (192, 'icon-192.png'), (180, 'apple-touch-icon.png')]:
    make(s, os.path.join(out, n))
print('icons written to', out)
