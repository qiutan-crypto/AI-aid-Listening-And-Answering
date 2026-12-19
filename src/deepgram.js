// 把浏览器发来的音频（16kHz 16bit PCM）转发给 Deepgram 实时语音识别，
// 再把识别结果转成简单的 JSON 发回浏览器。API Key 只留在服务器端。
import WebSocket from "ws";
import { loadProfile, similarity } from "./voiceprint.js";

const DEEPGRAM_URL = process.env.DEEPGRAM_URL || "wss://api.deepgram.com/v1/listen";

export function deepgramEnabled() {
  return Boolean(process.env.DEEPGRAM_API_KEY);
}

const RATE = 16000;
const KEEP_SECONDS = 120;

/**
 * 留着最近两分钟的声音，用来给每段话算声纹。
 * 时间和 Deepgram 给的一样：从这条连接收到的第一段声音算起（秒）
 */
class AudioHistory {
  constructor() {
    this.chunks = [];
    this.start = 0; // 第一块的开头是第几个样本
    this.total = 0; // 一共收到多少样本
  }
  push(buf) {
    const pcm = new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length - (buf.length % 2)));
    this.chunks.push(pcm);
    this.total += pcm.length;
    while (this.chunks.length > 1 && this.total - this.start - this.chunks[0].length > KEEP_SECONDS * RATE) {
      this.start += this.chunks.shift().length;
    }
  }
  /** [s, e] 秒的声音 */
  read(s, e) {
    const from = Math.max(this.start, Math.floor(s * RATE));
    const to = Math.min(this.total, Math.floor(e * RATE));
    const out = new Int16Array(Math.max(0, to - from));
    let pos = this.start;
    for (const c of this.chunks) {
      const cs = pos;
      pos += c.length;
      if (pos <= from) continue;
      if (cs >= to) break;
      const a = Math.max(from, cs);
      const b = Math.min(to, pos);
      out.set(c.subarray(a - cs, b - cs), a - from);
    }
    return out;
  }
}

/**
 * 给确认过的一段识别结果里的每个词标上「像不像你的声音」（vp，-1 ~ 1）。
 * 按停顿把词分成小段，每段单独算（太短的往两边多取一点，至少 0.8 秒）
 */
async function scoreWords(words, history) {
  const groups = [];
  for (const w of words) {
    const g = groups[groups.length - 1];
    if (g && w.s - g.e < 0.35) {
      g.words.push(w);
      g.e = w.e;
    } else groups.push({ words: [w], s: w.s, e: w.e });
  }
  for (const g of groups) {
    const pad = Math.max(0, (0.8 - (g.e - g.s)) / 2);
    const sim = await similarity(history.read(g.s - pad, g.e + pad));
    if (sim != null) for (const w of g.words) w.vp = Number(sim.toFixed(3));
  }
}

/**
 * @param {WebSocket} browser
 * @param {{diarize?: boolean, voice?: boolean}} [opts] diarize = 让 Deepgram 听声音自动区分不同的说话人；
 *   voice = 用提前录好的「我的声音」认出哪些话是我说的
 */
