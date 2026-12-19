// 声纹：提前录一段你的声音，算出你的「声纹」（256 个数）；通话中把每一段话的声纹和它比一比，
// 像的就是你说的。用的是 WeSpeaker 的 ResNet34 声纹模型（约 26MB，第一次用时自动下载到 data/models），
// 在你自己电脑上运行，声音不会发到别的地方。只保存声纹数字，不保存录音。
import fs from "node:fs/promises";
import path from "node:path";

const DATA_DIR = process.env.DATA_DIR || path.resolve("data");
const MODEL_URL =
  process.env.VOICEPRINT_MODEL_URL ||
  "https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34-LM/resolve/main/voxceleb_resnet34_LM.onnx";
const MODEL_FILE = path.join(DATA_DIR, "models", "voxceleb_resnet34_LM.onnx");
const PROFILE_FILE = path.join(DATA_DIR, "voice.json");
const RATE = 16000;

// ---------- Kaldi fbank（和模型训练时用的特征一样：80 维，25ms 一帧，10ms 移动） ----------
const FRAME = 400;
const SHIFT = 160;
const NFFT = 512;
const MELS = 80;
const EPS = 1.1920929e-7;

const hamming = Float32Array.from({ length: FRAME }, (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (FRAME - 1)));
const melOf = (f) => 1127 * Math.log(1 + f / 700);
/** 三角滤波器：melBank[m] = 第 0..255 个频点的权重 */
const melBank = (() => {
  const lo = melOf(20);
  const hi = melOf(RATE / 2);
  const delta = (hi - lo) / (MELS + 1);
  const bank = [];
  for (let m = 0; m < MELS; m++) {
    const left = lo + m * delta;
    const center = left + delta;
    const right = center + delta;
    const w = new Float32Array(NFFT / 2);
    for (let i = 0; i < NFFT / 2; i++) {
      const mel = melOf((i * RATE) / NFFT);
      if (mel > left && mel < right) w[i] = mel <= center ? (mel - left) / (center - left) : (right - mel) / (right - center);
    }
    bank.push(w);
  }
  return bank;
})();

/** 原地 FFT（基 2），re/im 长度为 NFFT */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const ar = re[i + k + len / 2];
        const ai = im[i + k + len / 2];
        const tr = ar * wr - ai * wi;
        const ti = ar * wi + ai * wr;
        re[i + k + len / 2] = re[i + k] - tr;
        im[i + k + len / 2] = im[i + k] - ti;
        re[i + k] += tr;
        im[i + k] += ti;
      }
    }
  }
}

/** 16kHz 16bit 声音 → [帧数, 80] 的 fbank（已减去均值） */
export function fbank(pcm) {
  const frames = pcm.length < FRAME ? 0 : 1 + Math.floor((pcm.length - FRAME) / SHIFT);
  const out = new Float32Array(frames * MELS);
  const re = new Float32Array(NFFT);
  const im = new Float32Array(NFFT);
  const x = new Float32Array(FRAME);
  for (let t = 0; t < frames; t++) {
    let mean = 0;
    for (let i = 0; i < FRAME; i++) mean += (x[i] = pcm[t * SHIFT + i]);
    mean /= FRAME;
    for (let i = 0; i < FRAME; i++) x[i] -= mean;
    for (let i = FRAME - 1; i > 0; i--) x[i] -= 0.97 * x[i - 1];
    x[0] -= 0.97 * x[0];
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < FRAME; i++) re[i] = x[i] * hamming[i];
    fft(re, im);
    const power = new Float32Array(NFFT / 2);
    for (let i = 0; i < NFFT / 2; i++) power[i] = re[i] * re[i] + im[i] * im[i];
    for (let m = 0; m < MELS; m++) {
      const w = melBank[m];
      let e = 0;
      for (let i = 0; i < NFFT / 2; i++) if (w[i]) e += w[i] * power[i];
      out[t * MELS + m] = Math.log(Math.max(e, EPS));
    }
  }
  // 每一维减去整段的平均值（CMN）
  for (let m = 0; m < MELS; m++) {
    let s = 0;
    for (let t = 0; t < frames; t++) s += out[t * MELS + m];
    s /= frames || 1;
    for (let t = 0; t < frames; t++) out[t * MELS + m] -= s;
  }
  return { data: out, frames };
}

// ---------- 模型 ----------
let sessionPromise = null;

