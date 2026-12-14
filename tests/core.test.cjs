"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const C = require("../app/src/main/assets/core.js");
const at = s => new Date(s).getTime();
const START = at("2026-01-10T08:00:00"), END = at("2026-01-15T18:00:00");
const observed = at("2026-12-13T15:00:00");
const hash = value => crypto.createHmac("sha256", "test-only-key").update(value).digest("hex");
function fixture() { const s = C.emptyState(); const trip = C.addTrip(s, { name: "测试行程", startAt: START, endAt: END }); return { s, trip }; }
function expense(s, time = START + 1000, more = {}) { return C.addTransaction(s, Object.assign({ merchant: "测试米粉店", amount: "24.00", paidAt: time }, more), true); }
function receipt(more = {}) { return Object.assign({ merchant: "测试米粉店", amountMinor: 2400, paidAt: observed - 1000, observedAt: observed, source: "test-payment-app", kind: "EXPENSE", currency: "CNY", flags: [], status: "POSTED", timeApprox: false, transactionToken: "PAYTEST123456" }, more); }

test("金额按整数最小单位转换，不使用浮点累计", () => { assert.equal(C.moneyToMinor("0.01"), 1); assert.equal(C.moneyToMinor("0.29"), 29); assert.equal(C.moneyToMinor("1,234.5"), 123450); });
test("拒绝无效金额、负数、零和超精度", () => { for (const v of ["-1", "0", "1.234", "NaN", "1,23", "1e3", "90071992547409910"]) assert.throws(() => C.moneyToMinor(v)); });
test("左闭右开：起点归行程，终点归日常", () => { const { s, trip } = fixture(); assert.equal(C.autoTrip(s, START), trip.id); assert.equal(C.autoTrip(s, END), null); assert.equal(C.autoTrip(s, START - 1), null); });
test("相邻行程不重叠：终点归下一行程", () => { const { s } = fixture(); const next = C.addTrip(s, { name: "第二段", startAt: END, endAt: END + 10000 }); assert.equal(C.autoTrip(s, END), next.id); });
test("拒绝重叠行程和反向时间", () => { const { s } = fixture(); assert.throws(() => C.addTrip(s, { name: "冲突", startAt: START + 1 })); assert.throws(() => C.addTrip(s, { name: "反向", startAt: END + 1, endAt: END })); });
test("过去起点重算已有自动账目", () => { const s = C.emptyState(); const tx = expense(s); assert.equal(tx.tripId, null); const trip = C.addTrip(s, { name: "补建", startAt: START, endAt: END }); assert.equal(tx.tripId, trip.id); });
test("未来起点前仍归日常", () => { const { s } = fixture(); assert.equal(expense(s, START - 5000).tripId, null); });
test("提前购票人工归行程，不修改付款时间", () => { const { s, trip } = fixture(); const tx = expense(s, START - 7 * 86400000); C.assign(s, tx.id, trip.id); assert.equal(tx.paidAt, START - 7 * 86400000); assert.equal(tx.tripId, trip.id); assert.equal(tx.assignmentMode, "MANUAL"); });
test("人工日常锁定不会被补建或边界重算覆盖", () => { const { s, trip } = fixture(); const tx = expense(s); C.assign(s, tx.id, null); C.changeTrip(s, trip.id, { startAt: START - 10000 }); assert.equal(tx.tripId, null); assert.equal(tx.assignmentMode, "MANUAL"); });
test("恢复自动归属后重新按付款时间匹配", () => { const { s, trip } = fixture(); const tx = expense(s); C.assign(s, tx.id, null); C.restoreAuto(s, tx.id); assert.equal(tx.tripId, trip.id); });
test("结束不新建后续归日常；历史补录仍归原行程", () => { const s = C.emptyState(); const trip = C.addTrip(s, { name: "进行中", startAt: START }); C.endTrip(s, trip.id, END, ""); assert.equal(expense(s, END + 1).tripId, null); assert.equal(expense(s, START + 1).tripId, trip.id); });
test("结束并新建使用无缝边界", () => { const s = C.emptyState(); const trip = C.addTrip(s, { name: "第一段", startAt: START }); const next = C.endTrip(s, trip.id, END, "第二段"); assert.equal(expense(s, END).tripId, next.id); C.validateState(s); });
test("区间预览不修改原状态", () => { const { s, trip } = fixture(); const tx = expense(s, END + 1); const p = C.preview(s, copy => C.changeTrip(copy, trip.id, { endAt: END + 10000 })); assert.equal(p.affectedCount, 1); assert.equal(tx.tripId, null); assert.equal(s.trips[0].endAt, END); });
test("取消行程默认保留账目，不删除消费", () => { const { s, trip } = fixture(); const tx = expense(s); C.cancelTrip(s, trip.id, END, false); assert.equal(s.transactions.length, 1); assert.equal(tx.tripId, trip.id); assert.equal(C.tripPhase(trip, END), "已取消"); });
test("取消并转日常仅影响未人工锁定记录", () => { const { s, trip } = fixture(); const a = expense(s), b = expense(s, START + 2000); C.assign(s, b.id, trip.id); C.cancelTrip(s, trip.id, END, true); assert.equal(a.tripId, null); assert.equal(a.assignmentMode, "MANUAL"); assert.equal(b.tripId, trip.id); });
test("分类规则优先于内置词典，且不追改历史", () => { const s = C.emptyState(); const tx = expense(s); assert.equal(tx.category, "餐饮"); C.editTransaction(s, tx.id, { category: "购物", rule: true }); assert.equal(expense(s).category, "购物"); assert.equal(tx.categoryReason, "本笔人工指定"); });
test("未知商家允许未分类，不虚构商家类型", () => { const s = C.emptyState(); assert.equal(expense(s, START, { merchant: "匿名收款方" }).category, "未分类"); });
test("待复核不计已入账汇总", () => { const s = C.emptyState(); const tx = expense(s); tx.status = "REVIEW"; const b = C.totals(s).CNY; assert.equal(b.net, 0); assert.equal(b.review, 2400); });
test("不同币种分桶，不自动使用汇率", () => { const s = C.emptyState(); expense(s); expense(s, START, { currency: "USD", amount: "1.00" }); assert.equal(C.totals(s).CNY.net, 2400); assert.equal(C.totals(s).USD.net, 100); });
test("退款关联原支出并继承归属，现金流时间保持实际日期", () => { const { s, trip } = fixture(); const original = expense(s); const r = expense(s, END + 86400000, { kind: "REFUND", refundOf: original.id, amount: "4.00" }); assert.equal(r.tripId, trip.id); assert.equal(r.paidAt, END + 86400000); assert.equal(C.totals(s).CNY.net, 2000); });
test("累计退款超过原支出时拒绝保存", () => { const s = C.emptyState(); const original = expense(s); expense(s, START, { kind: "REFUND", refundOf: original.id, amount: "20.00" }); assert.throws(() => expense(s, START, { kind: "REFUND", refundOf: original.id, amount: "5.00" })); });
test("资金往来不计净消费", () => { const s = C.emptyState(); expense(s, START, { kind: "MOVEMENT", amount: "100.00" }); assert.equal(C.totals(s).CNY.net, 0); assert.equal(C.totals(s).CNY.movement, 10000); });
test("明确付款文字提取金额、商家、时间、标识", () => { const p = C.parseReceipt("付款成功\n商家名称：测试米粉店\n实付金额：24.00元\n付款时间：2026-12-13 12:30:00\n交易单号：PAYTEST123456", observed, "test"); assert.equal(p.ok, true); assert.equal(p.receipt.amountMinor, 2400); assert.equal(p.receipt.merchant, "测试米粉店"); assert.equal(p.receipt.status, "POSTED"); assert.equal(p.receipt.paidAt, at("2026-12-13T12:30:00")); });
test("支持日期和商家字段换行", () => { const p = C.parseReceipt("付款成功\n商家名称\n测试米粉店\n实付金额\n24.00\n付款时间\n2026年12月13日 12时30分00秒", observed); assert.equal(p.ok, true); assert.equal(p.receipt.merchant, "测试米粉店"); assert.equal(p.receipt.timeApprox, false); });
test("失败、待付款、支付中不入账", () => { for (const status of ["支付失败", "待付款", "支付中", "交易关闭"]) assert.equal(C.parseReceipt(status + "\n实付金额24.00", observed).ok, false); });
test("密码和验证码页面跳过", () => { for (const word of ["支付密码", "验证码", "付款码"]) assert.equal(C.parseReceipt("付款成功\n" + word + "123456\n实付金额24", observed).ok, false); });
test("缺少原付款时间进入待复核", () => { const p = C.parseReceipt("支付成功\n商家：测试米粉店\n实付24.00", observed); assert.equal(p.ok, true); assert.equal(p.receipt.timeApprox, true); assert.equal(p.receipt.status, "REVIEW"); });
test("缺少商家不编造，待复核", () => { const p = C.parseReceipt("支付成功\n实付24.00\n2026-12-13 12:30:00", observed); assert.equal(p.receipt.merchant, "未知收款方"); assert.equal(p.receipt.status, "REVIEW"); });
test("订单号不作为强支付标识", () => { const p = C.parseReceipt("支付成功\n商家：测试米粉店\n实付24.00\n2026-12-13 12:30:00\n订单号：ORDER123456", observed); assert.equal(p.receipt.transactionToken, null); assert.equal(p.receipt.status, "REVIEW"); });
test("不把优惠与账户余额当实付", () => { const p = C.parseReceipt("付款成功\n商家：测试店\n优惠10.00元\n账户余额200.00元\n实付24.00\n2026-12-13 12:30:00", observed); assert.equal(p.receipt.amountMinor, 2400); });
test("多个金额或多笔详情拒绝拼凑", () => { assert.equal(C.parseReceipt("支付成功\n实付24\n支付成功\n实付30", observed).ok, false); });
test("实付金额唯一时优先于其他金额标签", () => { const p = C.parseReceipt("交易成功\n付款金额30.00\n实付金额24.00\n2026-12-13 12:30:00", observed); assert.equal(p.ok, true); assert.equal(p.receipt.amountMinor, 2400); });
test("真实样本：微信账单详情按无标签金额与商户全称解析", () => {
  const text = "支付成功\n-12.00\n当前状态 支付成功\n支付时间 2026年12月8日 11:09:26\n商品 示例美食铺\n商户全称 示例文化科技有限公司\n收单机构 拉卡拉支付股份有限公司\n支付方式 示例银行储蓄卡(0000)\n交易单号 0000000000000000000000000001\n商户单号 0000000000000001";
  const p = C.parseReceipt(text, observed, "com.tencent.mm");
  assert.equal(p.ok, true);
  assert.equal(p.receipt.amountMinor, 1200);
  assert.equal(p.receipt.merchant, "示例文化科技有限公司");
  assert.equal(p.receipt.paidAt, at("2026-12-08T11:09:26"));
  assert.equal(p.receipt.transactionToken, "0000000000000000000000000001");
  assert.equal(p.receipt.status, "POSTED");
});
test("真实样本：支付宝账单详情按商品说明与无标签金额解析", () => {
  const text = "-72.88\n交易成功\n支付时间 2026-12-13 16:51:40\n付款方式 余额宝\n商品说明 示例烤鹅店外卖订单\n账单分类 餐饮美食";
  const p = C.parseReceipt(text, at("2026-12-13T17:00:00"), "com.eg.android.AlipayGphone");
  assert.equal(p.ok, true);
  assert.equal(p.receipt.amountMinor, 7288);
  assert.equal(p.receipt.merchant, "示例烤鹅店外卖订单");
  assert.equal(p.receipt.paidAt, at("2026-12-13T16:51:40"));
  assert.equal(p.receipt.status, "POSTED");
});
test("商家标签换行不会把按钮文字当商户", () => {
  const p = C.parseReceipt("交易成功\n商家\n查看往来记录\n-12.00\n支付时间 2026-12-13 12:30:00", at("2026-12-13T13:00:00"));
  assert.equal(p.ok, true); assert.equal(p.receipt.merchant, "未知收款方"); assert.equal(p.receipt.status, "REVIEW");
});
test("页面账单分类映射为消费类别", () => {
  const p = C.parseReceipt("-72.88\n交易成功\n支付时间 2026-12-13 16:51:40\n商品说明 示例烤鹅店外卖订单\n账单分类 餐饮美食", at("2026-12-13T17:00:00"));
  assert.equal(p.receipt.categoryHint, "餐饮");
  const s = C.emptyState(); C.addTransaction(s, p.receipt, false);
  assert.equal(s.transactions[0].category, "餐饮"); assert.equal(s.transactions[0].categoryManual, false);
});
test("真实样本：支付宝繁体账单详情跨行标签与账单分类", () => {
  const text = "淘宝闪购\n-72.88\n交易成功\n支付時間\n2026-12-13 16:51:40\n付款方式\n餘額寶 \n商品說明\n示例烤鹅店外卖订单\n支付獎勵\n[已领取5积分]\n更多\n賬單管理\n為閣下統計了最近的消費趨勢，立即查看分析~\n賬單分類\n餐飲美食\n標籤\n請選擇\n為您推薦\n三餐\n计入收支\n備註\n添加\n聯繫商家\n查看往來記錄\nAA收款\n往來流水證明\n申請電子回單\n對此訂單有疑問\n賬單詳情";
  const p = C.parseReceipt(text, at("2026-12-13T17:00:00"), "com.eg.android.AlipayGphone");
  assert.equal(p.ok, true);
  assert.equal(p.receipt.amountMinor, 7288);
  assert.equal(p.receipt.merchant, "示例烤鹅店外卖订单");
  assert.equal(p.receipt.categoryHint, "餐饮");
  assert.equal(p.receipt.status, "POSTED");
  const s = C.emptyState(); C.addTransaction(s, p.receipt, false);
  assert.equal(s.transactions[0].category, "餐饮");
  assert.equal(s.transactions[0].categoryManual, false);
});
test("真实样本：微信/支付宝支付成功页缺商家与时间仍进待复核", () => {
  const wx = C.parseReceipt("支付成功\n测绘20-2任海洋（**洋）\n¥0.01\n完成", observed, "com.tencent.mm");
  assert.equal(wx.ok, true); assert.equal(wx.receipt.amountMinor, 1); assert.equal(wx.receipt.merchant, "未知收款方"); assert.equal(wx.receipt.status, "REVIEW");
  const ali = C.parseReceipt("支付成功\n¥0.01\n*海洋\n交易方式 余额宝(转出资金付款)", observed, "com.eg.android.AlipayGphone");
  assert.equal(ali.ok, true); assert.equal(ali.receipt.amountMinor, 1); assert.equal(ali.receipt.merchant, "未知收款方"); assert.equal(ali.receipt.status, "REVIEW");
});
test("无明确实付且有多个货币金额拒绝猜测", () => { assert.equal(C.parseReceipt("支付成功\n¥24.00\n余额¥200.00", observed).ok, false); });
test("无效日期拒绝自动归一化", () => { assert.equal(C.parseReceipt("支付成功\n商家：测试店\n实付24\n2026-02-30 12:30:00", observed).ok, false); });
test("未来付款时间标记设备时钟异常", () => { const p = C.parseReceipt("支付成功\n商家：测试店\n实付24\n2026-12-14 12:30:00", observed); assert.equal(p.receipt.status, "REVIEW"); });
test("不支持币种明确拒绝，不伪装人民币", () => { assert.equal(C.parseReceipt("支付成功\n商家：测试店\n实付1000\n日元\n2026-12-13 12:30:00", observed).ok, false); });
test("退款凭证先待核，不能默认为普通支出", () => { const p = C.parseReceipt("退款成功\n商家：测试店\n退款金额4.00\n2026-12-13 12:30:00", observed); assert.equal(p.receipt.kind, "REFUND"); assert.equal(p.receipt.status, "REVIEW"); });
test("可靠交易标识去重，只增加观察次数", () => { const s = C.emptyState(); C.ingest(s, receipt(), hash); const result = C.ingest(s, receipt({ observedAt: observed + 2000 }), hash); assert.equal(result.kind, "DUPLICATE"); assert.equal(s.transactions.length, 1); assert.equal(s.transactions[0].observationCount, 2); assert.equal(s.transactions[0].strongKey.includes("PAYTEST"), false); });
test("同交易标识金额冲突保留原金额并待核", () => { const s = C.emptyState(); C.ingest(s, receipt(), hash); const result = C.ingest(s, receipt({ amountMinor: 2500 }), hash); assert.equal(result.kind, "CONFLICT"); assert.equal(s.transactions.length, 1); assert.equal(result.transaction.amountMinor, 2400); assert.equal(result.transaction.status, "REVIEW"); });
test("同商家同金额但不同可靠标识保留两笔", () => { const s = C.emptyState(); C.ingest(s, receipt(), hash); const result = C.ingest(s, receipt({ transactionToken: "PAYTEST654321" }), hash); assert.equal(result.kind, "ADDED"); assert.equal(s.transactions.length, 2); });
test("没有可靠标识时近似重复只提示不吞并", () => { const s = C.emptyState(); C.ingest(s, receipt({ transactionToken: null }), hash); const result = C.ingest(s, receipt({ transactionToken: null, paidAt: observed - 1000 + 30000, observedAt: observed + 30000 }), hash); assert.equal(result.kind, "REVIEW"); assert.equal(s.transactions.length, 2); });
test("无可靠标识的同一笔重复观察自动合并", () => {
  const s = C.emptyState();
  C.ingest(s, receipt({ transactionToken: null }), hash);
  const again = C.ingest(s, receipt({ transactionToken: null, observedAt: observed + 3000 }), hash);
  assert.equal(again.kind, "DUPLICATE");
  assert.equal(s.transactions.length, 1);
  assert.equal(s.transactions[0].observationCount, 2);
});
test("先未知商家后识别出商家时合并并补全类别", () => {
  const s = C.emptyState();
  C.ingest(s, receipt({ transactionToken: null, merchant: "未知收款方", status: "REVIEW", flags: ["商家未知"], categoryHint: null }), hash);
  const again = C.ingest(s, receipt({ transactionToken: null, merchant: "示例烤鹅店外卖订单", categoryHint: "餐饮", categoryHintReason: "页面分类：餐饮美食", status: "POSTED" }), hash);
  assert.equal(again.kind, "DUPLICATE");
  assert.equal(s.transactions.length, 1);
  assert.equal(s.transactions[0].merchant, "示例烤鹅店外卖订单");
  assert.equal(s.transactions[0].category, "餐饮");
  assert.equal(s.transactions[0].status, "POSTED");
});
test("重复观察不覆盖用户手动归属", () => { const { s, trip } = fixture(); const a = receipt({ paidAt: START }); C.ingest(s, a, hash); C.assign(s, s.transactions[0].id, null); C.ingest(s, a, hash); assert.equal(s.transactions[0].tripId, null); assert.notEqual(s.transactions[0].tripId, trip.id); });
test("手动校正时间保留修改前值并重算自动归属", () => { const { s, trip } = fixture(); const tx = expense(s, END + 1); C.editTransaction(s, tx.id, { paidAt: START }); assert.equal(tx.tripId, trip.id); assert.equal(s.audit.at(-1).before.paidAt, END + 1); });
test("只允许排除待复核候选，不直接删除已入账记录", () => { const s = C.emptyState(); const tx = expense(s); assert.throws(() => C.discard(s, tx.id)); tx.status = "REVIEW"; C.discard(s, tx.id); assert.equal(s.transactions.length, 0); assert.equal(s.audit.at(-1).action, "排除识别候选"); });
test("手动删除任意交易并保留修改记录", () => { const s = C.emptyState(); const tx = expense(s); C.removeTransaction(s, tx.id); assert.equal(s.transactions.length, 0); assert.equal(s.audit.at(-1).action, "删除交易"); assert.equal(s.audit.at(-1).objectId, tx.id); });
test("已有退款关联的支出拒绝删除，退款本身可删", () => {
  const s = C.emptyState(); const tx = expense(s);
  const refund = C.addTransaction(s, { merchant: "测试店", amount: "2.00", paidAt: observed, kind: "REFUND", refundOf: tx.id, source: "手动" }, true);
  assert.throws(() => C.removeTransaction(s, tx.id));
  C.removeTransaction(s, refund.id);
  C.removeTransaction(s, tx.id);
  assert.equal(s.transactions.length, 0);
});
test("删除行程把相关消费转为人工锁定的日常，不删除账目", () => {
  const s = C.emptyState();
  const trip = C.addTrip(s, { name: "T1", startAt: START, endAt: END });
  const tx = C.addTransaction(s, { merchant: "测试店", amount: "1.00", paidAt: START + 1000 }, true);
  assert.equal(tx.tripId, trip.id);
  const count = C.removeTrip(s, trip.id);
  assert.equal(count, 1);
  assert.equal(s.trips.length, 0);
  assert.equal(s.transactions.length, 1);
  assert.equal(s.transactions[0].tripId, null);
  assert.equal(s.transactions[0].assignmentMode, "MANUAL");
});
test("损坏格式和孤立归属明确报错，不静默初始化", () => { assert.throws(() => C.validateState({ version: 99 })); const s = C.emptyState(); const tx = expense(s); tx.tripId = "missing"; assert.throws(() => C.validateState(s)); });
test("账户余额的外币符号不能污染本笔实付币种", () => { const p = C.parseReceipt("付款成功\n商家：测试店\n账户余额USD100.00\n实付金额：24.00元\n2026-12-13 12:30:00", observed); assert.equal(p.receipt.currency, "CNY"); });
test("部分退款不能使用原支付标识冒充退款标识", () => { const p = C.parseReceipt("退款成功\n商家：测试店\n退款金额4.00\n2026-12-13 12:30:00\n交易单号：ORIGINALPAY123", observed); assert.equal(p.receipt.transactionToken, null); });
test("退款专属标识可作为退款去重标识", () => { const p = C.parseReceipt("退款成功\n商家：测试店\n退款金额4.00\n2026-12-13 12:30:00\n退款单号：REFUND123456", observed); assert.equal(p.receipt.transactionToken, "REFUND123456"); });
test("大量边界位置满足至多一个自动归属", () => { const s = C.emptyState(); for (let i = 0; i < 10; i++) C.addTrip(s, { name: "段" + i, startAt: START + i * 1000, endAt: START + (i + 1) * 1000 }); for (let i = -1; i <= 10001; i += 17) { const matches = s.trips.filter(t => START + i >= t.startAt && START + i < t.endAt); assert.equal(C.autoTrip(s, START + i), matches.length ? matches[0].id : null); assert.ok(matches.length <= 1); } C.validateState(s); });