export function bridgeToDeepgram(browser, { diarize = false, voice = false } = {}) {
  const params = new URLSearchParams({
    model: process.env.DEEPGRAM_MODEL || "nova-3",
    language: process.env.DEEPGRAM_LANGUAGE || "en",
    encoding: "linear16",
    sample_rate: "16000",
    channels: "1",
    interim_results: "true",
    smart_format: "true",
    punctuate: "true",
    endpointing: "300",
    // Deepgram 允许的最小值：安静 1 秒就算这句说完了
    utterance_end_ms: "1000",
  });
  if (diarize) params.set("diarize", "true");

  const upstream = new WebSocket(`${DEEPGRAM_URL}?${params}`, {
    headers: { Authorization: `Token ${process.env.DEEPGRAM_API_KEY}` },
  });

  const pending = [];
  const sendToBrowser = (obj) => {
    if (browser.readyState === WebSocket.OPEN) browser.send(JSON.stringify(obj));
  };
  const history = voice ? new AudioHistory() : null;
  let useVoice = false;
  if (voice) loadProfile().then((p) => (useVoice = Boolean(p)));
  // 算声纹要一点时间：消息按顺序一个个发，免得后面的结果跑到前面
  let queue = Promise.resolve();

  // Deepgram 在 10 秒没收到音频时会断开，安静时发 KeepAlive
  const keepAlive = setInterval(() => {
    if (upstream.readyState === WebSocket.OPEN) {
      upstream.send(JSON.stringify({ type: "KeepAlive" }));
    }
  }, 5000);

  let audioBytes = 0;
  const statsTimer = setInterval(() => {
    if (audioBytes === 0) console.log("[Deepgram] 还没有收到浏览器发来的声音");
  }, 15000);

  upstream.on("open", () => {
    console.log("[Deepgram] 已连接，开始识别");
    for (const chunk of pending.splice(0)) upstream.send(chunk);
    sendToBrowser({ type: "ready" });
  });

  upstream.on("message", (raw) => {
    queue = queue.then(() => handleMessage(raw)).catch((err) => console.warn("[声纹] 计算出错：", err.message));
  });

  async function handleMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (msg.type === "Results") {
      const alt = msg.channel?.alternatives?.[0];
      const text = alt?.transcript ?? "";
      // 在终端里也显示识别结果，方便排查；自动区分说话人时标出 Deepgram 给的说话人编号
      if (msg.is_final && text) {
        const ids = [...new Set((alt?.words ?? []).map((w) => w.speaker).filter((x) => x != null))];
        console.log("[识别]", diarize ? `(说话人 ${ids.length ? ids.join("/") : "?"}) ${text}` : text);
      }
      const words = (alt?.words ?? []).map((w) => ({ w: w.punctuated_word || w.word, s: w.start, e: w.end, sp: w.speaker }));
      // 只给确认过的结果算声纹（临时结果要尽快显示）
      if (useVoice && msg.is_final && words.length) await scoreWords(words, history);
      sendToBrowser({
        type: "transcript",
        text,
        isFinal: Boolean(msg.is_final),
        speechFinal: Boolean(msg.speech_final),
        // 这段文字在音频里的位置（秒，从这条连接收到的第一段声音算起），回顾时回放录音用
        start: Number(msg.start) || 0,
        duration: Number(msg.duration) || 0,
        // 每个单词的时间：单麦克风模式下按「按住空格」的时间一个词一个词地分出「我」和「对方」
        // sp = Deepgram 听出来的说话人编号（打开「自动区分说话人」时才有）
        // vp = 这个词像不像你提前录的声音（有「我的声音」时才有）
        words,
      });
    } else if (msg.type === "UtteranceEnd") {
      sendToBrowser({ type: "utterance_end" });
    }
  }

  upstream.on("unexpected-response", (_req, res) => {
    console.log(`[Deepgram] 连接被拒绝 (HTTP ${res.statusCode})，请检查 DEEPGRAM_API_KEY`);
    sendToBrowser({ type: "error", message: `Deepgram 连接失败 (HTTP ${res.statusCode})，请检查 DEEPGRAM_API_KEY` });
    browser.close();
  });
  upstream.on("error", (err) => {
    sendToBrowser({ type: "error", message: `Deepgram 错误: ${err.message}` });
  });
  upstream.on("close", (code, reason) => {
    clearInterval(keepAlive);
    clearInterval(statsTimer);
    console.log(`[Deepgram] 连接关闭 (${code}${reason?.length ? " " + reason : ""})，共收到声音 ${Math.round(audioBytes / 32000)} 秒`);
    if (browser.readyState === WebSocket.OPEN) browser.close();
  });

  browser.on("message", (data, isBinary) => {
    if (!isBinary) return;
    audioBytes += data.length;
    history?.push(data);
    if (upstream.readyState === WebSocket.OPEN) upstream.send(data);
    else if (upstream.readyState === WebSocket.CONNECTING) pending.push(data);
  });

  browser.on("close", () => {
    clearInterval(keepAlive);
    clearInterval(statsTimer);
    if (upstream.readyState === WebSocket.OPEN) {
      upstream.send(JSON.stringify({ type: "CloseStream" }));
      upstream.close();
    } else if (upstream.readyState === WebSocket.CONNECTING) {
      upstream.terminate();
    }
  });
}
