"""由 AvatarSample_A.vrm 產生改造後的貼圖：
1. 把低領蕾絲內搭改畫成圓領白上衣（依 3D 位置繪製，領口才會剛好貼合脖子）
2. 去除頭髮貼圖中的卡通高光色塊，改成細緻髮絲
用法：python tools/make_textures.py
"""
import io
import json
import os
import struct

import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "character")
blob = open(os.path.join(OUT, "AvatarSample_A.vrm"), "rb").read()
jlen = struct.unpack("<I", blob[12:16])[0]
gltf = json.loads(blob[20:20 + jlen])
binary = blob[28 + jlen:]


def view(i):
    v = gltf["bufferViews"][i]
    o = v.get("byteOffset", 0)
    return binary[o:o + v["byteLength"]]


def accessor(i):
    a = gltf["accessors"][i]
    dt = {5123: np.uint16, 5125: np.uint32, 5126: np.float32}[a["componentType"]]
    n = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[a["type"]]
    d = np.frombuffer(view(a["bufferView"]), dt, offset=a.get("byteOffset", 0), count=a["count"] * n)
    return d.reshape(-1, n) if n > 1 else d


def image(i):
    return Image.open(io.BytesIO(view(gltf["images"][i]["bufferView"]))).convert("RGB")


# 髮色：由髮根到髮尾的明暗（sRGB）。改髮色只要改這裡，再重跑一次
HAIR_ROOT, HAIR_TIP = np.array([25, 23, 26], np.float32), np.array([50, 47, 52], np.float32)
SCALP = np.array([22, 20, 23], np.float32)


def bake_positions(mesh_prefix, size, keep):
    """把每個貼圖像素對應到模型上的 3D 位置，之後就能依實際位置上色。"""
    pos = np.full((size, size, 3), np.nan, np.float32)
    mesh = next(m for m in gltf["meshes"] if m["name"].startswith(mesh_prefix))
    for p in mesh["primitives"]:
        if "SKIN" not in gltf["materials"][p["material"]]["name"]:
            continue
        P = accessor(p["attributes"]["POSITION"])
        UV = accessor(p["attributes"]["TEXCOORD_0"])
        for tri in accessor(p["indices"]).reshape(-1, 3):
            q = P[tri]
            if not keep(q):
                continue
            uv = UV[tri] * size
            x0, y0 = np.floor(uv.min(0) - 2).astype(int).clip(0, size - 1)
            x1, y1 = np.ceil(uv.max(0) + 2).astype(int).clip(0, size - 1)
            a, b, c = uv
            det = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
            if abs(det) < 1e-6:
                continue
            gx, gy = np.meshgrid(np.arange(x0, x1 + 1) + .5, np.arange(y0, y1 + 1) + .5)
            w0 = ((b[1] - c[1]) * (gx - c[0]) + (c[0] - b[0]) * (gy - c[1])) / det
            w1 = ((c[1] - a[1]) * (gx - c[0]) + (a[0] - c[0]) * (gy - c[1])) / det
            w2 = 1 - w0 - w1
            m = (w0 >= -.06) & (w1 >= -.06) & (w2 >= -.06)
            sub = pos[y0:y1 + 1, x0:x1 + 1]
            sub[m] = (w0[..., None] * q[0] + w1[..., None] * q[1] + w2[..., None] * q[2])[m]
    return pos


# ---- 臉：耳朵上方與後方的頭皮改成髮色，轉頭時髮束間才不會露出膚色 ------------------------
face = np.asarray(image(11)).astype(np.float32)
F = face.shape[0]
fp = bake_positions("Face", F, lambda q: True)
fv, fu = np.mgrid[0:F, 0:F] / F
ear = ((fu < .21) | (fu > .79)) & ((fv < .17) | (fv > .88))
scalp = np.nan_to_num(np.clip((fp[..., 1] - 1.398) / .004, 0, 1) * np.clip((fp[..., 2] + .052) / .006, 0, 1), nan=0.0) * ~ear
face = face * (1 - scalp[..., None]) + SCALP * scalp[..., None]
hairline = np.clip((150 - face.mean(-1)) / 40, 0, 1) * (fv < .62) * ~ear  # 原本畫在額頭的深棕髮際線
face = face * (1 - hairline[..., None]) + SCALP * 1.25 * hairline[..., None]
Image.fromarray(face.clip(0, 255).astype(np.uint8)).save(os.path.join(OUT, "face.jpg"), quality=94)