// ===== 列表页解析（R1–R30）=====
test("列表页：退款按实际退款额入账，手续费差额保留为净支出", () => {
  const text = "美团\n-126.90\n餐饮美食\n12-12 18:40\n美团平台商户-退款\n+124.02\n退款\n12-12 18:42";
  const receipts = C.parseListRows(text, observed, "com.eg.android.AlipayGphone");
  assert.equal(receipts.length, 2);
  assert.equal(receipts[0].categoryHint, "餐饮");
  const s = C.emptyState();
  C.ingestListRows(s, receipts, hash);
  assert.equal(s.transactions.length, 2);
  assert.equal(C.totals(s).CNY.net, 288); // 126.90 - 124.02 = 2.88
  assert.equal(s.transactions.filter(t => t.kind === "REFUND")[0].refundOf, s.transactions.filter(t => t.kind === "EXPENSE")[0].id);
});
test("列表页：交易关闭与同商品名退款成对丢弃", () => {
  const text = ["示例烤肉小馆", "260.00", "退款", "昨天 18:47",
    "示例烤肉小馆", "-260.00", "餐饮美食", "已全额退款", "昨天 18:44",
    "示例烤肉小馆", "-260.00", "餐饮美食", "交易关闭", "昨天 18:44"].join("\n");
  const receipts = C.parseListRows(text, observed, "com.eg.android.AlipayGphone");
  const s = C.emptyState();
  C.ingestListRows(s, receipts, hash);
  assert.equal(s.transactions.length, 0);
});
test("列表页：书籍购买在商业服务下归入娱乐", () => {
  const receipts = C.parseListRows("书籍购买\n-9.90\n商业服务\n12-11 00:58", observed, "com.eg.android.AlipayGphone");
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].categoryHint, "娱乐");
});
test("列表页：收入、投资理财、转账不计入", () => {
  const text = ["余额宝-收益发放", "0.42", "投资理财", "昨天 03:15",
    "零钱充值-来自示例银行(0000)", "291.00", "转账", "12-9 19:32",
    "某笔收入", "100.00", "收入", "12-9 10:00"].join("\n");
  const receipts = C.parseListRows(text, observed, "com.eg.android.AlipayGphone");
  assert.equal(receipts.length, 0);
});
test("列表页：微信无分类只标记待详情导入，不批量入账", () => {
  const receipts = C.parseListRows("密雪冰城\n-9.00\n12月5日 14:37", observed, "com.tencent.mm");
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].needsDetail, true);
  const s = C.emptyState();
  C.ingestListRows(s, receipts, hash);
  assert.equal(s.transactions.length, 0);
});
test("列表页：退款配对窗口 1 周，允许分钟级提前", () => {
  const base = "测试店\n-100.00\n餐饮美食\n";
  const sixDays = C.parseListRows(base + "12-01 10:00\n测试店-退款\n+40.00\n退款\n12-07 10:00", observed, "com.eg.android.AlipayGphone");
  assert.equal(sixDays.filter(r => r.kind === "REFUND")[0].refundOfIndex, 0);
  const eightDays = C.parseListRows(base + "12-01 10:00\n测试店-退款\n+40.00\n退款\n12-09 10:00", observed, "com.eg.android.AlipayGphone");
  assert.equal(eightDays.filter(r => r.kind === "REFUND")[0].refundOfIndex, undefined);
  const early = C.parseListRows(base + "12-01 10:00\n测试店-退款\n+40.00\n退款\n12-01 09:57", observed, "com.eg.android.AlipayGphone");
  assert.equal(early.filter(r => r.kind === "REFUND")[0].refundOfIndex, 0);
});
test("列表页：全额退款净额为 0 时整对不入账", () => {
  const text = "测试店\n-100.00\n餐饮美食\n12-01 10:00\n测试店-退款\n+100.00\n退款\n12-01 10:05";
  const receipts = C.parseListRows(text, observed, "com.eg.android.AlipayGphone");
  const s = C.emptyState();
  C.ingestListRows(s, receipts, hash);
  assert.equal(s.transactions.length, 0);
});

