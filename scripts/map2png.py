# Converts mapdump .bin files to PNGs (elevation colours, coastline-faithful).
import sys, numpy as np
from PIL import Image
for f in sys.argv[1:]:
    a = np.fromfile(f, dtype=np.float32).reshape(360, 720, 2)
    h, ct = a[..., 0], a[..., 1]
    img = np.zeros((360, 720, 3), np.uint8)
    sea = h < 0
    d = np.clip(-h / 5000, 0, 1)
    img[sea] = (np.stack([20 + 40 * (1 - d), 50 + 80 * (1 - d), 110 + 100 * (1 - d)], -1)[sea] * (np.where(ct[sea] > 0.5, 1.25, 1)[:, None])).clip(0, 255)
    t = np.clip(h / 4000, 0, 1)
    land = ~sea
    col = np.stack([60 + 180 * t, 140 + 60 * t - 120 * t * t, 60 + 60 * t], -1)
    img[land] = col[land].clip(0, 255)
    img[land & (h < 200)] = (40, 150, 60)
    Image.fromarray(img).save(f.replace('.bin', '.png'))