async function ensureModel() {
  try {
    await fs.access(MODEL_FILE);
    return;
  } catch {}
  console.log("[声纹] 第一次使用，正在下载声纹模型（约 26MB）...");
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error(`下载声纹模型失败 (HTTP ${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.mkdir(path.dirname(MODEL_FILE), { recursive: true });
  await fs.writeFile(MODEL_FILE + ".part", buf);
  await fs.rename(MODEL_FILE + ".part", MODEL_FILE);
  console.log("[声纹] 模型下载好了");
}

function getSession() {
  sessionPromise ??= (async () => {
    const ort = await import("onnxruntime-node");
    await ensureModel();
    const session = await ort.InferenceSession.create(MODEL_FILE, { intraOpNumThreads: 2 });
    return { ort, session };
  })().catch((err) => {
    sessionPromise = null; // 下次再试（例如网络恢复后）
    throw err;
  });
  return sessionPromise;
}

/** 一段声音（Int16Array，16kHz）→ 归一化的声纹；太短（不到 0.5 秒）返回 null */
export async function embed(pcm) {
  if (pcm.length < RATE / 2) return null;
  const { ort, session } = await getSession();
  const { data, frames } = fbank(pcm);
  const feeds = { [session.inputNames[0]]: new ort.Tensor("float32", data, [1, frames, MELS]) };
  const result = await session.run(feeds);
  const v = Float32Array.from(result[session.outputNames[0]].data);
  return normalize(v);
}

function normalize(v) {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return v.map((x) => x / n);
}

export function cosine(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** 去掉安静的部分（按 30ms 小段的音量），只留说话的声音 */
export function speechOnly(pcm) {
  const step = 480;
  const levels = [];
  for (let i = 0; i + step <= pcm.length; i += step) {
    let e = 0;
    for (let j = i; j < i + step; j++) e += pcm[j] * pcm[j];
    levels.push(e / step);
  }
  const sorted = [...levels].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.1)] ?? 0;
  const loud = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
  // 比背景噪声大 10dB，并且不比最响的部分小 35dB 以上
  const thr = Math.max(floor * 10, loud / 3000);
  const keep = [];
  levels.forEach((e, k) => {
    if (e > thr) keep.push(pcm.subarray(k * step, (k + 1) * step));
  });
  const out = new Int16Array(keep.reduce((n, c) => n + c.length, 0));
  let pos = 0;
  for (const c of keep) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

// ---------- 你的声音样本 ----------
let profile = null;
let profileLoaded = false;

export async function loadProfile() {
  if (!profileLoaded) {
    profileLoaded = true;
    try {
      const saved = JSON.parse(await fs.readFile(PROFILE_FILE, "utf8"));
      if (Array.isArray(saved?.embedding)) profile = { ...saved, embedding: Float32Array.from(saved.embedding) };
    } catch {}
  }
  return profile;
}

export async function profileInfo() {
  const p = await loadProfile();
  return p ? { enrolled: true, seconds: p.seconds, createdAt: p.createdAt, selfCheck: p.selfCheck } : { enrolled: false };
}

/**
 * 用一段录音建立声纹：去掉安静部分，切成 3 秒一段分别算声纹再平均（比整段算一次更稳）
 * @param {Int16Array} pcm 16kHz 录音
 */
export async function enroll(pcm) {
  const speech = speechOnly(pcm);
  const seconds = speech.length / RATE;
  if (seconds < 8) {
    throw new Error(`录到的说话声音只有 ${seconds.toFixed(1)} 秒，请靠近麦克风、大声一点，再录一次（至少要 8 秒的说话声）。`);
  }
  const parts = [];
  for (let i = 0; i + RATE * 2 <= speech.length; i += RATE * 3) parts.push(await embed(speech.subarray(i, i + RATE * 3)));
  const sum = new Float32Array(parts[0].length);
  for (const p of parts) for (let i = 0; i < sum.length; i++) sum[i] += p[i];
  const embedding = normalize(sum);
  // 每一小段和平均声纹有多像：太低说明录音里有别人的声音或噪声很大
  const selfCheck = Math.min(...parts.map((p) => cosine(p, embedding)));
  profile = { embedding, seconds: Math.round(seconds), createdAt: new Date().toISOString(), selfCheck: Number(selfCheck.toFixed(2)) };
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(PROFILE_FILE, JSON.stringify({ ...profile, embedding: Array.from(embedding) }));
  return profileInfo();
}

export async function deleteProfile() {
  profile = null;
  profileLoaded = true;
  await fs.rm(PROFILE_FILE, { force: true });
}

/** 这段声音和你的声纹有多像（-1 ~ 1，一般同一个人 0.5 以上，不同的人 0.3 以下）；没有声纹或太短返回 null */
export async function similarity(pcm) {
  const p = await loadProfile();
  if (!p) return null;
  const v = await embed(pcm);
  return v ? cosine(v, p.embedding) : null;
}

/** 启动时在后台提前加载模型，第一句话就不用等 */
export function warmVoiceprint() {
  loadProfile()
    .then((p) => p && getSession())
    .catch((err) => console.warn("[声纹] 模型加载失败（自动区分说话人照常能用，只是不用声纹）：", err.message));
}