test("列表页：OCR 单块模式标题与金额同一行", () => {
  const text = ["美团-美团订单-0000000000000000.， -3.80", "生活服务", "今天 17:23",
    "台  扫收钱码付款-给示例商户                -150.00", "餐饮美食", "今天 16:58",
    "时  余额宝-转出到银行卡                    0.01", "投资理财", "昨天 21:11"].join("\n");
  const receipts = C.parseListRows(text, observed, "com.eg.android.AlipayGphone");
  assert.equal(receipts.length, 2);
  assert.equal(receipts[0].amountMinor, 380);
  assert.equal(receipts[0].kind, "EXPENSE");
  assert.equal(receipts[1].amountMinor, 15000);
  assert.equal(receipts[1].merchant, "示例商户");
  assert.equal(receipts[1].categoryHint, "餐饮");
  assert.equal(receipts[0].flags.includes("无付款时间"), false);
  assert.equal(receipts[0].paidAt, new Date(2026, 11, 13, 17, 23).getTime());
  assert.equal(receipts[0].merchant, "美团");
  assert.equal(receipts[0].status, "POSTED");
});
test("列表页：无付款时间的行（页面显示不全/时间被遮挡）不录入", () => {
  const s = C.emptyState();
  const receipts = C.parseListRows("扫收钱码付款-给坊洋 -0.01", observed, "com.eg.android.AlipayGphone");
  assert.equal(receipts.length, 0);
  C.ingestListRows(s, receipts, hash);
  assert.equal(s.transactions.length, 0);
});
test("列表页：OCR 掩码变体（**洋/##洋/*#*洋/x**洋）统一为未知收款方并去重", () => {
  const s = C.emptyState();
  for (const v of ["**洋", "##洋", "*#*洋", "x**洋"]) {
    C.ingestListRows(s, C.parseListRows("扫收钱码付款-给" + v + "\n-0.01\n商业服务\n昨天 20:27", observed, "com.eg.android.AlipayGphone"), hash);
  }
  assert.equal(s.transactions.length, 1);
  assert.equal(s.transactions[0].merchant, "未知收款方");
  assert.ok(s.transactions[0].flags.includes("商家被掩码"));
});
test("列表页：最后一行时间被裁切时只录入完整行", () => {
  const text = ["扫收钱码付款-给**洋", "-0.01", "商业服务", "昨天 20:27", "扫收钱码付款-给**洋", "-0.01", "商业服务"].join("\n");
  const receipts = C.parseListRows(text, observed, "com.eg.android.AlipayGphone");
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].amountMinor, 1);
  assert.equal(receipts[0].paidAt, new Date(2026, 11, 12, 20, 27).getTime());
});

