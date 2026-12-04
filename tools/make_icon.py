from PIL import Image, ImageDraw
import os
S = 1024
img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
# diagonal gradient #5b8cff -> #b44cff
grad = Image.new('RGBA', (S, S))
px = grad.load()
for y in range(S):
    for x in range(S):
        t = (x + y) / (2 * S)
        px[x, y] = (int(0x5b + (0xb4 - 0x5b) * t), int(0x8c + (0x4c - 0x8c) * t), 255, 255)
mask = Image.new('L', (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle([40, 40, S - 40, S - 40], radius=230, fill=255)
img.paste(grad, (0, 0), mask)
d = ImageDraw.Draw(img)
w = 86
# ">" chevron
d.line([(300, 330), (500, 512), (300, 694)], fill='white', width=w, joint='curve')
for p in [(300, 330), (500, 512), (300, 694)]:
    d.ellipse([p[0] - w / 2, p[1] - w / 2, p[0] + w / 2, p[1] + w / 2], fill='white')
# "_" underscore
d.rounded_rectangle([560, 652, 760, 652 + w], radius=w // 2, fill='white')
out = os.path.join(os.path.dirname(__file__), '..', 'assets')
os.makedirs(out, exist_ok=True)
img.resize((512, 512), Image.LANCZOS).save(os.path.join(out, 'icon.png'))
img.save(os.path.join(out, 'icon.ico'), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print('ok')