# ---- 上衣 -------------------------------------------------------------------
src = np.asarray(image(15)).astype(np.float32)
S = src.shape[0]
pos = bake_positions("Body", S, lambda q: q[:, 1].min() >= 0.9 and np.abs(q[:, 0]).max() <= 0.26)

x, y, z = pos[..., 0], pos[..., 1], pos[..., 2]
# 圓領：以脖子中軸為中心，沿著皮膚表面往外量距離，超過領口半徑才是衣服。
# 只看高度的話，往後傾的脖子側面會整段被算成衣服
theta_cos = -(z - 0.012) / np.maximum(np.hypot(x, z - 0.012), 1e-6)  # 1 = 正前方，-1 = 正後方（模型面向 -Z）
reach = np.hypot(x, z - 0.012) * 0.75 + (1.30 - y) * 0.65
d = reach - (0.050 + 0.0396 * ((1 + theta_cos) / 2) ** 2)  # > 0 代表在領口以下，單位約為公尺
d = np.where(y > 1.292, -1.0, d)
mask = np.nan_to_num(np.clip(d / 0.0012 + .5, 0, 1), nan=0.0)
rng = np.random.default_rng(4)
fold = np.asarray(Image.fromarray((rng.random((24, 24)) * 255).astype(np.uint8)).resize((S, S), Image.BICUBIC)).astype(np.float32) / 255
shade = 0.95 + (fold - .5) * .06 + (rng.random((S, S)) - .5) * .02
rib = np.nan_to_num((d > 0) & (d < 0.013))
shade = np.where(rib, shade * (0.965 + 0.035 * np.sin(np.arange(S) * 1.6))[None, :], shade)
shade = np.where(np.nan_to_num((d > 0.013) & (d < 0.0148)), shade * .84, shade)
tee = np.array([238, 234, 227], np.float32) * shade[..., None]
# 領口以上若殘留蕾絲的深色就補成膚色；皮膚色調直接烘進貼圖，材質本身維持白色，T 恤才不會染上膚色
skin = np.array([252, 226, 204], np.float32)
dark = np.nan_to_num((src.mean(-1) < 150) & (d <= 0) & (np.abs(x) < .16) & (y > 1.1) & (y < 1.285))
nape = np.nan_to_num(np.clip((165 - src.mean(-1)) / 40, 0, 1) * (y >= 1.285), nan=0.0)  # 後頸髮際線
out = np.where(dark[..., None], skin, src)
neck = np.nan_to_num((d <= 0) & (np.abs(x) < .09) & (y > 1.15)) * .6 * (1 - nape)  # 原圖脖子偏橘，拉近臉的膚色
out = out * (1 - neck[..., None]) + np.array([253, 230, 211], np.float32) * neck[..., None]
# 指甲：把彩繪圖案換成自然的裸粉色
for x0, x1 in ((.3115, .3755), (.6245, .6885)):
    a, b, c, e = int(.788 * S), int(.9995 * S), int(x0 * S), int(x1 * S)
    out[a:b, c:e] = np.array([244, 204, 188], np.float32)


def to_linear(c):
    c = c / 255
    return np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)


def to_srgb(c):
    return np.where(c <= .0031308, c * 12.92, 1.055 * c.clip(0) ** (1 / 2.4) - .055) * 255


out = to_srgb(to_linear(out) * to_linear(np.array([250, 228, 216], np.float32)))
hs = np.maximum(np.nan_to_num(np.clip((y - 1.398) / .004, 0, 1), nan=0.0), nape)[..., None]  # 後腦勺頭皮
out = out * (1 - hs) + SCALP * hs
out = out * (1 - mask[..., None]) + tee * mask[..., None]
Image.fromarray(out.clip(0, 255).astype(np.uint8)).save(os.path.join(OUT, "body_tee.jpg"), quality=93)