test("批量删除：逐笔审计；支出有未选中的关联退款时拒绝，一起选中才允许", () => {
  const s = C.emptyState();
  const a = C.addTransaction(s, { merchant: "甲店", amount: "1.00", paidAt: observed }, true);
  const b = C.addTransaction(s, { merchant: "乙店", amount: "2.00", paidAt: observed }, true);
  const c = C.addTransaction(s, { merchant: "甲店", amount: "1.00", paidAt: observed + 1000, kind: "REFUND", refundOf: a.id }, true);
  assert.throws(() => C.removeTransactions(s, [a.id, b.id]), /退款关联/);
  assert.equal(s.transactions.length, 3);
  assert.throws(() => C.removeTransactions(s, []), /请先选择/);
  assert.throws(() => C.removeTransactions(s, ["nope"]), /不存在/);
  assert.equal(C.removeTransactions(s, [a.id, b.id, c.id]), 3);
  assert.equal(s.transactions.length, 0);
  assert.equal(s.audit.filter(x => x.action === "删除交易").length, 3);
});

test("批量删除后可凭删除审计快照恢复，不重复添加", () => {
  const s = C.emptyState();
  const a = C.addTransaction(s, { merchant: "甲店", amount: "1.00", paidAt: observed }, true);
  const b = C.addTransaction(s, { merchant: "乙店", amount: "2.00", paidAt: observed }, true);
  C.removeTransactions(s, [a.id, b.id]);
  assert.equal(s.transactions.length, 0);
  assert.equal(C.restoreDeletedTransactions(s), 2);
  assert.equal(s.transactions.length, 2);
  assert.equal(C.restoreDeletedTransactions(s), 0);
  assert.notEqual(s.transactions.find(t => t.id === a.id).merchant, undefined);
});

