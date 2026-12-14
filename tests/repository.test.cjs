"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const C = require("../app/src/main/assets/core.js");
const repositoryCode = fs.readFileSync(path.join(__dirname, "../app/src/main/assets/repository.js"), "utf8");
function setup(native) { const context = { LedgerCore: C }; context.window = context; if (native) context.AndroidStore = native; vm.createContext(context); vm.runInContext(repositoryCode, context); return context.LedgerRepository; }
const txInput = { merchant: "测试米粉店", amount: "24.00", paidAt: new Date("2026-12-13T12:30:00").getTime() };
test("浏览器预览只在页面内存保存，重建上下文清空", () => { const r = setup(); r.update(s => C.addTransaction(s, txInput, true)); assert.equal(r.read().transactions.length, 1); assert.equal(setup().read().transactions.length, 0); });
test("浏览器读取返回副本，外部修改不污染账本", () => { const r = setup(); r.read().transactions.push({ bad: true }); assert.equal(r.read().transactions.length, 0); });
test("失败的复合操作不部分提交", () => { const r = setup(); assert.throws(() => r.update(s => { C.addTransaction(s, txInput, true); throw new Error("abort"); })); assert.equal(r.read().transactions.length, 0); assert.equal(r.read().revision, 0); });
test("缺失原生账本只初始化空账本，不丢已有错误数据", () => { const r = setup({ load: () => JSON.stringify({ ok: true, state: null }) }); assert.equal(r.read().transactions.length, 0); });
test("原生读取失败明确报错，不静默回退内存", () => { const r = setup({ load: () => JSON.stringify({ ok: false, error: "密钥失效" }) }); assert.throws(() => r.read(), /密钥失效/); });
test("原生保存失败不伪装成功", () => { const r = setup({ load: () => JSON.stringify({ ok: true, state: C.emptyState() }), save: () => JSON.stringify({ ok: false, error: "空间已满" }) }); assert.throws(() => r.update(s => C.addTransaction(s, txInput, true)), /空间已满/); });
test("原生 CAS 冲突重新读取并保留另一写入", () => {
  let disk = C.emptyState(), first = true, saves = 0;
  const r = setup({ load: () => JSON.stringify({ ok: true, state: disk }), save: (text, expected) => {
    saves++;
    if (first) { first = false; C.addTransaction(disk, { ...txInput, merchant: "另一写入" }, true); disk.revision++; return JSON.stringify({ ok: false, conflict: true }); }
    assert.equal(expected, disk.revision); disk = JSON.parse(text); disk.revision++; return JSON.stringify({ ok: true });
  } });
  r.update(s => C.addTransaction(s, txInput, true)); assert.equal(saves, 2); assert.equal(disk.transactions.length, 2); assert.equal(disk.revision, 2);
});
test("持续冲突有限重试，不无限阻塞", () => { let count = 0; const r = setup({ load: () => JSON.stringify({ ok: true, state: C.emptyState() }), save: () => { count++; return JSON.stringify({ ok: false, conflict: true }); } }); assert.throws(() => r.update(s => C.addTransaction(s, txInput, true)), /正在被另一操作更新/); assert.equal(count, 4); });
test("原生去重摘要由本机接口生成，不持久化原交易标识", () => { const r = setup({ fingerprint: text => "hmac:" + text.length }); assert.equal(r.fingerprint("test-sensitive-id"), "hmac:17"); });
