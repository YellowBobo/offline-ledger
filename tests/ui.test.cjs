"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const C = require("../app/src/main/assets/core.js");
const asset = name => fs.readFileSync(path.join(__dirname, "../app/src/main/assets/", name), "utf8");
function appHarness() {
  const elements = new Map();
  class Element {
    constructor(id = "") { this.id = id; this.value = ""; this.textContent = ""; this.hidden = false; this.disabled = false; this.open = false; this.listeners = {}; this.dataset = {}; this._html = ""; this.classList = { toggle() {} }; }
    addEventListener(type, fn) { (this.listeners[type] || (this.listeners[type] = [])).push(fn); }
    dispatch(type, event = {}) { (this.listeners[type] || []).forEach(fn => fn(Object.assign({ target: this, preventDefault() {} }, event))); }
    get innerHTML() { return this._html; }
    set innerHTML(value) {
      this._html = value;
      for (const match of value.matchAll(/id="([^"]+)"/g)) elements.set(match[1], new Element(match[1]));
      if (this.id === "scope") { const opts = Array.from(value.matchAll(/<option value="([^"]*)"([^>]*)>/g)); const selected = opts.find(m => m[2].includes("selected")); this.value = (selected || opts[0] || [null, ""])[1]; }
    }
    querySelector(selector) { if (selector === 'select[name="trip"]' && this._html.includes('name="trip"')) { const element = new Element("trip-select"); element.value = "KEEP"; return element; } return null; }
    showModal() { this.open = true; } close() { this.open = false; }
  }
  for (const match of asset("index.html").matchAll(/id="([^"]+)"/g)) elements.set(match[1], new Element(match[1]));
  elements.get("status-filter").value = "all"; elements.get("receipt-source").value = "手动粘贴";
  const tabs = ["ledger", "trips", "recognize", "settings"].map(tab => { const e = new Element(); e.dataset.tab = tab; return e; });
  const panels = ["ledger", "trips", "recognize", "settings"].map(tab => elements.get("panel-" + tab));
  const document = {
    getElementById: id => elements.get(id) || null,
    querySelectorAll: selector => selector === "[data-tab]" ? tabs : selector === ".panel" ? panels : []
  };
  const context = { LedgerCore: C, document, console, setTimeout: () => 1, clearTimeout() {}, FormData: function (element) { return element.formData; } };
  context.window = context; vm.createContext(context);
  vm.runInContext(asset("repository.js"), context); vm.runInContext(asset("app.js"), context);
  return {
    context, get: id => elements.get(id), repo: context.LedgerRepository,
    click: id => elements.get(id).dispatch("click"),
    tab: name => tabs.find(t => t.dataset.tab === name).dispatch("click"),
    submit(values) { const f = elements.get("modal-form"); f.formData = new Map(Object.entries(values)); f.dispatch("submit"); },
    tripAction(action, id) { elements.get("trips").dispatch("click", { target: { closest: () => ({ dataset: { tripAction: action, tripId: id } }) } }); },
    detail(id) { elements.get("transactions").dispatch("click", { target: { closest: () => ({ dataset: { tx: id } }) } }); }
  };
}
test("界面启动为空账本且明确预览不持久保存", () => { const a = appHarness(); assert.equal(a.get("net-total").textContent, "¥0.00"); assert.match(a.get("mode-banner").textContent, /刷新即清空/); assert.match(a.get("transactions").innerHTML, /还没有消费记录/); assert.equal(a.get("enable-monitor").disabled, true); });
test("导航切换显示正确页面", () => { const a = appHarness(); a.tab("trips"); assert.equal(a.get("panel-trips").hidden, false); assert.equal(a.get("panel-ledger").hidden, true); });
test("虚构演示数据显式载入并正确计算", () => { const a = appHarness(); a.click("load-demo"); assert.equal(a.repo.read().transactions.length, 5); assert.equal(a.get("net-total").textContent, "¥384.50"); assert.equal(a.get("review-count").textContent, "1 笔"); assert.match(a.get("transactions").innerHTML, /虚构/); });
test("再次载入演示不会覆盖或追加已有账目", () => { const a = appHarness(); a.click("load-demo"); a.click("load-demo"); assert.equal(a.repo.read().transactions.length, 5); assert.match(a.get("toast").textContent, /不会覆盖已有记录/); });
test("识别按钮实际调用解析和入账", () => { const a = appHarness(); a.click("receipt-example"); a.click("parse-receipt"); assert.equal(a.repo.read().transactions.length, 1); assert.match(a.get("receipt-result").textContent, /自动入账/); assert.equal(a.get("receipt-text").value, ""); });
test("手动记账表单提交并更新统计", () => { const a = appHarness(); a.click("add-transaction"); a.submit({ merchant: "手动测试米粉店", amount: "12.50", currency: "CNY", paidAt: "2026-12-13T12:30:00", kind: "EXPENSE", category: "", trip: "AUTO", refundOf: "" }); assert.equal(a.repo.read().transactions.length, 1); assert.equal(a.get("net-total").textContent, "¥12.50"); assert.equal(a.get("modal").open, false); });
test("无效金额显示表单错误且不写入", () => { const a = appHarness(); a.click("add-transaction"); a.submit({ merchant: "测试店", amount: "1.234", currency: "CNY", paidAt: "2026-12-13T12:30:00", kind: "EXPENSE", trip: "AUTO" }); assert.equal(a.repo.read().transactions.length, 0); assert.equal(a.get("modal-error").hidden, false); });
test("新建行程必须经过预览确认才提交", () => { const a = appHarness(); a.click("add-trip"); a.submit({ name: "测试行程", start: "2026-01-10T08:00:00", end: "2026-01-15T18:00:00" }); assert.equal(a.repo.read().trips.length, 0); assert.match(a.get("modal-title").textContent, /确认影响/); a.submit({}); assert.equal(a.repo.read().trips.length, 1); assert.equal(a.get("modal").open, false); });
test("结束行程不新建，后续手动消费自动归日常", () => { const a = appHarness(); a.repo.update(s => C.addTrip(s, { name: "第一段", startAt: new Date("2026-01-10T08:00:00").getTime() })); a.context.onLedgerChanged(); const trip = a.repo.read().trips[0]; a.tripAction("end", trip.id); a.submit({ end: "2026-01-15T18:00:00", next: "" }); a.submit({}); a.click("add-transaction"); a.submit({ merchant: "测试店", amount: "10", currency: "CNY", paidAt: "2026-01-15T18:00:01", kind: "EXPENSE", trip: "AUTO" }); assert.equal(a.repo.read().transactions[0].tripId, null); assert.equal(a.repo.read().trips.length, 1); });
test("归属调整表单覆盖提前购票而不改变原日期", () => { const a = appHarness(); a.click("load-demo"); const s = a.repo.read(), trip = s.trips[0], tx = s.transactions.find(t => t.tripId === null); a.detail(tx.id); const date = new Date(tx.paidAt); const pad = n => String(n).padStart(2, "0"); const iso = date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate()) + "T" + pad(date.getHours()) + ":" + pad(date.getMinutes()) + ":" + pad(date.getSeconds()); a.submit({ merchant: tx.merchant, amount: (tx.amountMinor / 100).toFixed(2), paidAt: iso, category: tx.category, trip: trip.id }); const after = a.repo.read().transactions.find(t => t.id === tx.id); assert.equal(after.tripId, trip.id); assert.equal(after.assignmentMode, "MANUAL"); assert.ok(Math.abs(after.paidAt - tx.paidAt) < 1000); });
test("商家输入正确转义，避免脚本注入界面", () => { const a = appHarness(); a.repo.update(s => C.addTransaction(s, { merchant: '<img src=x onerror="alert(1)">', amount: "1", paidAt: Date.now() }, true)); a.context.onLedgerChanged(); assert.equal(a.get("transactions").innerHTML.includes('<img src=x'), false); assert.match(a.get("transactions").innerHTML, /&lt;img/); });
test("批量选择与批量删除：进入批量、勾选、全选、确认删除", () => {
  const a = appHarness(); a.click("load-demo");
  assert.equal(a.repo.read().transactions.length, 5);
  a.click("batch-toggle");
  assert.equal(a.get("batch-bar").hidden, false);
  assert.equal(a.get("batch-count").textContent, "已选 0 笔");
  const first = a.repo.read().transactions[0].id;
  a.detail(first);
  assert.equal(a.get("batch-count").textContent, "已选 1 笔");
  assert.equal(a.get("modal").open, false);
  a.click("batch-all");
  assert.equal(a.get("batch-count").textContent, "已选 5 笔");
  a.click("batch-delete");
  assert.match(a.get("modal-title").textContent, /批量删除 5 笔记录/);
  a.submit({});
  assert.equal(a.repo.read().transactions.length, 0);
  assert.match(a.get("toast").textContent, /已删除 5 笔记录/);
  assert.equal(a.get("batch-count").textContent, "已选 0 笔");
});
test("预览后并发写入会阻止旧预览覆盖账目", () => { const a = appHarness(); a.click("add-trip"); a.submit({ name: "测试行程", start: "2026-01-10T08:00:00", end: "2026-01-15T18:00:00" }); a.repo.update(s => C.addTransaction(s, { merchant: "另一操作", amount: "1", paidAt: Date.now() }, true)); a.submit({}); assert.equal(a.repo.read().trips.length, 0); assert.equal(a.repo.read().transactions.length, 1); assert.match(a.get("modal-error").textContent, /预览后发生变化/); });
