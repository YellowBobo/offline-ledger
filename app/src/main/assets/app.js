(function () {
  "use strict";
  const C = LedgerCore, R = LedgerRepository;
  const $ = id => document.getElementById(id);
  const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const symbols = { CNY: "¥", USD: "$", EUR: "€", HKD: "HK$" };
  const money = (minor, currency = "CNY") => (symbols[currency] || currency + " ") + (minor / 100).toFixed(2);
  const time = value => new Date(value).toLocaleString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  const timezone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "设备本地时区"; } catch (_) { return "设备本地时区"; } };
  const dateInput = value => { const d = new Date(value), p = n => String(n).padStart(2, "0"); return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds()); };
  const parseTime = value => { const n = new Date(value).getTime(); if (!Number.isSafeInteger(n)) throw new Error("请选择有效日期与时间"); return n; };
  let state = null, modalSubmit = null, toastTimer;
  let batchMode = false, visibleIds = []; const batchSelected = new Set();
  function toast(message) { $("toast").textContent = message; $("toast").hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $("toast").hidden = true; }, 4800); }
  function safely(fn) { try { return fn(); } catch (e) { toast(e.message || "操作失败"); return null; } }
  function tripName(id) { const t = state && state.trips.find(x => x.id === id); return t ? t.name : "日常消费"; }
  function options(values, current) { return values.map(v => '<option value="' + esc(v.value) + '"' + (v.value === current ? " selected" : "") + '>' + esc(v.label) + '</option>').join(""); }
  function tripOptions(current) { return options([{ value: "", label: "日常消费（人工锁定）" }].concat(state.trips.map(t => ({ value: t.id, label: t.name + " · " + C.tripPhase(t, Date.now()) }))), current || ""); }
  function scopeFilter(t) { const scope = $("scope").value; return scope === "all" || (scope === "daily" ? t.tripId === null : t.tripId === scope); }
  function render() {
    try { state = R.read(); $("fatal").hidden = true; } catch (e) { $("fatal").hidden = false; $("fatal").textContent = e.message + "。请勿清除应用数据。"; return; }
    const oldScope = $("scope").value || "all";
    $("scope").innerHTML = options([{ value: "all", label: "全部账本" }, { value: "daily", label: "日常消费" }].concat(state.trips.map(t => ({ value: t.id, label: t.name }))), oldScope);
    if (!$("scope").value) $("scope").value = "all";
    $("scope-name").textContent = $("scope").value === "all" ? "全部账本" : $("scope").value === "daily" ? "日常消费" : tripName($("scope").value);
    const totals = C.totals(state, scopeFilter), cny = totals.CNY || { expense: 0, refund: 0, net: 0, review: 0 };
    $("net-total").textContent = money(cny.net); $("expense-total").textContent = money(cny.expense); $("refund-total").textContent = money(cny.refund);
    $("other-currencies").textContent = Object.keys(totals).filter(c => c !== "CNY").map(c => c + " 净消费 " + money(totals[c].net, c)).join(" · ");
    $("review-count").textContent = state.transactions.filter(t => scopeFilter(t) && t.status === "REVIEW").length + " 笔";
    const active = state.trips.find(t => C.tripPhase(t, Date.now()) === "进行中"); $("active-trip").textContent = active ? active.name : "日常消费";
    const search = $("search").value.trim().toLowerCase(), status = $("status-filter").value;
    const list = state.transactions.filter(t => scopeFilter(t) && (status === "all" || t.status === status) && (!search || (t.merchant + t.category + tripName(t.tripId)).toLowerCase().includes(search))).sort((a, b) => b.paidAt - a.paidAt);
    visibleIds = list.map(t => t.id);
    for (const id of Array.from(batchSelected)) if (!state.transactions.some(t => t.id === id)) batchSelected.delete(id);
    $("batch-bar").hidden = !batchMode;
    $("batch-toggle").textContent = batchMode ? "退出批量" : "批量选择";
    $("batch-count").textContent = "已选 " + batchSelected.size + " 笔";
    $("batch-delete").disabled = !batchSelected.size;
    const restorable = state.audit.filter(x => x.action === "删除交易" && x.before && !state.transactions.some(t => t.id === x.objectId));
    $("restore-deleted").hidden = !restorable.length;
    $("restore-deleted").textContent = "恢复被删交易（" + restorable.length + " 笔）";
    $("transactions").innerHTML = list.length ? list.map(t => {
      const sign = t.kind === "REFUND" ? "+" : t.kind === "EXPENSE" ? "−" : "";
      const cls = t.kind === "REFUND" ? "refund" : t.kind === "EXPENSE" ? "expense" : "movement";
      const picked = batchMode && batchSelected.has(t.id);
      return '<button type="button" class="transaction' + (picked ? " selected" : "") + '" data-tx="' + esc(t.id) + '"' + (batchMode ? ' aria-pressed="' + picked + '"' : '') + '>' + (batchMode ? '<span class="batch-check">' + (picked ? "✓" : "") + '</span>' : '') + '<span class="category-icon">' + esc(t.category.slice(0, 1)) + '</span><span class="tx-main"><strong>' + esc(t.merchant) + '</strong><span class="tx-meta"><span>' + esc(time(t.paidAt)) + '</span><span>' + esc(t.category) + ' · ' + esc(tripName(t.tripId)) + '</span>' + (t.assignmentMode === "MANUAL" ? '<span class="badge">手动归属</span>' : "") + '</span></span><span class="tx-right"><span class="amount-' + cls + '">' + sign + esc(money(t.amountMinor, t.currency)) + '</span><br><span class="badge ' + (t.status === "REVIEW" ? "warning" : "") + '">' + (t.status === "REVIEW" ? "待复核" : t.kind === "MOVEMENT" ? "资金往来" : "已入账") + '</span></span></button>';
    }).join("") : '<div class="empty"><strong>这里还没有消费记录</strong><p>记一笔，或到“识别”处理单笔付款文字。<br>电脑预览可在设置中载入虚构示例。</p></div>';
    renderTrips(); renderAudit(); renderMonitor();
  }
  function renderTrips() {
    $("trips").innerHTML = state.trips.slice().sort((a, b) => b.startAt - a.startAt).map(t => {
      const b = C.totals(state, x => x.tripId === t.id).CNY || { net: 0 };
      const phase = C.tripPhase(t, Date.now()), locked = state.transactions.filter(x => x.tripId === t.id && x.assignmentMode === "MANUAL").length;
      return '<article class="trip-card"><div class="section-heading"><h4>' + esc(t.name) + '</h4><span class="tag">' + esc(phase) + '</span></div><div class="subtle">' + esc(time(t.startAt)) + '<br>至 ' + esc(t.endAt == null ? "手动结束" : time(t.endAt)) + '<br>' + esc(t.timezone) + '</div><div class="trip-total">' + esc(money(b.net)) + '<span class="subtle"> CNY 净消费</span></div><div class="subtle">人工锁定 ' + locked + ' 笔 · 取消行程仍保留历史账目</div><div class="button-row"><button type="button" class="secondary" data-trip-action="edit" data-trip-id="' + esc(t.id) + '">调整区间</button>' + (t.endAt == null && t.status === "NORMAL" ? '<button type="button" class="primary" data-trip-action="end" data-trip-id="' + esc(t.id) + '">结束行程</button>' : "") + (t.status === "NORMAL" ? '<button type="button" class="secondary" data-trip-action="cancel" data-trip-id="' + esc(t.id) + '">取消行程</button>' : "") + '<button type="button" class="danger-button" data-trip-action="delete" data-trip-id="' + esc(t.id) + '">删除行程</button></div></article>';
    }).join("") || '<div class="empty"><strong>先为一段旅途取个名字</strong><p>支持回填起点，也能把提前买的票手动归入行程。</p></div>';
  }
  function renderAudit() { $("audit").innerHTML = state.audit.slice(-12).reverse().map(a => '<div class="audit-entry">' + esc(a.action) + '<time>' + esc(time(a.at)) + '</time></div>').join("") || '<p class="subtle">尚无修改记录。</p>'; }
  function renderMonitor() {
    if (!R.native) { $("monitor-state").textContent = "电脑预览不具备跨应用监测。下方按钮不会申请电脑屏幕权限。"; ["open-accessibility", "enable-monitor", "stop-monitor", "auto-resume", "battery-exempt", "app-settings"].forEach(id => $(id).disabled = true); return; }
    try {
      const m = JSON.parse(AndroidStore.monitorStatus());
      $("monitor-state").textContent = (m.enabled ? "监测已启用" : "监测已停止") + " · " + (m.connected ? "系统服务已连接" : "系统服务未连接，可能漏记") + " · " + m.lastStatus;
      document.querySelectorAll('input[name="allowed"]').forEach(input => input.checked = (m.packages || []).includes(input.value));
      $("auto-resume").checked = AndroidStore.autoResumeEnabled();
      $("battery-exempt").textContent = AndroidStore.batteryExempt() ? "已在电池优化白名单" : "加入电池优化白名单";
    } catch (e) { $("monitor-state").textContent = "监测状态读取失败：" + e.message; }
  }
  function showForm(title, body, handler, saveLabel = "保存") {
    $("modal-title").textContent = title; $("modal-body").innerHTML = body; $("save-modal").textContent = saveLabel; $("modal-error").hidden = true; modalSubmit = handler;
    if (!$("modal").open) $("modal").showModal();
  }
  function commit(operation, success) { const result = R.update(operation); render(); toast(success || "已保存"); return result; }
  function previewOperation(title, operation) {
    const before = R.read(), p = C.preview(before, operation);
    const rows = p.affected.slice(0, 12).map(x => '<div class="preview-table">' + esc(x.merchant) + '：' + esc(tripName(x.oldTrip)) + ' → ' + esc(x.newTrip ? (p.next.trips.find(t => t.id === x.newTrip) || {}).name : "日常消费") + '</div>').join("");
    const amount = Object.keys(p.affectedByCurrency).map(c => c + " 支出 " + money(p.affectedByCurrency[c].expense, c) + "／退款 " + money(p.affectedByCurrency[c].refund, c)).join("；");
    showForm(title + " · 确认影响", '<div class="notice">将重新归属 ' + p.affectedCount + ' 笔交易。人工锁定的归属不因时间区间变化被覆盖。</div><p class="subtle">' + esc(amount || "没有已有交易受影响") + '</p>' + rows + (p.affected.length > 12 ? '<p class="subtle">另有 ' + (p.affected.length - 12) + ' 笔。</p>' : ""), () => {
      commit(s => { if (s.revision !== before.revision) throw new Error("账本在预览后发生变化，请取消并重新预览"); return operation(s); }, "区间与归属已保存");
    }, "确认保存");
  }
  function newTrip() {
    showForm("新建行程", '<label>行程名称<input name="name" required maxlength="80" placeholder="例如：冬日短途"></label><label>开始时间<input name="start" type="datetime-local" step="1" required value="' + dateInput(Date.now()) + '"></label><label>结束时间（可空，之后手动结束）<input name="end" type="datetime-local" step="1"></label><p class="subtle">支持过去与未来起点。时区：' + esc(timezone()) + '。存在未结束行程时，请先结束它。</p>', form => {
      const input = { name: form.get("name"), startAt: parseTime(form.get("start")), endAt: form.get("end") ? parseTime(form.get("end")) : null, timezone: timezone() };
      previewOperation("新建行程", s => C.addTrip(s, input)); return false;
    }, "预览影响");
  }
  function tripAction(action, tripId) {
    const t = state.trips.find(x => x.id === tripId); if (!t) return;
    if (action === "edit") {
      showForm("调整行程区间", '<label>行程名称<input name="name" required value="' + esc(t.name) + '"></label><label>开始时间<input name="start" type="datetime-local" step="1" required value="' + dateInput(t.startAt) + '"></label><label>结束时间（可空）<input name="end" type="datetime-local" step="1" value="' + (t.endAt == null ? "" : dateInput(t.endAt)) + '"></label>', form => {
        const patch = { name: String(form.get("name")).trim(), startAt: parseTime(form.get("start")), endAt: form.get("end") ? parseTime(form.get("end")) : null };
        previewOperation("调整区间", s => C.changeTrip(s, tripId, patch)); return false;
      }, "预览影响");
    } else if (action === "end") {
      showForm("结束行程", '<label>结束时间<input name="end" type="datetime-local" step="1" required value="' + dateInput(Date.now()) + '"></label><label>下一段行程名称（留空＝仅结束）<input name="next" maxlength="80" placeholder="留空，后续消费归为日常"></label><div class="notice">结束行程不会停止监测。新行程默认从该结束时刻开始。</div>', form => {
        const end = parseTime(form.get("end")), next = String(form.get("next") || "").trim(); previewOperation(next ? "结束并新建" : "仅结束行程", s => C.endTrip(s, tripId, end, next)); return false;
      }, "预览影响");
    } else if (action === "cancel") {
      showForm("取消行程，不删除账目", '<label>结束时间<input name="end" type="datetime-local" step="1" required value="' + dateInput(t.endAt == null ? Math.max(Date.now(), t.startAt + 1000) : t.endAt) + '"></label><label class="checkbox-label"><input name="daily" type="checkbox">把未人工锁定的该行程消费转回日常</label><p class="subtle">默认保留账目在取消行程下。选择转回日常会显式锁定这些记录的日常归属。</p>', form => {
        const end = parseTime(form.get("end")), daily = !!form.get("daily"); previewOperation("取消行程", s => C.cancelTrip(s, tripId, end, daily)); return false;
      }, "预览影响");
    } else if (action === "delete") {
      const affected = state.transactions.filter(x => x.tripId === tripId).length;
      showForm("删除这个行程？", '<div class="notice">行程本身会被删除；已归属它的 ' + affected + ' 笔消费不会删除，会转为「日常消费（人工锁定）」，修改记录可追溯。</div><p>' + esc(t.name) + ' · ' + esc(C.tripPhase(t, Date.now())) + '</p>', () => commit(s => C.removeTrip(s, tripId), "行程已删除，相关消费转为日常"), "确认删除");
    }
  }
  function newTransaction() {
    const refunds = state.transactions.filter(t => t.kind === "EXPENSE" && t.status === "POSTED");
    showForm("记一笔", '<label>商家／收款方<input name="merchant" required maxlength="120" placeholder="例如：街角米粉店"></label><div class="form-grid"><label>金额<input name="amount" type="text" inputmode="decimal" required placeholder="0.00"></label><label>币种<select name="currency">' + options(C.CURRENCIES.map(x => ({ value: x, label: x })), "CNY") + '</select></label></div><label>实际付款时间<input name="paidAt" type="datetime-local" step="1" required value="' + dateInput(Date.now()) + '"></label><div class="form-grid"><label>性质<select name="kind"><option value="EXPENSE">消费支出</option><option value="REFUND">退款</option><option value="MOVEMENT">资金往来／押金等</option></select></label><label>类别<select name="category"><option value="">按商家自动判断</option>' + options(C.CATEGORIES.map(x => ({ value: x, label: x })), "") + '</select></label></div><label>归属<select name="trip"><option value="AUTO">按时间自动归属</option>' + tripOptions(null) + '</select></label><label>退款关联原支出（仅退款时使用）<select name="refundOf"><option value="">未关联</option>' + options(refunds.map(t => ({ value: t.id, label: t.merchant + " · " + money(t.amountMinor, t.currency) })), "") + '</select></label><p class="subtle">手动指定行程可以覆盖提前购票；未关联退款先不计入已入账。</p>', form => {
      const kind = form.get("kind"), refundOf = kind === "REFUND" ? form.get("refundOf") || null : null;
      const input = { merchant: form.get("merchant"), amount: form.get("amount"), currency: form.get("currency"), paidAt: parseTime(form.get("paidAt")), kind, refundOf, category: form.get("category") || undefined };
      if (form.get("trip") !== "AUTO") { input.assignmentMode = "MANUAL"; input.tripId = form.get("trip") || null; }
      commit(s => { const t = C.addTransaction(s, input, true); if (kind === "REFUND" && !refundOf) { t.status = "REVIEW"; t.flags.push("退款需人工关联原支出"); } }, "已记录");
    });
  }
  function confirmDelete(txId) {
    const t = state.transactions.find(x => x.id === txId); if (!t) return;
    showForm("删除这笔交易？", '<div class="notice">删除后不可撤销；修改记录里会保留“删除交易”。</div><p>' + esc(t.merchant) + ' · ' + esc(money(t.amountMinor, t.currency)) + ' · ' + esc(time(t.paidAt)) + '</p>', () => commit(s => C.removeTransaction(s, txId), "已删除这笔记录"), "确认删除");
  }
  function txDetail(txId) {
    const t = state.transactions.find(x => x.id === txId); if (!t) return;
    const body = '<div class="detail-note">来源：' + esc(t.source) + '<br>首次识别：' + esc(time(t.observedAt)) + '<br>当前归属：' + esc(tripName(t.tripId)) + '（' + (t.assignmentMode === "MANUAL" ? "人工锁定" : "自动") + '）<br>分类依据：' + esc(t.categoryReason) + '<br>观察次数：' + t.observationCount + (t.timeApprox ? '<br>付款时间目前使用识别时间代替' : "") + (t.flags.length ? '<br>待核原因：' + esc(t.flags.join("；")) : "") + '</div><label>商家<input name="merchant" required value="' + esc(t.merchant) + '"></label><label>金额（' + esc(t.currency) + '）<input name="amount" required inputmode="decimal" value="' + (t.amountMinor / 100).toFixed(2) + '"></label><label>实际付款时间<input name="paidAt" type="datetime-local" step="1" required value="' + dateInput(t.paidAt) + '"></label><label>类别<select name="category">' + options(C.CATEGORIES.map(x => ({ value: x, label: x })), t.category) + '</select></label><label>归属<select name="trip"><option value="KEEP">保持原归属</option>' + tripOptions(t.tripId) + '</select></label><label class="checkbox-label"><input name="rule" type="checkbox">仅为该商家建立以后使用的分类规则</label>' + (t.status === "REVIEW" ? '<label class="checkbox-label"><input name="confirm" type="checkbox">我已核实金额、商家、时间和是否重复，确认入账</label>' : "") + '<div class="mini-buttons"><button type="button" class="secondary" id="restore-auto">恢复按时间自动归属</button>' + (t.status === "REVIEW" ? '<button type="button" class="danger-button" id="discard-candidate">排除这条候选</button>' : "") + (t.kind === "REFUND" && !t.refundOf ? '<button type="button" class="secondary" id="link-refund">关联原支出</button>' : "") + '<button type="button" class="danger-button" id="delete-tx">删除这笔</button></div>';
    showForm("交易详情与调整", body, form => {
      const confirm = !!form.get("confirm");
      if (confirm && t.kind === "REFUND" && !t.refundOf) throw new Error("请先关联原支出，再确认退款");
      const patch = { merchant: form.get("merchant"), amount: form.get("amount"), paidAt: parseTime(form.get("paidAt")), category: form.get("category"), rule: !!form.get("rule"), confirm };
      commit(s => { C.editTransaction(s, txId, patch); if (form.get("trip") !== "KEEP") C.assign(s, txId, form.get("trip") || null); }, "本笔调整已保存");
    });
    $("modal-body").querySelector('select[name="trip"]').value = "KEEP";
    $("restore-auto").addEventListener("click", () => safely(() => { commit(s => C.restoreAuto(s, txId), "已恢复自动归属"); $("modal").close(); }));
    if ($("discard-candidate")) $("discard-candidate").addEventListener("click", () => {
      showForm("确认排除识别候选", '<div class="notice">仅排除这条待复核候选，不会删除已入账交易。操作保留在修改记录中。</div><p>' + esc(t.merchant) + ' · ' + esc(money(t.amountMinor, t.currency)) + '</p>', () => commit(s => C.discard(s, txId), "候选已排除"), "确认排除");
    });
    if ($("link-refund")) $("link-refund").addEventListener("click", () => linkRefund(txId));
    $("delete-tx").addEventListener("click", () => confirmDelete(txId));
  }
  function linkRefund(txId) {
    const t = state.transactions.find(x => x.id === txId), originals = state.transactions.filter(x => x.kind === "EXPENSE" && x.status === "POSTED" && x.currency === t.currency);
    showForm("关联退款原支出", '<label>原支出<select name="original" required><option value="">请选择</option>' + options(originals.map(x => ({ value: x.id, label: x.merchant + " · " + money(x.amountMinor, x.currency) + " · " + time(x.paidAt) })), "") + '</select></label><div class="notice">默认继承原支出的归属；如果此退款已人工指定其他归属，则保留。累计退款不能超过原支出。</div>', form => {
      commit(s => {
        const refund = s.transactions.find(x => x.id === txId), original = s.transactions.find(x => x.id === form.get("original"));
        if (!original || original.kind !== "EXPENSE") throw new Error("请选择原支出");
        const before = C.clone(refund); refund.refundOf = original.id;
        if (refund.assignmentMode === "AUTO") { refund.tripId = original.tripId; refund.assignmentMode = "MANUAL"; }
        C.editTransaction(s, txId, { confirm: true });
        s.audit.push({ id: "link_" + Date.now(), at: Date.now(), action: "关联退款", objectId: txId, before, after: C.clone(refund) });
      }, "退款已关联并入账");
    }, "确认关联并入账");
  }
  function exampleReceipt() { return "付款成功\n商家名称：示例米粉店（虚构）\n实付金额：24.00元\n付款时间：" + dateInput(Date.now()).replace("T", " ") + "\n交易单号：DEMO" + Date.now(); }
  function parseReceipt() {
    const parsed = C.parseReceipt($("receipt-text").value, Date.now(), $("receipt-source").value);
    $("receipt-result").hidden = false;
    if (!parsed.ok) { $("receipt-result").textContent = parsed.reason; return; }
    const result = commit(s => C.ingest(s, parsed.receipt, R.fingerprint));
    const label = { ADDED: "自动入账", REVIEW: "进入待复核", DUPLICATE: "同笔交易：仅增加观察次数", CONFLICT: "同标识金额冲突：保留原值并待核" }[result.kind];
    $("receipt-result").textContent = label + " · " + result.transaction.merchant + " · " + money(result.transaction.amountMinor, result.transaction.currency) + (result.transaction.flags.length ? " · " + result.transaction.flags.join("；") : "");
    if (result.kind !== "DUPLICATE" && result.transaction && (!result.transaction.category || result.transaction.category === "未分类")) offerClassification(result.transaction.id);
    $("receipt-text").value = "";
  }
  function scanBillList() {
    if (!R.native) throw new Error("电脑预览不支持扫描手机账单");
    AndroidStore.requestBillListScan();
    let tries = 0;
    const timer = setInterval(() => {
      const text = AndroidStore.takeBillListText();
      if (text) { clearInterval(timer); importBillList(text); return; }
      if (++tries > 15) {
        clearInterval(timer);
        toast("没取到支付宝账单文本：请把支付宝账单列表放在前台，并确认无障碍已开启");
      }
    }, 300);
  }
  function importBillList(text) {
    const receipts = C.parseListRows(text, Date.now(), "com.eg.android.AlipayGphone");
    if (!receipts.length) { toast("没有解析到账单行（页面可能不支持或文本不完整）"); return; }
    const usable = receipts.filter(r => !r.dropped && !r.needsDetail);
    const refunds = usable.filter(r => r.kind === "REFUND").length;
    showForm("导入账单列表", '<div class="notice">解析到 ' + receipts.length + ' 行：可入账 ' + usable.length + ' 行（其中退款 ' + refunds + ' 行），其余为退款合并/待详情/已跳过。</div><p class="subtle">单次导入，不做批量识别模式；导入后可逐条在账本核对。</p>', () => {
      commit(s => { C.ingestListRows(s, receipts, R.fingerprint); }, "账单列表已导入");
    }, "确认导入");
  }
  function loadDemo() {
    if (R.native) throw new Error("虚构演示数据仅在电脑预览提供");
    if (state.transactions.length || state.trips.length) throw new Error("请刷新空白预览后再载入示例；不会覆盖已有记录");
    const now = Date.now();
    commit(s => {
      const trip = C.addTrip(s, { name: "冬日短途 · 虚构示例", startAt: now - 86400000, timezone: timezone() });
      C.addTransaction(s, { merchant: "示例米粉店 · 虚构", amount: "24.00", paidAt: now - 3600000, source: "虚构交互示例" }, true);
      C.addTransaction(s, { merchant: "示例民宿 · 虚构", amount: "268.00", paidAt: now - 7200000, source: "虚构交互示例" }, true);
      const ticket = C.addTransaction(s, { merchant: "示例景区门票 · 虚构", amount: "80.00", paidAt: now - 5 * 86400000, source: "虚构交互示例" }, true); C.assign(s, ticket.id, trip.id);
      C.addTransaction(s, { merchant: "示例便利店 · 虚构", amount: "12.50", paidAt: now - 3 * 86400000, source: "虚构交互示例" }, true);
      C.addTransaction(s, { merchant: "未知收款方 · 虚构", amount: "35.00", paidAt: now - 1200000, status: "REVIEW", flags: ["商家待核"], source: "虚构交互示例" }, false);
    }, "已载入虚构示例，刷新将清空");
  }
  document.querySelectorAll("[data-tab]").forEach(button => button.addEventListener("click", () => {
    document.querySelectorAll("[data-tab]").forEach(b => b.classList.toggle("active", b === button)); document.querySelectorAll(".panel").forEach(p => p.hidden = p.id !== "panel-" + button.dataset.tab); render();
  }));
  $("scope").addEventListener("change", render); $("status-filter").addEventListener("change", render); $("search").addEventListener("input", render);
  $("add-transaction").addEventListener("click", () => safely(newTransaction)); $("add-trip").addEventListener("click", () => safely(newTrip));
  $("transactions").addEventListener("click", e => {
    const button = e.target.closest("[data-tx]"); if (!button) return;
    if (batchMode) { const id = button.dataset.tx; if (batchSelected.has(id)) batchSelected.delete(id); else batchSelected.add(id); render(); return; }
    safely(() => txDetail(button.dataset.tx));
  });
  $("batch-toggle").addEventListener("click", () => { batchMode = !batchMode; batchSelected.clear(); render(); });
  $("batch-all").addEventListener("click", () => {
    const all = visibleIds.length > 0 && visibleIds.every(id => batchSelected.has(id));
    visibleIds.forEach(id => all ? batchSelected.delete(id) : batchSelected.add(id));
    render();
  });
  $("batch-cancel").addEventListener("click", () => { batchMode = false; batchSelected.clear(); render(); });
  $("batch-delete").addEventListener("click", () => safely(() => {
    if (!batchSelected.size) throw new Error("请先选择要删除的记录");
    const chosen = state.transactions.filter(t => batchSelected.has(t.id));
    const review = chosen.filter(t => t.status === "REVIEW").length;
    const sample = chosen.slice(0, 6).map(t => '<div class="preview-table">' + esc(t.merchant) + ' · ' + esc(money(t.amountMinor, t.currency)) + ' · ' + (t.status === "REVIEW" ? "待复核" : "已入账") + '</div>').join("");
    showForm("批量删除 " + chosen.length + " 笔记录？", '<div class="notice">删除后不可撤销；修改记录里会逐笔保留“删除交易”。含关联退款的支出不能单独删除（需连同退款一起选中）。</div><p class="subtle">待复核 ' + review + ' 笔 · 已入账 ' + (chosen.length - review) + ' 笔</p>' + sample + (chosen.length > 6 ? '<p class="subtle">另有 ' + (chosen.length - 6) + ' 笔。</p>' : ""), () => {
      commit(s => C.removeTransactions(s, Array.from(batchSelected)), "已删除 " + chosen.length + " 笔记录");
      batchSelected.clear();
    }, "确认删除");
  }));
  $("restore-deleted").addEventListener("click", () => safely(() => {
    const n = state.audit.filter(x => x.action === "删除交易" && x.before && !state.transactions.some(t => t.id === x.objectId)).length;
    if (!n) throw new Error("没有可恢复的被删交易");
    showForm("恢复被删交易？", '<div class="notice">将从「删除交易」的修改记录快照恢复 ' + n + ' 笔交易；已存在的记录不会重复添加，操作写入修改记录。</div>', () => {
      commit(s => C.restoreDeletedTransactions(s), "已恢复被删交易");
    }, "确认恢复");
  }));
  let swipeButton = null, swipeStartX = 0, swipeStartY = 0, swipeActive = false;
  $("transactions").addEventListener("touchstart", e => {
    if (batchMode) { swipeButton = null; return; }
    swipeButton = e.target.closest("[data-tx]"); swipeActive = false;
    if (!swipeButton) return;
    swipeStartX = e.touches[0].clientX; swipeStartY = e.touches[0].clientY;
    swipeButton.style.transition = "none";
  }, { passive: true });
  $("transactions").addEventListener("touchmove", e => {
    if (!swipeButton) return;
    const dx = e.touches[0].clientX - swipeStartX, dy = e.touches[0].clientY - swipeStartY;
    if (!swipeActive) {
      if (Math.abs(dx) < 18 || Math.abs(dx) <= Math.abs(dy)) return;
      swipeActive = true;
    }
    if (dx < 0) { e.preventDefault(); swipeButton.style.transform = "translateX(" + Math.max(dx, -120) + "px)"; }
  }, { passive: false });
  $("transactions").addEventListener("touchend", () => {
    if (!swipeButton) return;
    const button = swipeButton, active = swipeActive;
    const dx = parseFloat((button.style.transform.match(/-?\d+(?:\.\d+)?/) || ["0"])[0]);
    swipeButton = null; swipeActive = false;
    if (!active) return;
    button.style.transform = ""; button.style.transition = "";
    if (dx <= -80) safely(() => confirmDelete(button.dataset.tx));
  });
  $("trips").addEventListener("click", e => { const button = e.target.closest("[data-trip-action]"); if (button) safely(() => tripAction(button.dataset.tripAction, button.dataset.tripId)); });
  $("receipt-example").addEventListener("click", () => { $("receipt-text").value = exampleReceipt(); $("receipt-source").value = "示例来源"; toast("已填入虚构凭证，不是真实消费"); });
  $("parse-receipt").addEventListener("click", () => safely(parseReceipt)); $("scan-list").addEventListener("click", () => safely(scanBillList)); $("load-demo").addEventListener("click", () => safely(loadDemo));
  $("modal-form").addEventListener("submit", e => {
    e.preventDefault(); try { const result = modalSubmit(new FormData(e.target)); if (result !== false) { $("modal").close(); render(); } } catch (error) { $("modal-error").textContent = error.message; $("modal-error").hidden = false; }
  });
  ["close-modal", "cancel-modal"].forEach(id => $(id).addEventListener("click", () => $("modal").close()));
  $("open-accessibility").addEventListener("click", () => safely(() => AndroidStore.openAccessibility()));
  $("auto-resume").addEventListener("change", e => safely(() => {
    if (!AndroidStore.setAutoResume(e.target.checked)) throw new Error("无法保存保活设置");
    toast(e.target.checked ? "服务重连或重启后会自动恢复监测" : "服务重连后保持停止，需要手动开启");
  }));
  $("battery-exempt").addEventListener("click", () => safely(() => AndroidStore.requestBatteryExemption()));
  $("app-settings").addEventListener("click", () => safely(() => AndroidStore.openAppSettings()));
  $("enable-monitor").addEventListener("click", () => safely(() => {
    const packages = Array.from(document.querySelectorAll('input[name="allowed"]:checked')).map(input => input.value);
    const result = JSON.parse(AndroidStore.setMonitoring(true, JSON.stringify(packages))); if (!result.ok) throw new Error(result.error); renderMonitor(); toast("监测已开启：仅处理已勾选应用");
  }));
  $("stop-monitor").addEventListener("click", () => safely(() => { const result = JSON.parse(AndroidStore.setMonitoring(false, "[]")); if (!result.ok) throw new Error(result.error); renderMonitor(); toast("监测已停止"); }));
  window.onLedgerChanged = () => { if (!$("modal").open) render(); };
  function offerClassification(txId) {
    const tx = state && state.transactions.find(t => t.id === txId);
    if (!tx) return;
    showForm("归类这笔消费",
      '<p class="subtle">' + esc(tx.merchant) + ' · ' + esc(money(tx.amountMinor, tx.currency)) + ' · ' + esc(time(tx.paidAt)) + '</p>' +
      '<label>消费类别<select name="category">' + options(C.CATEGORIES.map(v => ({ value: v, label: v })), tx.category) + '</select></label>' +
      '<label>归属<select name="trip">' + tripOptions(tx.tripId || "") + '</select></label>' +
      '<p class="subtle">选“日常消费（人工锁定）”表示不计入任何行程；也可以稍后在记录详情里修改。</p>',
      form => {
        commit(s => {
          C.editTransaction(s, tx.id, { category: form.get("category") });
          C.assign(s, tx.id, form.get("trip") || null);
          const current = s.transactions.find(x => x.id === tx.id);
          if (current && current.status !== "POSTED") C.editTransaction(s, tx.id, { confirm: true });
        }, "已归类并确认入账");
      }, "保存并确认");
  }
  window.offerClassification = offerClassification;
  $("mode-banner").textContent = R.native ? "Android 离线源码原型：账本加密存于本机；页面文字识别不等于截图 OCR。" : "电脑交互预览：仅本页内存，刷新即清空；不具备跨应用监测，请勿输入真实敏感账目。";
  $("load-demo").disabled = R.native;
  render();
})();
