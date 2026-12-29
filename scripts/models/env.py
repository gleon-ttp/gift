"""Riduce un HDRI (RGBE) per i riflessi della vettura. Uso: env.py in.hdr out.hdr"""
import sys
import numpy as np
raw = open(sys.argv[1], 'rb').read()
head, rest = raw.split(b'\n\n', 1)
size, data = rest.split(b'\n', 1)
_, h, _, w = size.split()
h, w = int(h), int(w)
buf = np.frombuffer(data, np.uint8)
img = np.empty((h, w, 4), np.uint8)
i = 0
for y in range(h):
    i += 4
    for c in range(4):
        x = 0
        while x < w:
            n = int(buf[i]); i += 1
            if n > 128:
                img[y, x:x + n - 128, c] = buf[i]; i += 1; x += n - 128
            else:
                img[y, x:x + n, c] = buf[i:i + n]; i += n; x += n
f = img[..., :3].astype(np.float64) * np.exp2(img[..., 3:].astype(np.float64) - 136)
f = np.minimum(f, 40)
k = w // 256
f = f[:h // k * k, :w // k * k].reshape(h // k, k, w // k, k, 3).mean((1, 3))
# Sotto l'orizzonte c'è asfalto, non cielo: altrimenti i fianchi della vettura brillano dal basso
n = f.shape[0]
el = (n / 2 - np.arange(n) - .5) / n * 180
k = np.clip((el + 4) / 6, 0, 1)[:, None, None]
f = f * k + np.array([.055, .055, .05]) * (1 - k)
m, e = np.frexp(f.max(-1))
o = np.zeros((*f.shape[:2], 4), np.uint8)
o[..., :3] = np.clip(f / np.maximum(np.exp2(e), 1e-9)[..., None] * 256, 0, 255)
o[..., 3] = e + 128
open(sys.argv[2], 'wb').write(b'#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y %d +X %d\n' % f.shape[:2] + o.tobytes())
print(f.shape, f.mean((0, 1)), f.max())
