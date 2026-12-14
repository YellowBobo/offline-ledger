(function () {
  "use strict";
  window.receiveScreenText = function (observation) {
    if (!AndroidStore.monitorEnabled()) return;
    try {
      const parsed = LedgerCore.parseReceipt(observation.text, observation.observedAt, observation.source);
      if (!parsed.ok) { if (!/账单列表页/.test(parsed.reason)) AndroidStore.processorStatus(parsed.reason, false); return; }
      const result = LedgerRepository.update(s => LedgerCore.ingest(s, parsed.receipt, LedgerRepository.fingerprint));
      const statuses = { ADDED: "新消费已在本机入账", REVIEW: "识别候选待复核", DUPLICATE: "同笔付款，已去重", CONFLICT: "付款金额冲突，请复核" };
      AndroidStore.processorStatus(statuses[result.kind] || "已处理", true);
      const tx = result.transaction;
      if (tx && (result.kind === "ADDED" || result.kind === "REVIEW") && (!tx.category || tx.category === "未分类")) {
        try { AndroidStore.offerClassification(tx.id); } catch (_) { }
      }
    } catch (_) { AndroidStore.processorStatus("处理或保存失败，可能漏记；请打开账本检查", false); }
  };
  // 悬浮按钮触发：一次性解析当前支付宝账单列表并批量入账（仅 Alipay，微信仍走详情页）
  window.receiveBillList = function (payload) {
    if (!AndroidStore.monitorEnabled()) return;
    try {
      const text = payload && payload.text ? payload.text : "";
      const source = (payload && payload.source) || "com.eg.android.AlipayGphone";
      const rows = LedgerCore.parseListRows(text, Date.now(), source);
      const usable = rows.filter(r => !r.dropped && !r.needsDetail).length;
      LedgerRepository.update(s => { LedgerCore.ingestListRows(s, rows, LedgerRepository.fingerprint); return usable; });
      AndroidStore.processorStatus("账单列表：解析 " + rows.length + " 行，可入账 " + usable + " 行" + (usable ? "，已导入" : ""), usable > 0);
    } catch (error) {
      AndroidStore.processorStatus("账单列表导入失败：" + (error && error.message ? error.message : "未知错误"), false);
    }
  };
  AndroidStore.workerReady();
})();
