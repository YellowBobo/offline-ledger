"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const C = require("../app/src/main/assets/core.js");
const root = path.join(__dirname, "..");
const asset = name => fs.readFileSync(path.join(root, "app/src/main/assets", name), "utf8");
const java = name => fs.readFileSync(path.join(root, "app/src/main/java/cn/local/ledger", name), "utf8");
test("清单没有网络权限，只有通知权限", () => { const text = fs.readFileSync(path.join(root, "app/src/main/AndroidManifest.xml"), "utf8"); assert.doesNotMatch(text, /android\.permission\.(INTERNET|ACCESS_NETWORK_STATE|QUERY_ALL_PACKAGES)/); assert.match(text, /allowBackup="false"/); assert.match(text, /usesCleartextTraffic="false"/); });
test("网页资产不发起网络请求或引用远程资源", () => { for (const name of ["core.js", "repository.js", "app.js", "worker.js", "index.html", "app.css", "worker.html"]) { const text = asset(name); assert.doesNotMatch(text, /\bfetch\s*\(|XMLHttpRequest|WebSocket|https?:\/\//, name); } });
test("本地网页外壳阻断联网、任意文件访问和外部导航", () => { const text = java("LocalWebView.java"); assert.match(text, /setBlockNetworkLoads\(true\)/); assert.match(text, /setAllowFileAccess\(false\)/); assert.match(text, /setAllowUniversalAccessFromFileURLs\(false\)/); assert.match(text, /shouldOverrideUrlLoading[\s\S]*?return true/); });
test("原生持久化包含 AES-GCM、Keystore、原子写入和并发版本校验", () => { const text = java("EncryptedStore.java"); for (const expected of ["AES/GCM/NoPadding", "AndroidKeyStore", "getNoBackupFilesDir", "file.startWrite", "file.finishWrite", "file.failWrite", "revision != expectedRevision", "cipher.updateAAD(MAGIC)"]) assert.ok(text.includes(expected), expected); });
test("监测代码仅在授权白名单开启，不包含自动点击操作；截图仅用于本机 OCR 且不落盘", () => { const text = java("ScreenTextService.java"); assert.match(text, /if \(!MonitorControl\.enabled\(this\)\) return/); assert.match(text, /MonitorControl\.packages\(this\)\.contains/); assert.match(text, /isKeyguardLocked/); assert.doesNotMatch(text, /performAction|dispatchGesture|MediaProjection/); assert.match(text, /Build\.VERSION\.SDK_INT < 30/); assert.doesNotMatch(text, /\.compress\(/); const ocr = java("ScreenOcr.java"); assert.doesNotMatch(ocr, /\.compress\(|Bitmap\.createBitmap/); });
test("监测需要可见通知，停止取消通知", () => { const text = java("MonitorControl.java"); assert.match(text, /if \(enabled && !notificationAllowed\(context\)\)/); assert.match(text, /setOngoing\(true\)/); assert.match(text, /cancel\(NOTIFICATION\)/); });
test("单文件预览的脚本和样式 CSP 哈希匹配，不依赖外部文件", () => {
  const text = fs.readFileSync(path.join(root, "行账-离线交互预览.html"), "utf8");
  assert.doesNotMatch(text, /<script src=|<link rel="stylesheet"/);
  const policy = text.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  for (const m of text.matchAll(/<(script|style)>([\s\S]*?)<\/\1>/g)) {
    const hash = "sha256-" + crypto.createHash("sha256").update(m[2]).digest("base64"); assert.ok(policy.includes(hash), "匹配 " + m[1]);
  }
  assert.ok(policy.includes("connect-src 'none'"));
});
function worker(enabled = true) {
  let disk = C.emptyState(); const messages = [];
  const context = { LedgerCore: C, AndroidStore: {
    load: () => JSON.stringify({ ok: true, state: disk }),
    save: (json, expected) => { if (expected !== disk.revision) return JSON.stringify({ ok: false, conflict: true }); disk = JSON.parse(json); disk.revision++; return JSON.stringify({ ok: true }); },
    fingerprint: value => crypto.createHmac("sha256", "worker-test-only").update(value).digest("hex"),
    monitorEnabled: () => enabled, processorStatus: (message, changed) => messages.push({ message, changed }), workerReady() {}
  } };
  context.window = context; vm.createContext(context); vm.runInContext(asset("repository.js"), context); vm.runInContext(asset("worker.js"), context);
  return { send: data => context.receiveScreenText(data), read: () => disk, messages };
}
const observation = () => ({ text: "付款成功\n商家：测试米粉店\n实付金额24.00\n付款时间2026-12-13 12:30:00\n交易单号WORKERTEST123456", source: "test.app", observedAt: new Date("2026-12-13T15:00:00").getTime() });
test("后台文字处理器实际写入和去重，不存原文或原交易标识", () => { const w = worker(); w.send(observation()); w.send(observation()); assert.equal(w.read().transactions.length, 1); assert.equal(w.read().transactions[0].observationCount, 2); assert.equal(JSON.stringify(w.read()).includes("WORKERTEST123456"), false); assert.equal(JSON.stringify(w.read()).includes("付款成功"), false); });
test("关闭监测时后台处理器不写入数据", () => { const w = worker(false); w.send(observation()); assert.equal(w.read().transactions.length, 0); assert.equal(w.messages.length, 0); });
test("敏感页面不会产生账目或保存页面全文", () => { const w = worker(); w.send({ ...observation(), text: "支付密码987654\n" + observation().text }); assert.equal(w.read().transactions.length, 0); assert.equal(JSON.stringify(w.read()).includes("987654"), false); assert.match(w.messages[0].message, /敏感页面/); });
