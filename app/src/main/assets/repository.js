(function (root) {
  "use strict";
  let memory = LedgerCore.emptyState();
  const native = typeof root.AndroidStore !== "undefined";
  function read() {
    if (!native) return LedgerCore.clone(memory);
    const response = JSON.parse(root.AndroidStore.load());
    if (!response.ok) throw new Error(response.error || "无法打开加密账本，未重置数据");
    return LedgerCore.validateState(response.state == null ? LedgerCore.emptyState() : response.state);
  }
  function update(operation) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const before = read(); const state = LedgerCore.clone(before); const result = operation(state);
      LedgerCore.validateState(state);
      if (!native) { state.revision++; memory = state; return result; }
      const response = JSON.parse(root.AndroidStore.save(JSON.stringify(state), before.revision));
      if (response.ok) return result;
      if (!response.conflict) throw new Error(response.error || "保存失败：本次改动未入账");
    }
    throw new Error("账本正在被另一操作更新，请重试；未覆盖其他记录");
  }
  function fingerprint(text) {
    if (native) return String(root.AndroidStore.fingerprint(text));
    return "preview:" + text;
  }
  root.LedgerRepository = { read, update, native, fingerprint };
})(window);
