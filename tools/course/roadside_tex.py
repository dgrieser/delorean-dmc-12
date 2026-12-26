"""Pictures for everything that stands beside the road: one array of square layers, colour and relief.

    python -I tools/course/roadside_tex.py <dir with the downloads> [layer ...]

Downloads (CC0 / OFL): Poly Haven rough_wood, knotted_pine_bark, rock_boulder_dry (<id>_Diffuse.jpg, _nor_gl.jpg,
_Rough.jpg, 2k); fonts D-DIN (font/D-DIN*.ttf) and Anton (font/anton.woff). Straw, cut wood, steel, paint, signs
and cloth are drawn here. Writes web/assets/course/roadside/: skin.webp (colour), relief.webp (r, g = normal,
b = roughness), each a column of layers, and small versions for phones.
"""
import os, sys
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = f'{ROOT}/web/assets/course/roadside'
SRC = sys.argv[1]
N = 1024
R = np.random.default_rng(12)


def noise(size, seed, octaves=5, start=4, stretch=(1, 1)):
    """tiling noise, mean 0, about -1..1"""
    out = np.zeros((size, size), np.float32); amp = 1.0; g = np.random.default_rng(seed)
    for o in range(octaves):
        ny, nx = max(1, int(start * 2 ** o * stretch[0])), max(1, int(start * 2 ** o * stretch[1]))
        a = np.pad(g.standard_normal((ny, nx)), 2, mode='wrap').astype(np.float32)
        u, v = np.meshgrid((np.arange(size) + 0.5) / size * nx + 1.5, (np.arange(size) + 0.5) / size * ny + 1.5)
        out += amp * cv2.remap(a, u.astype(np.float32), v.astype(np.float32), cv2.INTER_CUBIC); amp *= 0.55
    return out / 1.6


def slope(h, k):
    """height in texels -> normal map channels 0..1 (OpenGL: green up)"""
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5 * k; dy = (np.roll(h, 1, 0) - np.roll(h, -1, 0)) * 0.5 * k
    l = np.sqrt(dx * dx + dy * dy + 1)
    return np.dstack([-dx / l, -dy / l]) * 0.5 + 0.5


def flat(rough):
    return np.dstack([np.full((N, N, 2), 0.5), np.broadcast_to(rough, (N, N))])


def photo(pid, sat=1.0, gain=1.0, rot=False, mean=None):
    c = cv2.imread(f'{SRC}/{pid}_Diffuse.jpg')[..., ::-1].astype(np.float32) / 255
    n = cv2.imread(f'{SRC}/{pid}_nor_gl.jpg')[..., ::-1].astype(np.float32) / 255
    r = cv2.imread(f'{SRC}/{pid}_Rough.jpg', 0).astype(np.float32) / 255
    if rot:                                       # grain along v
        c, r = np.rot90(c), np.rot90(r); n = np.rot90(n); n = np.dstack([1 - n[..., 1], n[..., 0], n[..., 2]])
    c, n, r = (cv2.resize(q.copy(), (N, N), interpolation=cv2.INTER_AREA) for q in (c, n, r))
    g = c.mean(-1, keepdims=True); c = np.clip((g + (c - g) * sat) * gain, 0, 1)
    if mean is not None:
        c = np.clip(c * (np.array(mean) / c.mean((0, 1))), 0, 1)
    return c, np.dstack([n[..., :2], r])


