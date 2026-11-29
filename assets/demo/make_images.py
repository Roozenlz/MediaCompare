# 生成示例图片（处理前/处理后）与视频帧序列。
# 用法：python make_images.py，然后用 ffmpeg 把 frames_raw 合成 mp4。

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
import os, math

out = r"D:\code\deepseek\MediaCompare\assets\demo"
os.makedirs(out, exist_ok=True)
W, H = 1280, 800


def scene(t=0.0):
    """渲染一帧湖畔暮色插画。t 用于动画相位。"""
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    u = xx / W
    v = yy / H

    # 天空：深青 → 暖沙
    top = np.array([0.07, 0.13, 0.16], np.float32)
    mid = np.array([0.22, 0.34, 0.38], np.float32)
    low = np.array([0.82, 0.66, 0.44], np.float32)
    k = np.clip(v / 0.62, 0, 1)[..., None]
    sky = top * (1 - k) + mid * k
    k2 = np.clip((v - 0.28) / 0.34, 0, 1)[..., None]
    sky = sky * (1 - k2) + low * k2

    # 太阳光晕
    cx, cy = 0.76 + 0.02 * math.sin(t * 0.5), 0.40
    g = np.exp(-(((u - cx) ** 2) / 0.020 + ((v - cy) ** 2) / 0.013))
    for c, w in enumerate((1.0, 0.78, 0.44)):
        sky[..., c] = np.clip(sky[..., c] + g * w * 0.95, 0, 1)
    g2 = np.exp(-(((u - cx) ** 2) / 0.0016 + ((v - cy) ** 2) / 0.0010))
    sky = np.clip(sky + g2[..., None] * np.array([1.0, 0.95, 0.80]), 0, 1)

    img = sky.copy()

    # 远山三层
    layers = [
        (0.545, 0.055, 2.1, np.array([0.42, 0.42, 0.44])),
        (0.585, 0.042, 3.4, np.array([0.26, 0.30, 0.31])),
        (0.625, 0.030, 5.0, np.array([0.13, 0.18, 0.18])),
    ]
    for base, amp, freq, col in layers:
        edge = base + amp * np.sin(u * math.pi * freq + 1.1) * 0.6 \
                    + amp * 0.5 * np.sin(u * math.pi * freq * 2.7 + 2.3) \
                    + amp * 0.25 * np.sin(u * math.pi * freq * 6.1)
        m = (v > edge)[..., None]
        img = np.where(m, col[None, None, :] * (0.75 + 0.5 * (0.62 - v)[..., None] * 2), img)

    # 湖面
    ylake = int(0.655 * H)
    refl = img[:ylake][::-1]
    hh = H - ylake
    rip = 1.2 * np.sin((np.arange(hh, dtype=np.float32)[:, None] * 0.55) + t * 2.0)
    src = refl[:hh] * 0.62 + np.array([0.02, 0.05, 0.06], np.float32)
    # 横向波纹扰动
    shift = (2.2 * np.sin(np.arange(hh, dtype=np.float32)[:, None] * 0.13 + t * 1.6)).astype(np.int32)
    xs = (np.arange(W, dtype=np.int32)[None, :] + shift) % W
    src = np.take_along_axis(src, xs[:, :, None].repeat(3, 2), axis=1)
    img[ylake:, :, :] = np.clip(src, 0, 1)

    # 光带
    band = np.exp(-(((u - cx) ** 2) / 0.010)) * (v > 0.655)
    img = np.clip(img + band[..., None] * np.array([0.55, 0.42, 0.22], np.float32), 0, 1)

    base = Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8), "RGB")

    # 前景草叶（提供高频细节，方便观察锐化）
    d = ImageDraw.Draw(base, "RGBA")
    rng = np.random.default_rng(3)
    for i in range(190):
        x0 = rng.uniform(-40, W + 40)
        hgt = rng.uniform(60, 230)
        lean = rng.uniform(-0.55, 0.55)
        y0 = H + 10
        pts = []
        for s in range(0, 15):
            f = s / 14
            pts.append((x0 + lean * hgt * f * f + 5 * math.sin(f * 5 + i), y0 - hgt * f))
        w = 1 if i % 4 else 2
        d.line(pts, fill=(16, 26, 22, 230), width=w)
    for i in range(60):
        x0 = rng.uniform(0, W)
        hgt = rng.uniform(40, 150)
        y0 = H + 6
        d.line([(x0, y0), (x0 + rng.uniform(-30, 30), y0 - hgt)], fill=(30, 44, 36, 190), width=1)
    return base


def degrade(img, blur=True):
    small = img.resize((W // 4, H // 4), Image.BILINEAR).resize((W, H), Image.BILINEAR)
    if blur:
        small = small.filter(ImageFilter.GaussianBlur(2.6))
    a = np.asarray(small).astype(np.float32)
    rng = np.random.default_rng(11)
    a = a + rng.normal(0, 11, a.shape[:2])[..., None]
    a = np.clip((a - 128) * 0.86 + 128 + 6, 0, 255)
    return Image.fromarray(a.astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.3))


def enhance(img):
    a = np.asarray(img).astype(np.float32)
    a = np.clip((a - 128) * 1.14 + 128 - 3, 0, 255)
    o = Image.fromarray(a.astype(np.uint8))
    o = o.resize((int(W * 1.6), int(H * 1.6)), Image.LANCZOS).resize((W, H), Image.LANCZOS)
    return o.filter(ImageFilter.UnsharpMask(radius=2.0, percent=128, threshold=2))


f0 = scene(0.0)
f0.save(os.path.join(out, "_src.jpg"), quality=95)
degrade(f0).save(os.path.join(out, "before.jpg"), quality=64, subsampling=2)
enhance(f0).save(os.path.join(out, "after.jpg"), quality=93, subsampling=0)

# 视频帧序列
fdir = os.path.join(out, "frames_raw")
os.makedirs(fdir, exist_ok=True)
N = 120
for i in range(N):
    fr = scene(i / N * 2 * math.pi)
    fr.save(os.path.join(fdir, "raw_%04d.png" % i))
print("images ok")
