// 放到网上时的访问密码：设置了 APP_PASSWORD 就要求先登录，免得别人拿到网址就用你的 API Key。
// 登录后在浏览器里存一个 cookie（密码的 HMAC，不是密码本身），网页请求和语音识别的 WebSocket 都会带上它。
import crypto from "node:crypto";

const COOKIE = "aid_session";
const MAX_AGE_DAYS = 30;

export function passwordEnabled() {
  return Boolean(process.env.APP_PASSWORD);
}

function sessionToken() {
  return crypto.createHmac("sha256", process.env.APP_PASSWORD).update("aid-session-v1").digest("hex");
}

function sameText(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function readCookie(req, name) {
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return "";
}

/**
 * 在这台电脑上直接打开（http://localhost）的请求：不用密码。
 * 经过 Cloudflare 隧道进来的请求虽然也是从本机的 cloudflared 发来的，但 Cloudflare 一定会加上 Cf-Connecting-Ip
 */
function isLocal(req) {
  const ip = req.socket?.remoteAddress || "";
  const loopback = ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
  return loopback && !req.headers["cf-connecting-ip"] && !req.headers["cf-ray"];
}

/** 这个请求（普通请求或 WebSocket 握手）有没有登录 */
export function isAuthed(req) {
  return !passwordEnabled() || isLocal(req) || sameText(readCookie(req, COOKIE), sessionToken());
}

const loginPage = (error = "") => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>登录 · 英语对话助手</title>
<style>
  body { font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; background: #f5f6f8; display: grid; place-items: center; min-height: 100vh; margin: 0; }
  form { background: #fff; padding: 28px; border-radius: 12px; box-shadow: 0 2px 12px rgba(0,0,0,.08); width: min(320px, 90vw); }
  h1 { font-size: 18px; margin: 0 0 16px; }
  input, button { width: 100%; box-sizing: border-box; font-size: 16px; padding: 10px; border-radius: 8px; }
  input { border: 1px solid #ccd; margin-bottom: 12px; }
  button { border: 0; background: #2563eb; color: #fff; cursor: pointer; }
  .err { color: #c00; font-size: 14px; margin: 0 0 12px; }
</style></head>
<body><form method="post" action="/login">
  <h1>英语对话助手</h1>
  ${error ? `<p class="err">${error}</p>` : ""}
  <input type="password" name="password" placeholder="访问密码" autofocus required />
  <button type="submit">进入</button>
</form></body></html>`;

/** 挂在 express 上：登录页 + 其它所有页面和接口都要求先登录 */
export function installAuth(app, express) {
  if (!passwordEnabled()) return;
  app.get("/login", (_req, res) => res.type("html").send(loginPage()));
  app.post("/login", express.urlencoded({ extended: false }), async (req, res) => {
    if (!sameText(req.body?.password ?? "", process.env.APP_PASSWORD)) {
      // 密码错了多等一秒，让人没法很快地一个个试
      await new Promise((r) => setTimeout(r, 1000));
      res.status(401).type("html").send(loginPage("密码不对，请再试一次。"));
      return;
    }
    const secure = req.secure || req.headers["x-forwarded-proto"] === "https";
    res.setHeader(
      "Set-Cookie",
      `${COOKIE}=${sessionToken()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE_DAYS * 86400}${secure ? "; Secure" : ""}`,
    );
    res.redirect(303, "/");
  });
  app.use((req, res, next) => {
    if (isAuthed(req)) return next();
    if (req.method === "GET" && !req.path.startsWith("/api/")) res.redirect(303, "/login");
    else res.status(401).json({ error: "请先登录（刷新网页，输入访问密码）" });
  });
}
