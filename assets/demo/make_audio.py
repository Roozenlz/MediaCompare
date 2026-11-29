
import numpy as np, wave, os, math
out = r"D:\code\deepseek\MediaCompare\assets\demo"
sr = 48000
dur = 5.0
t = np.arange(int(sr*dur)) / sr

# 五声音阶琶音
notes = [261.63, 293.66, 329.63, 392.00, 440.00, 523.25, 587.33, 659.25]
sig = np.zeros_like(t)
for i in range(20):
    start = i * 0.25
    f = notes[(i * 3) % len(notes)] * (2 if i % 7 == 3 else 1)
    m = (t >= start) & (t < start + 1.8)
    tt = t[m] - start
    env = np.exp(-tt * 2.6) * (1 - np.exp(-tt * 220))
    tone = np.sin(2*np.pi*f*tt) * 0.6 + np.sin(2*np.pi*f*2*tt) * 0.18 + np.sin(2*np.pi*f*3*tt) * 0.07
    sig[m] += tone * env * 0.30

# 低频铺底
sig += np.sin(2*np.pi*65.4*t) * 0.05 * np.exp(-t*0.5)
# 轻微颤动
sig *= (1 + 0.02*np.sin(2*np.pi*5*t))
sig = sig / (np.max(np.abs(sig)) + 1e-9) * 0.85

def wav(path, data):
    d = np.clip(data, -1, 1)
    pcm = (d * 32767).astype(np.int16)
    with wave.open(path, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes(pcm.tobytes())

# 干净版
clean = sig.copy()
# 加一点空间感（简单梳状延时）
d1 = int(0.08*sr); d2 = int(0.145*sr)
rev = np.zeros_like(clean)
rev[d1:] += clean[:-d1] * 0.28
rev[d2:] += clean[:-d2] * 0.16
clean = clean + rev
clean = clean / (np.max(np.abs(clean))+1e-9) * 0.9
# 音轨已 mux 进 mp4；若需重做，把 wav 写到临时目录再 ffmpeg 合流
wav(os.path.join(out, "_after.wav"), clean)

# 劣化版：低通 + 噪声 + 断续
deg = np.copy(sig)
# 一阶低通
a = 0.06
lp = np.zeros_like(deg)
acc = 0.0
for i in range(len(deg)):
    acc += a * (deg[i] - acc)
    lp[i] = acc
deg = lp
rng = np.random.default_rng(5)
deg = deg + rng.normal(0, 0.055, deg.shape)
deg *= (1 + 0.35*np.sin(2*np.pi*0.7*t))
# 断续（模拟块状失真）
gate = np.ones_like(t)
for i in range(6):
    s = 0.42 + i*0.77
    gate[int(s*sr):int((s+0.055)*sr)] = 0.12
deg *= gate
deg = deg / (np.max(np.abs(deg))+1e-9) * 0.8
wav(os.path.join(out, "_before.wav"), deg)
print("audio ok")
