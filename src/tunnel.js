// Cloudflare Tunnel：程序还在你电脑上运行，cloudflared 给它一个 https 网址，手机、别的电脑也能打开。
// .env 里 TUNNEL=on 启用。默认是免费的「快速隧道」（网址 xxx.trycloudflare.com，每次启动都会变）；
// 有自己的域名时，在 Cloudflare 后台建好隧道，把令牌填到 TUNNEL_TOKEN、网址填到 PUBLIC_URL，网址就固定了。
import { spawn } from "node:child_process";

let publicUrl = process.env.PUBLIC_URL || "";
let current = null;
let cleanupInstalled = false;

export function tunnelEnabled() {
  return /^(on|1|true|yes)$/i.test(process.env.TUNNEL || "") || Boolean(process.env.TUNNEL_TOKEN);
}

/** 外网能打开的网址（还没建好时是空字符串） */
export function tunnelUrl() {
  return publicUrl;
}

/** 启动 cloudflared；它退出时自动重启（例如电脑睡眠后网络断了） */
export function startTunnel(port) {
  const args = process.env.TUNNEL_TOKEN
    ? ["tunnel", "--no-autoupdate", "run", "--token", process.env.TUNNEL_TOKEN]
    : ["tunnel", "--no-autoupdate", "--url", `http://localhost:${port}`];
  const quick = !process.env.TUNNEL_TOKEN;
  let child;
  try {
    child = spawn(process.env.CLOUDFLARED || "cloudflared", args, { stdio: ["ignore", "pipe", "pipe"] });
  } catch (err) {
    reportMissing(err);
    return;
  }
  const onOutput = (buf) => {
    const m = buf.toString().match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (quick && m && m[0] !== publicUrl) {
      publicUrl = m[0];
      console.log(`\n  外网网址: ${publicUrl}   （手机、别的电脑用这个打开，需要输入访问密码；每次启动都会变）\n`);
    }
  };
  child.stdout.on("data", onOutput);
  child.stderr.on("data", onOutput);
  child.on("error", reportMissing);
  child.on("exit", (code) => {
    if (child.missing) return;
    if (quick) publicUrl = "";
    console.warn(`[隧道] cloudflared 退出了（${code}），5 秒后重新连接`);
    setTimeout(() => startTunnel(port), 5000);
  });
  if (!quick && publicUrl) console.log(`\n  外网网址: ${publicUrl}\n`);
  current = child;
  if (!cleanupInstalled) {
    cleanupInstalled = true;
    // 程序关掉时（关窗口、Ctrl+C）把 cloudflared 也关掉
    process.on("exit", () => current?.kill());
    for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(sig, () => process.exit(0));
  }

  function reportMissing(err) {
    if (err?.code !== "ENOENT") return console.warn("[隧道] 启动失败：", err?.message || err);
    if (child) child.missing = true;
    console.warn(
      "[隧道] 没有找到 cloudflared，外网网址没有建好（本机 http://localhost 照常能用）。安装方法：\n" +
        "       Mac：brew install cloudflared    Windows：winget install --id Cloudflare.cloudflared\n" +
        "       装好后重新启动程序。",
    );
  }
}