# T 恤區域的法線：抹掉原本烘焙的身體起伏，換成鬆軟的布料皺褶
nor = np.asarray(image(16).resize((S, S))).astype(np.float32) / 127.5 - 1
gy, gx = np.mgrid[0:S, 0:S] / S
h = np.zeros((S, S), np.float32)
for _ in range(16):
    ang, cx, cy = rng.uniform(.9, 2.2), rng.uniform(.26, .74), rng.uniform(.2, .45)
    u = (gx - cx) * np.cos(ang) + (gy - cy) * np.sin(ang)
    v = -(gx - cx) * np.sin(ang) + (gy - cy) * np.cos(ang) + .12 * u * u * rng.uniform(-8, 8)
    h += rng.uniform(.4, 1) * np.exp(-(v / rng.uniform(.006, .013)) ** 2 - (u / rng.uniform(.05, .11)) ** 2)
dy, dx = np.gradient(h * 5.0)
cloth = np.stack([-dx, dy, np.ones_like(h)], -1)
nor = nor * (1 - mask[..., None]) + cloth * mask[..., None]
nor /= np.linalg.norm(nor, axis=-1, keepdims=True)
Image.fromarray(((nor + 1) * 127.5).clip(0, 255).astype(np.uint8)).save(os.path.join(OUT, "body_tee_nor.jpg"), quality=93)

# ---- 頭髮 -------------------------------------------------------------------
for n, i in enumerate((20, 24, 25, 26), 1):
    a = np.asarray(image(i if n < 4 else 25)).astype(np.float32)
    H, W = a.shape[:2]
    med = np.median(a, axis=1, keepdims=True)
    t = np.linspace(0, 1, H)
    grad = np.stack([np.polyval(np.polyfit(t, med[:, 0, c], 2), t) for c in range(3)], -1)[:, None] * .90
    base = np.minimum(a, grad * 1.04)
    ramp = grad.mean(-1, keepdims=True)
    detail = (base.mean(-1, keepdims=True) / ramp).clip(.45, 1.05)  # 保留髮束間的深色縫隙
    base = (HAIR_ROOT + (HAIR_TIP - HAIR_ROOT) * t[:, None, None] ** 1.3) * detail
    streak = rng.random((1, W)) * .5 + rng.random((1, W // 4)).repeat(4, 1) * .5
    streak = np.asarray(Image.fromarray((streak.repeat(H, 0) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(.8))).astype(np.float32) / 255
    base *= (0.80 + 0.42 * streak)[..., None]
    Image.fromarray((base + 2).clip(0, 255).astype(np.uint8)).save(os.path.join(OUT, f"hair_0{n}.jpg"), quality=93)
# ---- 針織外套的織紋：一排排 V 形針目 ------------------------------------------------
K, nx, ny = 512, 8, 10
yy, xx = np.mgrid[0:K, 0:K] / K
cx = (xx * nx) % 1 - .5
v = ((yy * ny + np.abs(cx) * 1.15) % 1) - .5
yarn = np.sqrt(np.clip(1 - (v / .46) ** 2, 0, 1)) * (1 - .55 * (np.abs(cx) / .5) ** 6) * (1 - .5 * np.exp(-(cx / .07) ** 2))
yarn += .06 * np.sin((yy * ny * 6 + xx * nx * 5 * np.sign(cx)) * 2 * np.pi) + (rng.random((K, K)) - .5) * .05
dy = (np.roll(yarn, -1, 0) - np.roll(yarn, 1, 0)) * 7
dx = (np.roll(yarn, -1, 1) - np.roll(yarn, 1, 1)) * 7
kn = np.stack([-dx, dy, np.ones_like(yarn)], -1)
kn /= np.linalg.norm(kn, axis=-1, keepdims=True)
Image.fromarray(((kn + 1) * 127.5).astype(np.uint8)).save(os.path.join(OUT, "knit_nor.jpg"), quality=93)
Image.fromarray((np.clip(.62 + .40 * yarn, 0, 1) * 255).astype(np.uint8)).convert("RGB").save(os.path.join(OUT, "knit_ao.jpg"), quality=93)
print("完成", os.listdir(OUT))