def strands(n, length, thick, spread, deep, light, seed, path=None):
    """stalks laid over one another, the lower ones in the dark"""
    g = np.random.default_rng(seed); S = 2 * N
    img = np.zeros((S, S, 3), np.float32) + np.array(deep) * 0.35; h = np.zeros((S, S), np.float32)
    for i in range(n):
        t = i / n; L = g.uniform(*length) * 2; w = max(2, int(g.uniform(*thick) * 2)); a = g.normal(0, spread); x, y = g.uniform(0, S, 2)
        c = np.array(deep) + (np.array(light) - np.array(deep)) * (g.beta(2, 2) * 0.75 + 0.25 * t); c = c * (0.30 + 0.70 * t ** 0.8) * g.uniform(0.82, 1.12)
        bend = g.normal(0, 0.12)
        for ox in (-S, 0, S):
            for oy in (-S, 0, S):
                if not (-L < x + ox < S + L and -L < y + oy < S + L):
                    continue
                q = np.linspace(-0.5, 0.5, 5); px = x + ox + np.cos(a + bend * q) * L * q; py = y + oy + np.sin(a + bend * q) * L * q
                p = np.stack([px, py], -1).round().astype(np.int32).reshape(-1, 1, 2)
                cv2.polylines(img, [p + [0, w]], False, (c * 0.42).tolist(), w, cv2.LINE_AA)
                cv2.polylines(img, [p], False, c.tolist(), w, cv2.LINE_AA)
                cv2.polylines(img, [p - [0, max(1, w // 4)]], False, np.minimum(c * 1.22, 1).tolist(), max(1, w // 3), cv2.LINE_AA)
                cv2.polylines(h, [p], False, float(0.3 + t), w, cv2.LINE_AA)
    img = cv2.resize(img, (N, N), interpolation=cv2.INTER_AREA); h = cv2.resize(h, (N, N), interpolation=cv2.INTER_AREA)
    return img, h


# ---- signs --------------------------------------------------------------------------------------------------
WHITE, BLACK, RED, YELLOW, BLUE, BROWN = (240, 240, 236), (22, 22, 24), (188, 22, 28), (250, 196, 12), (16, 70, 150), (112, 66, 34)
Q = 4                                            # drawn four times as large


def font(name, px):
    return ImageFont.truetype(f'{SRC}/font/{name}', int(px * Q))


DIN, COND, ANTON = 'D-DIN-Bold.ttf', 'D-DINCondensed-Bold.ttf', 'anton.woff'


class Sheet:
    def __init__(self, back=WHITE):
        self.im = Image.new('RGB', (N * Q, N * Q), back); self.d = ImageDraw.Draw(self.im)

    def rect(self, x, y, w, h, c, r=0):
        self.d.rounded_rectangle([x * Q, y * Q, (x + w) * Q - 1, (y + h) * Q - 1], r * Q, fill=c)

    def disc(self, x, y, r, c):
        self.d.ellipse([(x - r) * Q, (y - r) * Q, (x + r) * Q, (y + r) * Q], fill=c)

    def poly(self, p, c):
        self.d.polygon([(x * Q, y * Q) for x, y in p], fill=c)

    def line(self, p, w, c):
        p = [(x * Q, y * Q) for x, y in p]; self.d.line(p, fill=c, width=int(w * Q), joint='curve')
        for x, y in (p[0], p[-1]):
            self.d.ellipse([x - w * Q / 2, y - w * Q / 2, x + w * Q / 2, y + w * Q / 2], fill=c)

    def text(self, x, y, s, px, c, f=DIN, anchor='mm', stretch=1.0, turn=0):
        ft = font(f, px); b = ft.getbbox(s); w, h = b[2] - b[0] + 8, b[3] - b[1] + 8
        t = Image.new('L', (w, h)); ImageDraw.Draw(t).text((4 - b[0], 4 - b[1]), s, 255, ft)
        t = t.resize((max(1, int(w * stretch)), h), Image.LANCZOS)
        if turn:
            t = t.rotate(turn, expand=True, resample=Image.BICUBIC)
        ox = {'l': 0, 'm': t.width / 2, 'r': t.width}[anchor[0]]
        self.im.paste(c, (int(x * Q - ox), int(y * Q - t.height / 2)), t)

    def out(self, seed, dirt=0.05):
        a = np.asarray(self.im.resize((N, N), Image.LANCZOS)).astype(np.float32) / 255
        n = noise(N, seed, 6, 6) * 0.6 + noise(N, seed + 1, 4, 5, (0.3, 9)) * 0.5
        return np.clip(a * (1 - dirt * np.clip(n + 0.4, 0, 2))[..., None], 0, 1)


def tri(s, x, y, w):
    """warning triangle, point up, in a cell of width w: red rim, white field"""
    h = w * 0.866; p = [(x + w / 2, y + 2), (x + w - 2, y + h), (x + 2, y + h)]
    s.poly(p, RED); c = (x + w / 2, y + h * 2 / 3); k = 0.70
    s.poly([(c[0] + (a - c[0]) * k, c[1] + (b - c[1]) * k + 1) for a, b in p], WHITE)
    return c


def signs_a():
    s = Sheet((150, 152, 154)); W = 256

    def ring(i, j, txt=None):
        x, y = i * W + 128, j * W + 128; s.disc(x, y, 127, WHITE); s.disc(x, y, 124, RED); s.disc(x, y, 97, WHITE)
        if txt:
            s.text(x, y, txt, 128, BLACK, DIN)
        return x, y
    ring(0, 0, '50'); ring(1, 0, '30'); ring(2, 0, '60')
    x, y = ring(3, 0)                             # no overtaking: two cars
    for dx, c in ((-34, RED), (34, BLACK)):
        s.rect(x + dx - 26, y - 6, 52, 26, c, 6); s.poly([(x + dx - 20, y - 4), (x + dx - 13, y - 26), (x + dx + 13, y - 26), (x + dx + 20, y - 4)], c)
        s.rect(x + dx - 24, y + 16, 12, 12, c, 2); s.rect(x + dx + 12, y + 16, 12, 12, c, 2); s.rect(x + dx - 12, y - 21, 24, 14, WHITE, 2)
    s.disc(x, y, 0.1, BLACK)

    def arrow(pts, w):
        s.line(pts, w, BLACK)
        (x0, y0), (x1, y1) = pts[-2], pts[-1]; a = np.arctan2(y1 - y0, x1 - x0)
        s.poly([(x1 + np.cos(a + b) * r, y1 + np.sin(a + b) * r) for b, r in ((0, 30), (2.0, 27), (-2.0, 27))], BLACK)
    for i, m in ((0, -1), (1, 1)):                # bend to the left, to the right
        x, y = tri(s, i * W, W, W); arrow([(x - m * 17, y + 38), (x - m * 17, y + 8), (x - m * 9, y - 8), (x + m * 8, y - 18)], 19)
    for i, m in ((2, -1), (3, 1)):                # double bend
        x, y = tri(s, i * W, W, W); arrow([(x - m * 6, y + 40), (x - m * 6, y + 27), (x + m * 13, y + 12), (x + m * 13, y - 1), (x - m * 6, y - 15), (x - m * 6, y - 28)], 15)
    for i, up in ((0, 0), (1, 1)):                # 12 % down, up
        x, y = tri(s, i * W, 2 * W, W); m = 1 if up else -1
        s.poly([(x - 56, y + 36), (x + 56, y + 36), (x + m * 56, y + 2)], BLACK); s.text(x + (0 if up else 0), y - 10, '12%', 38, BLACK, COND)
    x, y = tri(s, 2 * W, 2 * W, W)                # falling rocks
    s.poly([(x - 44, y + 38), (x - 44, y + 26), (x - 26, y + 6), (x - 26, y - 14), (x - 12, y - 34), (x - 6, y - 34), (x - 10, y - 10), (x + 2, y + 8), (x + 0, y + 38)], BLACK)
    for px, py, r in ((8, -14, 7), (18, 6, 6), (26, 24, 9), (42, 32, 7), (10, 30, 6), (12, -32, 4)):
        s.poly([(x + px + np.cos(a) * r, y + py + np.sin(a) * r * 0.9) for a in np.arange(6) * 1.05 + px], BLACK)
    x, y = 3 * W + 128, 2 * W + 128               # priority road
    s.poly([(x, y - 127), (x + 127, y), (x, y + 127), (x - 127, y)], WHITE); s.poly([(x, y - 88), (x + 88, y), (x, y + 88), (x - 88, y)], YELLOW)
    # curve boards: one arrow to the right (mirrored by the mesh for left)
    s.rect(0, 3 * W, W, W, WHITE); y = 3 * W
    s.poly([(20, y), (112, y), (236, y + 128), (112, y + 256), (20, y + 256), (144, y + 128)], RED)
    s.rect(W, 3 * W, W, 128, YELLOW, 10); s.d.rounded_rectangle([(W + 5) * Q, (3 * W + 5) * Q, (2 * W - 5) * Q, (3 * W + 123) * Q], 8 * Q, outline=BLACK, width=6 * Q)
    s.text(W + 128, 3 * W + 64, 'B 308', 82, BLACK, DIN)
    s.rect(W, 3 * W + 128, W, 128, WHITE); s.d.rectangle([(W + 4) * Q, (3 * W + 132) * Q, (2 * W - 4) * Q, (3 * W + 252) * Q], outline=BLACK, width=4 * Q)
    s.text(W + 128, 3 * W + 160, 'B 308', 44, BLACK, COND); s.text(W + 128, 3 * W + 216, '7,5', 62, BLACK, DIN)
    s.rect(2 * W, 3 * W, 128, W, (90, 94, 98))    # fields for number plates of the marshal posts
    for k in range(8):
        i, j = k % 4, k // 4; x, y = 2 * W + i * 128, 3 * W + j * 128
        s.rect(x, y, 128, 128, (236, 120, 24)); s.text(x + 64, y + 66, str(k + 1), 108, WHITE, DIN)
    return s.out(31)


def signs_b():
    s = Sheet((150, 152, 154))
    for k in (0, 1):                              # village: entrance and exit
        x = 512 * k; s.rect(x, 0, 512, 340, YELLOW, 14); s.d.rounded_rectangle([(x + 7) * Q, 7 * Q, (x + 505) * Q, 333 * Q], 10 * Q, outline=BLACK, width=7 * Q)
    s.text(256, 118, 'Bad Oberdorf', 92, BLACK, DIN, stretch=0.84); s.text(256, 212, 'Markt Bad Hindelang', 50, BLACK, DIN, stretch=0.9); s.text(256, 277, 'Landkreis Oberallg\u00e4u', 50, BLACK, DIN, stretch=0.9)
    x = 512; s.text(x + 292, 88, 'Oberjoch', 88, BLACK, DIN, stretch=0.88); s.text(x + 470, 88 + 62, '6 km', 40, BLACK, COND, 'rm')
    s.line([(x + 62, 130), (x + 62, 60)], 15, BLACK); s.poly([(x + 62, 26), (x + 88, 70), (x + 36, 70)], BLACK)
    s.rect(x + 14, 178, 484, 5, BLACK); s.text(x + 256, 256, 'Bad Oberdorf', 88, BLACK, DIN, stretch=0.86); s.line([(x + 30, 322), (x + 482, 192)], 15, RED)
    walks = [('Hirschbachtobel', '45 Min.'), ('Hornkapelle', '20 Min.'), ('Jochschrofen', '2 Std.'), ('Bad Hindelang', '35 Min.')]
    for k, (a, t) in enumerate(walks):            # hiking signs, point to the right
        x, y = 512 * (k % 2), 340 + 100 * (k // 2); s.rect(x, y, 512, 100, (246, 190, 20))
        s.text(x + 24, y + 38, a, 46, BLACK, DIN, 'lm', stretch=0.9); s.text(x + 24, y + 80, 'Bergwanderweg', 24, BLACK, DIN, 'lm'); s.text(x + 436, y + 40, t, 34, BLACK, COND, 'rm')
        s.poly([(x + 452, y), (x + 512, y), (x + 512, y + 100), (x + 452, y + 100), (x + 502, y + 50)], (120, 122, 124))
        s.rect(x + 372, y + 66, 44, 26, WHITE); s.rect(x + 372, y + 75, 44, 8, RED)
    s.rect(0, 540, 512, 250, BROWN, 12); s.d.rounded_rectangle([6 * Q, 546 * Q, 506 * Q, 784 * Q], 9 * Q, outline=WHITE, width=5 * Q)      # tourist sign
    s.poly([(40, 740), (150, 600), (196, 652), (262, 575), (372, 700), (420, 660), (472, 740)], WHITE)
    s.line([(150, 738), (250, 716), (190, 694), (285, 676), (236, 656), (290, 640)], 9, BROWN); s.text(256, 762, 'Jochpass', 44, WHITE, DIN)
    s.rect(512, 540, 512, 140, YELLOW); s.d.rectangle([517 * Q, 545 * Q, 1019 * Q, 675 * Q], outline=BLACK, width=6 * Q)        # way sign, points right
    s.text(536, 588, 'Oberjoch', 66, BLACK, DIN, 'lm'); s.text(536, 645, 'Reutte (A)', 48, BLACK, DIN, 'lm'); s.text(908, 588, '6', 62, BLACK, DIN, 'rm'); s.text(908, 645, '24', 48, BLACK, DIN, 'rm')
    s.poly([(924, 548), (960, 548), (1014, 610), (960, 672), (924, 672), (978, 610)], BLACK)
    s.rect(512, 680, 512, 110, WHITE)             # closed-road barrier: red and white
    for k in range(6):
        s.rect(512 + k * 512 / 6, 680, 512 / 12, 110, RED)
    for k, t in enumerate(('150', '100', '50')):  # painted distance boards
        x, y = k * 256, 790; s.rect(x, y, 256, 234, (238, 236, 226)); s.text(x + 128, y + 84, t, 132, (26, 26, 30), ANTON, stretch=1.05)
        for m in range(3 - k):
            s.poly([(x + 34 + m * 66, y + 216), (x + 74 + m * 66, y + 158), (x + 100 + m * 66, y + 158), (x + 60 + m * 66, y + 216)], RED)
    s.rect(768, 790, 256, 234, (238, 236, 226)); s.text(896, 850, 'POSTEN', 66, RED, ANTON); s.text(896, 955, 'Strecke gesperrt', 40, BLACK, COND)
    return s.out(41)


def cloth():
    """banner in two halves, flags"""
    s = Sheet((232, 226, 210)); cream, red, blue = (236, 229, 208), (172, 30, 30), (24, 62, 128)
    b = Image.new('RGB', (2 * N * Q // 2, 200 * Q // 2), cream); keep = s.im, s.d; s.im = b.resize((2 * N * Q, 200 * Q)); s.d = ImageDraw.Draw(s.im)
    s.rect(0, 0, 2048, 14, red); s.rect(0, 186, 2048, 14, red); s.rect(0, 18, 2048, 4, blue); s.rect(0, 178, 2048, 4, blue)
    s.text(600, 100, 'START / ZIEL', 140, red, ANTON, stretch=1.16); s.text(1530, 102, 'Jochpass-Rennen', 100, blue, ANTON, stretch=1.06)
    for x in (110, 1096, 1956):                   # an edelweiss between the words
        for k in range(8):
            a = k * np.pi / 4; s.poly([(x + np.cos(a) * 46, 100 + np.sin(a) * 46), (x + np.cos(a + 0.3) * 20, 100 + np.sin(a + 0.3) * 20), (x, 100), (x + np.cos(a - 0.3) * 20, 100 + np.sin(a - 0.3) * 20)], blue)
        s.disc(x, 100, 13, (226, 170, 40))
    wide = np.asarray(s.im.resize((2048, 200), Image.LANCZOS)); s.im, s.d = keep
    s.rect(0, 656, 512, 368, (240, 240, 238))     # Bavarian lozenges
    for i in range(-1, 10):
        for j in range(-1, 7):
            x, y = i * 64 + 16, 656 + j * 74; s.poly([(x, y), (x + 32, y - 37), (x + 64, y), (x + 32, y + 37)], (30, 110, 190))
    s.rect(0, 400, 256, 256, (250, 200, 10)); s.rect(256, 400, 256, 256, (14, 74, 160)); s.poly([(256, 610), (466, 400), (512, 400), (512, 446), (302, 656), (256, 656)], (250, 200, 10))
    s.rect(512, 400, 256, 256, (200, 24, 28))
    for i in range(8):
        for j in range(8):
            s.rect(768 + i * 32, 400 + j * 32, 32, 32, (24, 24, 26) if (i + j) % 2 else (240, 238, 232))
    s.rect(512, 656, 512, 368, cream)
    for k, c in enumerate((red, blue, (240, 180, 20), (238, 236, 228), (34, 104, 60), red, blue, (240, 180, 20))):    # bunting colours
        s.rect(512 + k * 64, 656, 64, 184, c)
    for k in range(6):                            # numbers on the kilometre stones
        s.rect(512 + k * 85, 840, 85, 184, (176, 172, 162)); s.text(554 + k * 85, 925, str(k + 1), 104, (38, 36, 34), DIN)
    a = s.out(51, 0.02); a[0:200] = wide[:, :1024] / 255.0; a[200:400] = wide[:, 1024:] / 255.0
    a[400:656] = np.asarray(s.im.resize((N, N), Image.LANCZOS))[400:656] / 255.0
    # brushed paint: uneven cover, runs of the brush; woven ground
    paint = noise(N, 77, 5, 6, (2, 0.5)) * 0.055; weave = (np.sin(np.arange(N) * np.pi / 2)[None] * np.sin(np.arange(N) * np.pi / 2)[:, None]) * 0.02
    return np.clip(a * (1 + paint + weave)[..., None], 0, 1)


# ---- the layers ----------------------------------------------------------------------------------------------
def steel():
    base = 0.66 + 0.035 * noise(N, 1, 6, 5) + 0.03 * noise(N, 2, 4, 6, (0.25, 6))
    pts = R.uniform(0, N, (900, 2)); from_ = np.zeros((N, N), np.float32); from scipy.spatial import cKDTree
    q = np.stack(np.meshgrid(np.arange(N), np.arange(N)), -1).reshape(-1, 2) + noise(N, 8, 3, 30).reshape(-1, 1) * 6
    i = cKDTree(np.r_[tuple(pts + [a, b] for a in (-N, 0, N) for b in (-N, 0, N))]).query(q)[1] % 900
    spangle = R.uniform(-1, 1, 900)[i].reshape(N, N); base += 0.012 * spangle
    stain = np.clip(noise(N, 5, 5, 4, (0.3, 4)) - 0.55, 0, 1) * 0.35
    c = base[..., None] * np.array([0.985, 1.0, 1.01]) * (1 - stain[..., None] * np.array([0.6, 0.8, 1.0]))
    return c, np.dstack([slope(noise(N, 6, 5, 8), 0.8), np.clip(0.46 + 0.07 * noise(N, 7, 5, 6) + 0.05 * spangle + stain * 0.6, 0, 1)])


def cut():
    """sawn ends of logs, four of them"""
    img = np.zeros((N, N, 3), np.float32); rough = np.full((N, N), 0.85, np.float32); H = np.zeros((N, N), np.float32); m = N // 2
    for k in range(4):
        g = np.random.default_rng(60 + k); y, x = np.mgrid[0:m, 0:m].astype(np.float32); cx, cy = m / 2 + g.uniform(-26, 26, 2)
        n1, n2 = noise(m, 70 + k, 4, 2), noise(m, 80 + k, 5, 5); a = np.arctan2(y - cy, x - cx); r = np.hypot(x - cx, y - cy)
        rim = np.hypot(x - m / 2, y - m / 2) / (m / 2)
        rr = r * (1 + 0.05 * n1 + 0.04 * np.sin(a * 2 + k)); t = rr / 6.4 + 1.2 * np.sin(rr / 40 + k)
        ring = np.clip(np.sin(t * 2 * np.pi / 1.6) * 0.5 + 0.5, 0, 1) ** 3
        c = np.array([0.80, 0.62, 0.40]) * (1 - 0.30 * ring[..., None] * np.array([0.7, 1.0, 1.3])) * (1 + 0.06 * n2[..., None])
        heart = np.clip(1 - rim * 1.7, 0, 1)[..., None]; c = c * (1 - 0.22 * heart * np.array([0.6, 1.0, 1.2]))
        crack = np.zeros((m, m), np.float32)
        for _ in range(g.integers(3, 7)):
            b = g.uniform(0, 2 * np.pi); L = g.uniform(0.3, 0.85) * m / 2; p = [(cx + np.cos(b + 0.05 * np.sin(q * 9)) * L * q, cy + np.sin(b + 0.05 * np.sin(q * 9)) * L * q) for q in np.linspace(0.05, 1, 9)]
            cv2.polylines(crack, [np.int32(p).reshape(-1, 1, 2)], False, 1.0, int(g.integers(1, 4)), cv2.LINE_AA)
        saw = np.sin((x * np.cos(0.5 + k) + y * np.sin(0.5 + k)) * 0.55) * 0.02
        c = c * (1 + saw)[..., None] * (1 - 0.75 * crack[..., None]) * (1 - 0.18 * np.clip(n1, 0, 1))[..., None]
        bark = np.clip((rim - 0.93 - 0.012 * n2) / 0.012, 0, 1)[..., None]; c = c * (1 - bark) + np.array([0.20, 0.135, 0.09]) * (0.8 + 0.4 * n2[..., None]) * bark
        j, i = divmod(k, 2); img[j * m:(j + 1) * m, i * m:(i + 1) * m] = c; H[j * m:(j + 1) * m, i * m:(i + 1) * m] = -ring * 0.5 - crack * 4
    return np.clip(img, 0, 1), np.dstack([slope(H, 0.8), rough])


def straw():
    c, h = strands(17000, (36, 120), (1.6, 3.4), 0.34, (0.52, 0.39, 0.18), (0.98, 0.86, 0.55), 3)
    return c, np.dstack([slope(cv2.GaussianBlur(h, (0, 0), 0.8), 1.6), np.full((N, N), 0.88)])


def hay():
    c, h = strands(26000, (30, 150), (1.0, 2.2), 0.16, (0.33, 0.28, 0.13), (0.80, 0.72, 0.42), 4)
    c *= (1 + 0.10 * noise(N, 14, 4, 3, (6, 0.4)))[..., None]
    return np.clip(c, 0, 1), np.dstack([slope(cv2.GaussianBlur(h, (0, 0), 0.8), 1.3), np.full((N, N), 0.92)])


def paint():
    n = noise(N, 21, 6, 4); s = noise(N, 22, 4, 5, (0.3, 8)); speck = np.clip(noise(N, 23, 3, 90) - 1.0, 0, 1)
    c = (0.95 - 0.045 * np.clip(n + 0.2, 0, 2) - 0.05 * np.clip(s, 0, 2) - 0.25 * speck)[..., None] * np.array([1.0, 0.99, 0.965])
    return np.clip(c, 0, 1), np.dstack([slope(noise(N, 24, 4, 12), 0.5), np.clip(0.42 + 0.10 * n + 0.2 * speck, 0, 1)])


LAYERS = {
    'steel': steel,
    'wood': lambda: photo('rough_wood', 0.75, mean=(0.50, 0.465, 0.42)),
    'bark': lambda: photo('knotted_pine_bark', 0.9, mean=(0.36, 0.275, 0.215)),
    'cut': cut,
    'straw': straw,
    'hay': hay,
    'rock': lambda: photo('rock_boulder_dry', 0.7, mean=(0.56, 0.55, 0.52)),
    'paint': paint,
    'signs': lambda: (signs_a(), flat(0.38)),
    'boards': lambda: (signs_b(), flat(0.42)),
    'cloth': lambda: (cloth(), np.dstack([slope(noise(N, 91, 3, 200), 0.6), np.full((N, N), 0.86)])),
}

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True); cache = f'{SRC}/layers'; os.makedirs(cache, exist_ok=True)
    for name in sys.argv[2:] or LAYERS:
        c, r = LAYERS[name](); print(name, c.mean((0, 1)).round(3), r.mean((0, 1)).round(3), flush=True)
        for k, v in (('c', c), ('r', r)):
            cv2.imwrite(f'{cache}/{name}_{k}.png', np.clip(v[..., ::-1] * 255 + 0.5, 0, 255).astype(np.uint8))
    for k, file, sizes in (('c', 'skin', (1024, 512)), ('r', 'relief', (512, 128))):
        col = np.vstack([cv2.imread(f'{cache}/{n}_{k}.png') for n in LAYERS])
        for n, tail in zip(sizes, ('', '-s')):
            im = Image.fromarray(cv2.resize(col, (n, n * len(LAYERS)), interpolation=cv2.INTER_AREA)[..., ::-1]); p = f'{OUT}/{file}{tail}.webp'
            im.save(p, quality=86 if k == 'c' else 88, method=6); print(p, os.path.getsize(p))
