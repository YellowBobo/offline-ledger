(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.LedgerCore = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const CATEGORIES = ["餐饮", "住宿", "交通", "门票", "购物", "娱乐", "医疗", "其他", "未分类"];
  const KINDS = ["EXPENSE", "REFUND", "MOVEMENT"];
  const CURRENCIES = ["CNY", "USD", "EUR", "HKD"];
  const clone = value => JSON.parse(JSON.stringify(value));
  function ensure(ok, message) { if (!ok) throw new Error(message); }
  function id(prefix) { return prefix + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 12); }
  function emptyState() { return { version: 1, revision: 0, trips: [], transactions: [], rules: [], audit: [], monitorEvents: [] }; }
  function moneyToMinor(value) {
    const text = String(value).trim();
    ensure(/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/.test(text), "金额必须为非负数字，最多两位小数");
    const parts = text.replace(/,/g, "").split(".");
    const amount = Number(parts[0]) * 100 + Number(((parts[1] || "") + "00").slice(0, 2));
    ensure(Number.isSafeInteger(amount) && amount > 0, "金额必须大于零且不能超出安全范围");
    return amount;
  }
  function validTime(value) { return Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000; }
  function overlap(a, b) { return a.startAt < (b.endAt == null ? Infinity : b.endAt) && b.startAt < (a.endAt == null ? Infinity : a.endAt); }
  function validateState(s) {
    ensure(s && s.version === 1 && Number.isSafeInteger(s.revision) && s.revision >= 0, "账本格式或版本不支持，未自动重置数据");
    ensure(Array.isArray(s.trips) && Array.isArray(s.transactions) && Array.isArray(s.rules) && Array.isArray(s.audit) && Array.isArray(s.monitorEvents), "账本结构损坏");
    const tripIds = new Set(); const txIds = new Set();
    s.trips.forEach(t => {
      ensure(typeof t.id === "string" && !tripIds.has(t.id) && typeof t.name === "string" && t.name.trim(), "行程标识或名称无效"); tripIds.add(t.id);
      ensure(validTime(t.startAt) && (t.endAt == null || (validTime(t.endAt) && t.endAt > t.startAt)), "行程时间无效");
      ensure(["NORMAL", "CANCELLED"].includes(t.status), "行程状态无效");
    });
    for (let i = 0; i < s.trips.length; i++) for (let j = i + 1; j < s.trips.length; j++) ensure(!overlap(s.trips[i], s.trips[j]), "行程区间不能重叠");
    s.transactions.forEach(t => {
      ensure(typeof t.id === "string" && !txIds.has(t.id), "交易标识重复"); txIds.add(t.id);
      ensure(Number.isSafeInteger(t.amountMinor) && t.amountMinor > 0 && CURRENCIES.includes(t.currency), "交易金额或币种无效");
      ensure(typeof t.merchant === "string" && t.merchant.trim() && validTime(t.paidAt) && validTime(t.observedAt), "交易商家或时间无效");
      ensure(CATEGORIES.includes(t.category) && KINDS.includes(t.kind) && ["POSTED", "REVIEW"].includes(t.status), "交易类别或状态无效");
      ensure(["AUTO", "MANUAL"].includes(t.assignmentMode) && (t.tripId === null || tripIds.has(t.tripId)), "交易归属无效");
      ensure(Array.isArray(t.flags) && Number.isInteger(t.observationCount) && t.observationCount > 0, "交易复核信息无效");
    });
    return s;
  }
  function audit(s, action, objectId, before, after) {
    s.audit.push({ id: id("audit"), at: Date.now(), action, objectId, before: clone(before == null ? null : before), after: clone(after == null ? null : after) });
  }
  function classify(s, merchant, kind) {
    if (kind !== "EXPENSE") return { category: "其他", reason: "退款或资金往来单独统计" };
    const rule = s.rules.find(r => r.merchant === merchant);
    if (rule) return { category: rule.category, reason: "用户商家规则" };
    const groups = [
      ["餐饮", /餐|饭|粉店|米粉|面馆|咖啡|茶饮|奶茶|烤肉|火锅|食堂/],
      ["住宿", /酒店|宾馆|民宿|旅馆|客栈/],
      ["交通", /铁路|火车|高铁|地铁|公交|航空|机场|出租|打车|停车|加油/],
      ["门票", /景区|门票|博物馆|游乐园/],
      ["医疗", /医院|药房|药店|诊所/],
      ["娱乐", /影院|电影|剧院|演出|KTV/],
      ["购物", /超市|便利店|商店|书店|服饰/]
    ];
    const hit = groups.find(g => g[1].test(merchant));
    return hit ? { category: hit[0], reason: "内置商家关键词：可人工纠正" } : { category: "未分类", reason: "无可靠本地分类依据" };
  }
  // 从页面自带的“账单分类/商品说明”推断类别；只做可解释的映射，推断不出就返回 null。
  function pageCategory(text) {
    const label = text.match(/(?:账单分类|交易分类|消费类型|分类)\s*[:：]?\s*([^\n]{1,20})/);
    const goods = text.match(/(?:商品说明|商品名称|商品)\s*[:：]?\s*([^\n]{1,80})/);
    const labelValue = label ? label[1].trim() : "";
    const source = labelValue + " " + (goods ? goods[1] : "");
    if (!source.trim()) return null;
    // 与列表页解析保持一致：书籍购买在商业服务下归入娱乐
    if (labelValue === "商业服务" && /书籍购买|图书|书店|买书/.test(text)) return { category: "娱乐", reason: "页面分类：书籍购买" };
    const labelMap = { "餐饮美食": "餐饮", "交通出行": "交通", "日用百货": "购物", "酒店旅游": "住宿", "商业服务": "其他" };
    if (labelMap[labelValue]) return { category: labelMap[labelValue], reason: "页面分类：" + labelValue };
    const groups = [
      ["餐饮", /餐饮|美食|外卖|咖啡|奶茶|茶饮|火锅|烧烤|烤肉|卤|鹅|鸭|鸡|面|粉|粥|饺|包|饼|串|茶|甜品|冰淇淋|小吃|快餐|汉堡|披萨|寿司|麻辣烫|食堂|餐厅|饭店|酒楼|果汁|餐|饭/],
      ["住宿", /住宿|酒店|民宿|旅馆|客栈/],
      ["交通", /交通|出行|打车|地铁|公交|加油|停车|机票|火车|高铁/],
      ["门票", /门票|景区|景点|乐园/],
      ["购物", /购物|超市|便利店|商城|淘宝|京东|拼多多|服饰|百货/],
      ["娱乐", /娱乐|电影|影院|演出|KTV|游戏/],
      ["医疗", /医疗|健康|药房|药店|医院|诊所/]
    ];
    const hit = groups.find(g => g[1].test(source));
    return hit ? { category: hit[0], reason: "页面分类：" + source.trim().slice(0, 24) } : null;
  }
  function autoTrip(s, paidAt) { const trip = s.trips.find(t => paidAt >= t.startAt && (t.endAt == null || paidAt < t.endAt)); return trip ? trip.id : null; }
  function recomputeAssignments(s) { s.transactions.forEach(t => { if (t.assignmentMode === "AUTO") t.tripId = autoTrip(s, t.paidAt); }); }
  function tripPhase(trip, now) { if (trip.status === "CANCELLED") return "已取消"; if (now < trip.startAt) return "未开始"; if (trip.endAt != null && now >= trip.endAt) return "已结束"; return "进行中"; }
  function addTrip(s, input) {
    const t = { id: id("trip"), name: String(input.name || "").trim().slice(0, 80), startAt: input.startAt, endAt: input.endAt == null ? null : input.endAt, status: "NORMAL", timezone: input.timezone || "设备本地时区", createdAt: Date.now() };
    ensure(t.name && validTime(t.startAt) && (t.endAt == null || (validTime(t.endAt) && t.endAt > t.startAt)), "请填写名称及有效起止时间");
    ensure(!s.trips.some(old => overlap(t, old)), "新区间与已有行程重叠，请先结束或调整已有行程");
    s.trips.push(t); recomputeAssignments(s); audit(s, "新建行程", t.id, null, t); return t;
  }
  function changeTrip(s, tripId, patch) {
    const t = s.trips.find(x => x.id === tripId); ensure(t, "行程不存在"); const before = clone(t);
    const proposed = Object.assign({}, t, patch, { id: t.id });
    ensure(proposed.name && proposed.name.trim() && validTime(proposed.startAt) && (proposed.endAt == null || (validTime(proposed.endAt) && proposed.endAt > proposed.startAt)), "行程时间无效");
    ensure(!s.trips.some(old => old.id !== t.id && overlap(proposed, old)), "调整后的区间与其他行程重叠");
    Object.assign(t, proposed); recomputeAssignments(s); audit(s, "调整行程", t.id, before, t); return t;
  }
  function endTrip(s, tripId, endAt, nextName) {
    const t = s.trips.find(x => x.id === tripId); ensure(t && t.status === "NORMAL", "找不到可结束的行程");
    changeTrip(s, tripId, { endAt });
    return nextName && nextName.trim() ? addTrip(s, { name: nextName, startAt: endAt, timezone: t.timezone }) : null;
  }
  function cancelTrip(s, tripId, endAt, moveUnlockedToDaily) {
    const t = s.trips.find(x => x.id === tripId); ensure(t, "行程不存在");
    changeTrip(s, tripId, { status: "CANCELLED", endAt: t.endAt == null ? endAt : t.endAt });
    if (moveUnlockedToDaily) s.transactions.filter(x => x.tripId === tripId && x.assignmentMode === "AUTO").forEach(x => assign(s, x.id, null));
  }
  function assign(s, txId, tripId) {
    const t = s.transactions.find(x => x.id === txId); ensure(t, "交易不存在");
    ensure(tripId === null || s.trips.some(x => x.id === tripId), "目标行程不存在");
    const before = clone(t); t.tripId = tripId; t.assignmentMode = "MANUAL"; audit(s, "手动归属", txId, before, t); return t;
  }
  function restoreAuto(s, txId) {
    const t = s.transactions.find(x => x.id === txId); ensure(t, "交易不存在"); const before = clone(t);
    t.assignmentMode = "AUTO"; t.tripId = autoTrip(s, t.paidAt); audit(s, "恢复自动归属", txId, before, t); return t;
  }
  function addTransaction(s, input, manual) {
    const amountMinor = input.amountMinor != null ? input.amountMinor : moneyToMinor(input.amount);
    ensure(Number.isSafeInteger(amountMinor) && amountMinor > 0, "金额无效");
    const merchant = String(input.merchant || "").trim().slice(0, 120); ensure(merchant, "请填写商家或收款方");
    const currency = input.currency || "CNY", kind = input.kind || "EXPENSE"; ensure(CURRENCIES.includes(currency) && KINDS.includes(kind), "不支持的币种或交易性质");
    ensure(validTime(input.paidAt) && validTime(input.observedAt == null ? Date.now() : input.observedAt), "交易时间无效");
    const c = classify(s, merchant, kind);
    const t = {
      id: id("tx"), amountMinor, currency, merchant, paidAt: input.paidAt, observedAt: input.observedAt == null ? Date.now() : input.observedAt,
      category: input.category || (input.categoryHint && CATEGORIES.includes(input.categoryHint) ? input.categoryHint : c.category), categoryManual: !!input.category, categoryReason: input.category ? "本笔人工指定" : (input.categoryHint && CATEGORIES.includes(input.categoryHint) ? (input.categoryHintReason || "页面分类") : c.reason),
      assignmentMode: "AUTO", tripId: autoTrip(s, input.paidAt), kind, status: manual ? "POSTED" : (input.status || "REVIEW"),
      source: input.source || "手动", strongKey: input.strongKey || null, flags: input.flags ? input.flags.slice() : [], timeApprox: !!input.timeApprox,
      confidence: input.confidence == null ? (manual ? 1 : 0) : input.confidence, observationCount: 1, lastObservedAt: input.observedAt || Date.now(),
      refundOf: input.refundOf || null, confirmedByUser: !!manual, dateManual: !!manual
    };
    ensure(CATEGORIES.includes(t.category), "类别无效");
    if (input.assignmentMode === "MANUAL") {
      ensure(input.tripId === null || s.trips.some(x => x.id === input.tripId), "目标行程不存在"); t.assignmentMode = "MANUAL"; t.tripId = input.tripId;
    }
    if (t.refundOf) {
      const original = s.transactions.find(x => x.id === t.refundOf); ensure(original && original.kind === "EXPENSE" && kind === "REFUND", "退款必须关联已有支出");
      ensure(original.currency === currency, "退款币种必须与原支出一致");
      const prior = s.transactions.filter(x => x.refundOf === original.id && x.status === "POSTED").reduce((sum, x) => sum + x.amountMinor, 0);
      ensure(prior + t.amountMinor <= original.amountMinor, "累计退款不能超过原支出");
      if (input.assignmentMode !== "MANUAL") { t.tripId = original.tripId; t.assignmentMode = "MANUAL"; }
    }
    s.transactions.push(t); audit(s, manual ? "手动记账" : "自动识别候选", t.id, null, t); return t;
  }
  function editTransaction(s, txId, patch) {
    const t = s.transactions.find(x => x.id === txId); ensure(t, "交易不存在"); const before = clone(t);
    if (patch.merchant != null) { ensure(String(patch.merchant).trim(), "商家不能为空"); t.merchant = String(patch.merchant).trim().slice(0, 120); }
    if (patch.amount != null) t.amountMinor = moneyToMinor(patch.amount);
    if (patch.paidAt != null) { ensure(validTime(patch.paidAt), "付款时间无效"); t.paidAt = patch.paidAt; t.timeApprox = false; t.dateManual = true; if (t.assignmentMode === "AUTO") t.tripId = autoTrip(s, t.paidAt); }
    if (patch.category != null) { ensure(CATEGORIES.includes(patch.category), "类别无效"); t.category = patch.category; t.categoryManual = true; t.categoryReason = "本笔人工指定"; }
    if (patch.confirm) { t.status = "POSTED"; t.confirmedByUser = true; t.flags = []; }
    if (patch.rule) {
      const existing = s.rules.find(x => x.merchant === t.merchant); const rule = { merchant: t.merchant, category: t.category };
      if (existing) Object.assign(existing, rule); else s.rules.push(rule);
    }
    s.transactions.filter(x => x.kind === "EXPENSE").forEach(original => {
      const refunds = s.transactions.filter(x => x.refundOf === original.id && x.status === "POSTED").reduce((sum, x) => sum + x.amountMinor, 0);
      ensure(refunds <= original.amountMinor, "修改会导致累计退款超过原支出");
    });
    audit(s, patch.confirm ? "确认交易" : "修改交易", txId, before, t); return t;
  }
  function discard(s, txId) {
    const t = s.transactions.find(x => x.id === txId); ensure(t && t.status === "REVIEW", "仅可排除待复核候选");
    ensure(!s.transactions.some(x => x.refundOf === txId), "存在关联退款，不能排除此记录");
    s.transactions = s.transactions.filter(x => x.id !== txId); audit(s, "排除识别候选", txId, t, null);
  }
  // 手动删除任意一笔（演示期纠错用）：原支出若已有退款关联则拒绝，避免账目悬空。
  function removeTransaction(s, txId) {
    const t = s.transactions.find(x => x.id === txId); ensure(t, "交易不存在");
    ensure(!s.transactions.some(x => x.refundOf === txId), "这笔支出已有退款关联，请先删除或改挂对应退款");
    s.transactions = s.transactions.filter(x => x.id !== txId); audit(s, "删除交易", txId, t, null);
    return t;
  }
  // 批量删除：逐笔沿用单笔删除的退款关联保护并写审计；原支出与它的退款都选中时允许一起删。
  function removeTransactions(s, ids) {
    const wanted = new Set(Array.isArray(ids) ? ids : []);
    ensure(wanted.size > 0, "请先选择要删除的记录");
    const targets = s.transactions.filter(x => wanted.has(x.id));
    ensure(targets.length === wanted.size, "部分记录不存在，请刷新后重试");
    ensure(!targets.some(t => s.transactions.some(x => x.refundOf === t.id && !wanted.has(x.id))), "所选支出已有退款关联，请连同退款一起选中或先处理退款");
    targets.forEach(t => audit(s, "删除交易", t.id, t, null));
    s.transactions = s.transactions.filter(x => !wanted.has(x.id));
    return targets.length;
  }
  // 从「删除交易」审计快照恢复被删交易（同一 id 已存在或已恢复过则跳过）。
  function restoreDeletedTransactions(s) {
    const restored = [];
    for (const entry of s.audit.slice()) {
      if (entry.action !== "删除交易" || !entry.before || !entry.objectId) continue;
      if (s.transactions.some(t => t.id === entry.objectId)) continue;
      s.transactions.push(clone(entry.before));
      restored.push(entry.objectId);
    }
    restored.forEach(id => audit(s, "恢复被删交易", id, null, s.transactions.find(t => t.id === id)));
    if (restored.length) validateState(s);
    return restored.length;
  }
  // 删除行程：不删除账目，受影响消费转为人工锁定的日常，人工归属永不被静默丢弃。
  function removeTrip(s, tripId) {
    const t = s.trips.find(x => x.id === tripId); ensure(t, "行程不存在");
    const affected = s.transactions.filter(x => x.tripId === tripId);
    affected.forEach(x => { const before = clone(x); x.tripId = null; x.assignmentMode = "MANUAL"; audit(s, "删除行程后转日常", x.id, before, x); });
    s.trips = s.trips.filter(x => x.id !== tripId);
    audit(s, "删除行程", tripId, t, null);
    return affected.length;
  }
  // 支付宝/微信部分机型输出繁体标签（賬單分類、商品說明、查看往來記錄），按字符 1:1 归一化后再匹配；
  // 只做字形替换，不改变长度与位置，商家名称会随之显示为简体（不改变含义）。
  const TRADITIONAL = { "賬": "账", "單": "单", "說": "说", "時": "时", "間": "间", "聯": "联", "繫": "系", "錄": "录", "來": "来", "標": "标", "籤": "签", "獎": "奖", "勵": "励", "餘": "余", "額": "额", "寶": "宝", "幣": "币", "筆": "笔", "種": "种", "開": "开", "關": "关", "選": "选", "擇": "择", "頁": "页", "詳": "详", "訂": "订", "問": "问", "對": "对", "於": "于", "為": "为", "閣": "阁", "統": "统", "計": "计", "趨": "趋", "勢": "势", "領": "领", "積": "积", "錢": "钱", "碼": "码", "掃": "扫", "給": "给", "轉": "转", "戶": "户", "稱": "称", "營": "营", "業": "业", "務": "务", "飲": "饮", "館": "馆", "東": "东" };
  function toSimplified(value) { return value.replace(/[\u4e00-\u9fff]/g, ch => TRADITIONAL[ch] || ch); }
  function parseReceipt(text, observedAt, source) {
    ensure(validTime(observedAt), "识别时间无效");
    const clean = toSimplified(String(text || "").replace(/\r/g, "")).slice(0, 12000);
    if (/支付密码|输入密码|验证码|付款码|收款码/.test(clean)) return { ok: false, reason: "敏感页面已跳过，不保存原文" };
    if (/待付款|未支付|支付失败|付款失败|交易关闭|支付中|付款中/.test(clean)) return { ok: false, reason: "尚未确认付款成功，不入账" };
    // 账单列表页不是单笔凭证：多行「…，金额元，…」（a11y 列表行）或「…， 金额」（OCR 行尾金额）≥2 条时拒绝
    const listLikeRows = clean.split("\n").filter(l => /[，,]\s*[-−+]?\s*¥?\s*[\d,]+(?:\.\d{1,2})?\s*元?(?:\s*$|[，,])/.test(l)).length;
    if (listLikeRows >= 2) return { ok: false, reason: "这是账单列表页，不是单笔凭证，请用悬浮球扫描账单列表" };
    const refund = /退款成功|已退款|退回成功/.test(clean);
    if (!refund && !/支付成功|付款成功|交易成功|支付完成|已支付|自动扣款成功|扣款成功/.test(clean)) return { ok: false, reason: "没有明确的成功付款证据，请打开单笔详情" };
    const amountRegex = /(?:实付(?:金额)?|实际支付|支付金额|付款金额|退款金额|退回金额)\s*[:：]?\s*(?:CNY|USD|EUR|HKD|¥|￥|\$|€)?\s*([\d,]+(?:\.\d+)?)/g;
    const amounts = [...clean.matchAll(amountRegex)];
    let amountText; let amountContext = "";
    const successCount = (clean.match(/支付成功|付款成功|交易成功|退款成功/g) || []).length;
    const strongAmounts = amounts.filter(x => /^(实付|实际支付)/.test(x[0]));
    if (successCount > 1 && strongAmounts.length > 1) return { ok: false, reason: "页面存在多笔付款，请打开单笔付款详情" };
    if (strongAmounts.length === 1) {
      amountText = strongAmounts[0][1]; amountContext = clean.slice(strongAmounts[0].index).split("\n")[0] + " " + strongAmounts[0][0];
    } else if (amounts.length === 1) { amountText = amounts[0][1]; amountContext = clean.slice(amounts[0].index).split("\n")[0] + " " + amounts[0][0]; }
    else if (amounts.length > 1) {
      const distinct = new Set(amounts.map(x => x[1]));
      if (distinct.size > 1 || successCount > 1) return { ok: false, reason: "页面存在多笔或多个金额，请打开单笔付款详情" };
      amountText = amounts[0][1]; amountContext = clean.slice(amounts[0].index).split("\n")[0] + " " + amounts[0][0];
    } else {
      const symbols = [...clean.matchAll(/[¥￥$€]\s*([\d,]+(?:\.\d+)?)/g)];
      if (symbols.length === 1) { amountText = symbols[0][1]; amountContext = clean.slice(symbols[0].index).split("\n")[0]; }
      else {
        const standalone = [...clean.matchAll(/(?:^|\n)\s*[-−]?\s*([\d,]+\.\d{2})\s*(?=\n|$)/g)];
        if (standalone.length !== 1) return { ok: false, reason: "无法唯一确定实付金额" };
        amountText = standalone[0][1]; amountContext = clean.slice(standalone[0].index).split("\n")[0];
      }
    }
    let amountMinor; try { amountMinor = moneyToMinor(amountText); } catch (e) { return { ok: false, reason: e.message }; }
    const explicitCurrency = clean.match(/(?:交易币种|付款币种|币种)\s*[:：]?\s*([^\n]+)/);
    const currencyContext = amountContext + " " + (explicitCurrency ? explicitCurrency[1] : "");
    if (/JPY|日元|韩元|KRW|英镑|GBP/.test(clean)) return { ok: false, reason: "本版暂不支持此币种，请手动补记，不会直接折算成人民币" };
    const currency = /HKD|港币|港元|HK\$/.test(currencyContext) ? "HKD" : /USD|美元|\$/.test(currencyContext) ? "USD" : /EUR|欧元|€/.test(currencyContext) ? "EUR" : "CNY";
    const merchantMatch = clean.match(/(?:商户全称|商家名称|商户名称|收款商户|商品说明|商品名称|商户|商家|收款方|收款人)\s*[:：]?\s*([^\n]{1,120})/);
    let merchant = merchantMatch ? merchantMatch[1].trim() : "未知收款方";
    if (/^(小程序|单号|全称|名称|说明|时间|金额|查看往来记录|发起群收款|申请电子凭证|申请电子回单|联系商家|AA收款|对此订单有疑问|在此商户的交易)/.test(merchant)) merchant = "未知收款方";
    // 长 ID / 纯金额（如 -9.90）不是商家名，回退未知收款方
    const idLike = /^[A-Za-z0-9_\-]{12,}$/.test(merchant) || (merchant.replace(/\D/g, "").length / merchant.length > 0.5);
    const amountLike = /^[+-]?\s*¥?\s*[\d,]+(?:\.\d{1,2})?$/.test(merchant);
    if (idLike || amountLike) merchant = "未知收款方";
    const timeMatch = clean.match(/(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})日?\s+(\d{1,2})[:时](\d{1,2})(?:[:分](\d{1,2}))?/);
    let paidAt = observedAt; let timeApprox = true; const flags = [];
    if (timeMatch) {
      const y = +timeMatch[1], m = +timeMatch[2], d = +timeMatch[3], h = +timeMatch[4], n = +timeMatch[5], sec = +(timeMatch[6] || 0);
      const date = new Date(y, m - 1, d, h, n, sec);
      if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d || date.getHours() !== h || date.getMinutes() !== n || date.getSeconds() !== sec) return { ok: false, reason: "付款日期无效，需要人工校正" };
      paidAt = date.getTime(); timeApprox = false;
    } else flags.push("无付款时间：暂用识别时间");
    if (!merchantMatch || merchant === "未知收款方") flags.push("商家未知");
    if (paidAt > observedAt + 300000) flags.push("付款时间晚于识别时间，请检查设备时钟");
    if (refund) flags.push("退款需人工关联原支出");
    const movement = /转账|充值|还款|押金|预授权/.test(clean);
    if (movement) flags.push("资金往来，不计普通消费");
    const tokenMatch = refund ? clean.match(/(?:退款单号|退款交易号)\s*[:：]?\s*([A-Za-z0-9_-]{6,100})/) : clean.match(/(?:交易单号|交易号|支付单号|订单号)\s*[:：]?\s*([A-Za-z0-9_-]{6,100})/);
    if (tokenMatch && /^订单号/.test(tokenMatch[0])) flags.push("仅有订单号，不能作为可靠支付去重标识");
    const transactionToken = tokenMatch && !/^订单号/.test(tokenMatch[0]) ? tokenMatch[1] : null;
    const hint = pageCategory(clean);
    return { ok: true, receipt: { merchant, amountMinor, currency, paidAt, observedAt, timeApprox, flags, kind: refund ? "REFUND" : movement ? "MOVEMENT" : "EXPENSE", status: flags.length ? "REVIEW" : "POSTED", confidence: flags.length ? 0.6 : 0.95, source: source || "页面文字", transactionToken, categoryHint: hint ? hint.category : null, categoryHintReason: hint ? hint.reason : null } };
  }
  function ingest(s, receipt, fingerprint) {
    const input = Object.assign({}, receipt); delete input.transactionToken;
    input.strongKey = receipt.transactionToken ? fingerprint(receipt.source + "|" + receipt.kind + "|" + receipt.transactionToken) : null;
    const existing = input.strongKey && s.transactions.find(t => t.strongKey === input.strongKey);
    if (existing) {
      existing.observationCount++; existing.lastObservedAt = receipt.observedAt;
      if (existing.amountMinor !== input.amountMinor || existing.currency !== input.currency) {
        existing.status = "REVIEW"; if (!existing.flags.includes("同交易标识的金额冲突")) existing.flags.push("同交易标识的金额冲突");
        audit(s, "识别金额冲突", existing.id, null, { amountMinor: input.amountMinor, currency: input.currency });
        return { kind: "CONFLICT", transaction: existing };
      }
      if (existing.timeApprox && !input.timeApprox && !existing.dateManual) {
        existing.paidAt = input.paidAt; existing.timeApprox = false;
        if (existing.assignmentMode === "AUTO") existing.tripId = autoTrip(s, existing.paidAt);
      }
      return { kind: "DUPLICATE", transaction: existing };
    }
    const near = s.transactions.find(t => t.merchant === input.merchant && t.amountMinor === input.amountMinor && t.currency === input.currency && t.kind === input.kind && Math.abs(t.paidAt - input.paidAt) <= 60000 && (!t.strongKey || !input.strongKey));
    // 无支付标识时的自动去重：同一笔（商家/金额/币种/性质一致，付款时间相差 ≤2 秒）只保留一条；
    // 两条都有不同的可靠标识时不合并，避免把真实的另一笔吞掉。
    const timeless = x => (x.flags || []).includes("无付款时间");
    const bothTimeless = t => timeless(t) && timeless(input) && t.source === input.source;
    const soft = s.transactions.find(t =>
      t.kind === input.kind && t.amountMinor === input.amountMinor && t.currency === input.currency &&
      !(t.strongKey && input.strongKey && t.strongKey !== input.strongKey) &&
      (bothTimeless(t) || (Math.abs(t.paidAt - input.paidAt) <= 2000 &&
        (t.merchant === input.merchant || t.merchant === "未知收款方" || input.merchant === "未知收款方"))));
    if (soft) {
      soft.observationCount++; soft.lastObservedAt = receipt.observedAt;
      if (soft.merchant === "未知收款方" && input.merchant !== "未知收款方") {
        soft.merchant = input.merchant;
        if (!soft.categoryManual && input.categoryHint && CATEGORIES.includes(input.categoryHint)) { soft.category = input.categoryHint; soft.categoryReason = input.categoryHintReason || "页面分类"; }
        soft.flags = soft.flags.filter(f => f !== "商家未知" && f !== "标题疑似ID，未作为商家");
        if (!soft.flags.length) soft.status = "POSTED";
      }
      return { kind: "DUPLICATE", transaction: soft };
    }
    if (near) { input.flags = (input.flags || []).concat("疑似重复：请确认是否为另一笔"); input.status = "REVIEW"; }
    const transaction = addTransaction(s, input, false); return { kind: transaction.status === "REVIEW" ? "REVIEW" : "ADDED", transaction };
  }
  function totals(s, filter) {
    const buckets = {};
    s.transactions.filter(filter || (() => true)).forEach(t => {
      const b = buckets[t.currency] || (buckets[t.currency] = { expense: 0, refund: 0, movement: 0, review: 0, net: 0, categories: {} });
      if (t.status !== "POSTED") { b.review += t.amountMinor; return; }
      if (t.kind === "REFUND") b.refund += t.amountMinor;
      else if (t.kind === "MOVEMENT") b.movement += t.amountMinor;
      else { b.expense += t.amountMinor; b.categories[t.category] = (b.categories[t.category] || 0) + t.amountMinor; }
      b.net = b.expense - b.refund;
    });
    return buckets;
  }
  function preview(s, operation) {
    const next = clone(s); operation(next); validateState(next);
    const changed = s.transactions.filter(t => { const other = next.transactions.find(x => x.id === t.id); return other && t.tripId !== other.tripId; });
    return { next, affectedCount: changed.length, affectedByCurrency: totals(s, t => changed.some(x => x.id === t.id)), affected: changed.map(t => ({ id: t.id, merchant: t.merchant, oldTrip: t.tripId, newTrip: next.transactions.find(x => x.id === t.id).tripId })) };
  }
  // ===================== 账单列表页解析（支付宝/微信） =====================
  // 规则编号对应交付说明中的 R1–R30；仅新增函数，不改动 parseReceipt/ingest 既有行为。
  const LIST_AMOUNT = /^([+-])?\s*¥?\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)$/;
  const LIST_INLINE_AMOUNT = /^(.+?)\s+([+-])?\s*¥?\s*(\d{1,3}(?:,\d{3})*\.\d{1,2})\s*元?$/; // OCR 单块模式：标题与金额同一行
  const LIST_TIME = /^(昨天|今天|\d{1,2}-\d{1,2}|\d{1,2}月\d{1,2}日|\d{4}-\d{2}-\d{2})\s+(\d{1,2}):(\d{2})$/;
  const LIST_CATEGORY = /^(餐饮美食|交通出行|投资理财|商业服务|日用百货|酒店旅游|生活服务|转账|退款|收入)$/;
  const LIST_STATUS = /^(交易关闭|已全额退款|已退款(?:\(¥?[\d.]+\))?|退款|已完成|已发货|待收货)$/;
  const LIST_NOISE = /^(筛选交易|查找交易|收支统计|全部|订单|筛选|本月|为您推荐|更多|搜索|查看)$/;
  const LIST_HEADER = /^(\d{4}年\d{1,2}月|支出\s|收入\s)/;
  const LIST_CATEGORY_MAP = { "餐饮美食": "餐饮", "交通出行": "交通", "日用百货": "购物", "酒店旅游": "住宿", "商业服务": "其他", "生活服务": "其他" };
  const REFUND_WINDOW = 7 * 86400000;   // R25：退款配对窗口 1 周
  const CLOCK_TOLERANCE = 5 * 60000;    // R29：允许分钟级时钟误差（退款可略早于付款）

  function sameMerchant(a, b) { // R26/R28：商品名规范化后相等或包含
    const norm = s => String(s || "").replace(/退款|平台商户|[-—·()（）\s]/g, "");
    const x = norm(a), y = norm(b);
    return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
  }
  function cleanListTitle(raw) { // R11
    let t = String(raw || "").trim();
    t = t.replace(/^\S{1,2}\s{2,}/, ""); // OCR 图标列的 1–2 字形噪声 + 多空格
    t = t.replace(/[-—][^-—]*订单[-—]?\s*\d{6,}.*$/, ""); // 「商家-美团订单-<长订单号>」保留商家名
    t = t.replace(/[-—]\d{10,}.*$/, "");
    t = t.replace(/^(?:扫二维码付款|扫收钱码付款)[-\s]*给/, "");
    t = t.replace(/^转账[-\s]*(?:转给|来自)/, "");
    t = t.replace(/^美团平台商户[-\s]*退款/, "美团");
    t = t.replace(/^退款[-\s]*/, "");
    return t.trim();
  }
  function listKind(title, sign, status, categoryLine) { // R8/R20
    if (sign === "-") return "EXPENSE";
    if (/退款/.test(title) || categoryLine === "退款" || /已退款|已全额退款/.test(status)) return "REFUND";
    if (/充值|提现|转入|转出|收益|发放/.test(title)) return "MOVEMENT";
    return null;
  }
  function listPaidAt(line, observedAt) { // R10/R30
    const m = String(line).match(LIST_TIME);
    if (!m) return null;
    const now = new Date(observedAt);
    const base = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const hh = +m[2], mi = +m[3];
    let day = base;
    if (m[1] === "昨天") day = base - 86400000;
    else if (m[1] !== "今天") {
      let y = now.getFullYear(), mo, d;
      if (/^\d{1,2}-\d{1,2}$/.test(m[1])) [mo, d] = m[1].split("-").map(Number);
      else if (/月/.test(m[1])) { const p = m[1].match(/(\d{1,2})月(\d{1,2})日/); mo = +p[1]; d = +p[2]; }
      else { const p = m[1].split("-").map(Number); y = p[0]; mo = p[1]; d = p[2]; }
      if (mo > now.getMonth() + 1) y -= 1;
      day = new Date(y, mo - 1, d).getTime();
    }
    return day + hh * 3600000 + mi * 60000;
  }
  function inferListCategory(title, kind, categoryLine, platform) { // R9/R22
    if (kind !== "EXPENSE") return "其他";
    if (platform === "alipay" && categoryLine) {
      if (categoryLine === "商业服务" && /书籍购买|图书|书店|买书/.test(title)) return "娱乐";
      const mapped = LIST_CATEGORY_MAP[categoryLine];
      if (mapped) return mapped;
    }
    const hit = classify({ rules: [] }, title, kind);
    return hit.category === "未分类" ? null : hit.category;
  }
  function parseListRows(text, observedAt, source) { // R2/R4/R5
    const platform = String(source || "").includes("Alipay") ? "alipay" : "wechat";
    const lines = toSimplified(String(text || "").replace(/\r/g, ""))
      .split("\n").map(s => s.trim()).filter(Boolean);
    const rows = []; let pendingTitle = null, current = null;
    for (const line of lines) {
      const amt = line.match(LIST_AMOUNT);
      // 无符号数字只有在“已有标题、尚未开行”时才当金额；否则是金额行后的划线原价
      if (amt && (amt[1] || pendingTitle)) { rows.push({ title: pendingTitle, sign: amt[1] || "+", amountText: amt[2], tail: [] }); pendingTitle = null; current = rows[rows.length - 1]; continue; }
      const inline = LIST_INLINE_AMOUNT.exec(line);
      if (inline) { rows.push({ title: inline[1], sign: inline[2] || "+", amountText: inline[3], tail: [] }); pendingTitle = null; current = rows[rows.length - 1]; continue; }
      if (current && (LIST_TIME.test(line) || LIST_CATEGORY.test(line) || LIST_STATUS.test(line) || /^[\d.,]+$/.test(line))) { current.tail.push(line); continue; }
      if (LIST_NOISE.test(line) || LIST_HEADER.test(line)) continue;
      pendingTitle = line; current = null;
    }
    const receipts = rows.map((row, i) => rowToReceipt(row, i, observedAt, platform, source)).filter(Boolean);
    settleClosed(receipts);   // R28：交易关闭按商品名与退款成对
    pairRefunds(receipts);    // R25/R26/R29：1 周窗口、名称一致、允许分钟级提前
    settleRefunds(receipts);  // R24：净额为 0 整对丢弃
    return receipts;
  }
  function rowToReceipt(row, index, observedAt, platform, source) { // R6/R7/R12/R17/R18/R23/R27
    const rawTitle = (row.title || "").trim();
    const tail = row.tail || [];
    const status = tail.find(l => LIST_STATUS.test(l)) || "";
    const categoryLine = tail.find(l => LIST_CATEGORY.test(l)) || "";
    if (/^(收入|投资理财|转账)$/.test(categoryLine)) return null; // R23
    const timeLine = tail.find(l => LIST_TIME.test(l)) || "";
    const title = cleanListTitle(rawTitle);
    // OCR 会把支付宝的掩码「**洋」读成 ##洋 / *#*洋 / x**洋 等特符，或读成别的汉字；带掩码/特符的一律不当商家
    const masked = /[*#×]/.test(title) || /^[xX]/.test(title);
    const idLike = /^[A-Za-z0-9_\-]{12,}$/.test(title) || (title && title.replace(/\D/g, "").length / title.length > 0.5);
    const merchant = !title || idLike || masked ? "未知收款方" : title;
    let kind = listKind(title, row.sign, status, categoryLine);
    if (!kind && /已退款|已全额退款/.test(status)) kind = "REFUND";
    if (kind === "MOVEMENT") return null; // R23：资金搬运不计入
    const amountMinor = Math.round(Number(row.amountText.replace(/,/g, "")) * 100);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) return null;
    const paidAt = timeLine ? listPaidAt(timeLine, observedAt) : null;
    if (!paidAt) return null; // 页面显示不全（时间行被遮挡/裁切）不录入
    const flags = [];
    if (!title) flags.push("商家未知");
    if (masked) flags.push("商家被掩码");
    if (idLike) flags.push("标题疑似ID，未作为商家");
    if (!kind) flags.push("收支方向不明");
    if (kind === "REFUND") flags.push("退款需人工关联原支出");
    const category = inferListCategory(title || merchant, kind || "EXPENSE", categoryLine, platform);
    const receipt = {
      merchant, amountMinor, currency: "CNY", kind: kind || "EXPENSE",
      paidAt, observedAt, timeApprox: true,
      categoryHint: category, categoryHintReason: category ? "列表页分类/关键词" : null,
      status: flags.length ? "REVIEW" : "POSTED", confidence: flags.length ? 0.6 : 0.9,
      source, flags, statusText: status, closed: /交易关闭/.test(status),
      needsDetail: platform === "wechat" && !categoryLine, // R27：微信无分类不批量入账
      allowSoftMerge: true, rowIndex: index
    };
    if (receipt.needsDetail) receipt.flags.push("需打开订单详情导入");
    return receipt;
  }
  function settleClosed(receipts) { // R28/R30
    for (const c of receipts.filter(r => r.closed)) {
      const refund = receipts.find(r => r.kind === "REFUND" && !r.__closedPair &&
        sameMerchant(r.merchant, c.merchant) && Math.abs(r.paidAt - c.paidAt) <= REFUND_WINDOW);
      if (refund) {
        c.dropped = true; refund.dropped = true; refund.__closedPair = true;
        receipts.filter(e => e.kind === "EXPENSE" && e !== c && !e.dropped &&
          sameMerchant(e.merchant, c.merchant) && e.amountMinor === c.amountMinor &&
          Math.abs(e.paidAt - c.paidAt) <= REFUND_WINDOW && /已全额退款/.test(e.statusText))
          .forEach(e => { e.dropped = true; });
      } else { c.dropped = true; c.flags.push("交易关闭缺对应退款，待核对"); }
    }
  }
  function pairRefunds(receipts) { // R25/R26/R29
    const expenses = receipts.filter(r => r.kind === "EXPENSE");
    for (const r of receipts.filter(r => r.kind === "REFUND" && !r.__closedPair)) {
      const hit = expenses.find(e => !e.dropped && !e.closed &&
        sameMerchant(e.merchant, r.merchant) &&
        (r.paidAt - e.paidAt) >= -CLOCK_TOLERANCE && (r.paidAt - e.paidAt) <= REFUND_WINDOW &&
        (e.__refunded || 0) + r.amountMinor <= e.amountMinor);
      if (hit) { r.refundOfIndex = receipts.indexOf(hit); hit.__refunded = (hit.__refunded || 0) + r.amountMinor; }
    }
  }
  function settleRefunds(receipts) { // R24
    const byExpense = new Map();
    for (const r of receipts) {
      if (r.kind !== "REFUND" || r.refundOfIndex == null) continue;
      const e = receipts[r.refundOfIndex];
      if (!byExpense.has(e)) byExpense.set(e, []);
      byExpense.get(e).push(r);
    }
    for (const [expense, refunds] of byExpense) {
      const refunded = refunds.reduce((n, r) => n + r.amountMinor, 0);
      if (refunded >= expense.amountMinor) {
        expense.dropped = true;
        refunds.forEach(r => { r.dropped = true; r.refundOfIndex = null; });
      }
    }
  }
  function ingestListRows(s, receipts, fingerprint) { // R27：跳过 dropped/needsDetail
    const list = receipts.filter(r => !r.dropped && !r.needsDetail);
    const byReceipt = new Map();
    for (const r of list.filter(r => r.kind === "EXPENSE")) byReceipt.set(r, ingest(s, r, fingerprint));
    return list.map(r => {
      if (r.kind === "EXPENSE") return byReceipt.get(r);
      const origin = r.refundOfIndex != null ? receipts[r.refundOfIndex] : null;
      const originResult = origin ? byReceipt.get(origin) : null;
      if (originResult && originResult.transaction) {
        r.refundOf = originResult.transaction.id;
        r.flags = (r.flags || []).filter(f => f !== "退款需人工关联原支出");
        if (!r.flags.length) r.status = "POSTED";
      }
      return ingest(s, r, fingerprint);
    });
  }
  return { CATEGORIES, KINDS, CURRENCIES, clone, emptyState, moneyToMinor, validateState, overlap, classify, autoTrip, recomputeAssignments, tripPhase, addTrip, changeTrip, endTrip, cancelTrip, assign, restoreAuto, addTransaction, editTransaction, discard, removeTransaction, removeTransactions, restoreDeletedTransactions, removeTrip, parseReceipt, ingest, totals, preview, parseListRows, ingestListRows, sameMerchant };
});