test("账单列表页文本（含扣款成功行）不会被当单笔凭证入账", () => {
  const text = ["搜索交易記錄","全部","支出","轉賬","退款","訂單","2026年12月","支出￥1,906.42","收入￥20.30","支付骑行订单","1.00","2026-12-12 19:25:30","已报销1.30元",
    "高德打车订单，-23.95元，自動扣款成功，交通出行自動扣款成功，，昨天 15:02",
    "余额宝-转出到银行卡，0.01元，，投資理財，，昨天 21:11"].join("\n");
  const p = C.parseReceipt(text, observed, "com.eg.android.AlipayGphone");
  assert.equal(p.ok, false);
  assert.match(p.reason, /列表页/);
});

// ===== 详情页已知问题修复 =====
test("详情页：长 ID 不作为商家名", () => {
  const p = C.parseReceipt("交易成功\n-19.80\n支付时间 2026-12-11 17:32:35\n商品说明\n京邦达四店_00000000000000000000000000000001_PJFJDX000000000000POS000000000000\n账单分类\n日用百货", observed, "com.eg.android.AlipayGphone");
  assert.equal(p.receipt.merchant, "未知收款方");
  assert.equal(p.receipt.categoryHint, "购物");
  assert.equal(p.receipt.status, "REVIEW");
});
test("详情页：金额样式的值不作为商家名", () => {
  const p = C.parseReceipt("交易成功\n商品说明\n-9.90\n支付时间 2026-12-11 00:58:37", observed, "com.eg.android.AlipayGphone");
  assert.equal(p.receipt.merchant, "未知收款方");
});
test("详情页：书籍购买在商业服务下归入娱乐", () => {
  const p = C.parseReceipt("交易成功\n-9.90\n商品说明\n书籍购买\n账单分类\n商业服务\n支付时间 2026-12-11 00:58:37", observed, "com.eg.android.AlipayGphone");
  assert.equal(p.receipt.categoryHint, "娱乐");
});
test("详情页：自动扣款成功也算付款成功", () => {
  const p = C.parseReceipt("高德打车订单\n-23.95\n自动扣款成功\n商品说明\n高德打车订单\n账单分类\n交通出行\n支付时间 2026-12-13 15:02:00", at("2026-12-13T16:00:00"), "com.eg.android.AlipayGphone");
  assert.equal(p.ok, true);
  assert.equal(p.receipt.amountMinor, 2395);
  assert.equal(p.receipt.categoryHint, "交通");
});
