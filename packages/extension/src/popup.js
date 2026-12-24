const statusEl = document.getElementById("status");
const panicBtn = document.getElementById("panic");

function refresh() {
  chrome.runtime.sendMessage({ type: "STATUS" }, (res) => {
    const count = res?.attachedTabCount ?? 0;
    if (statusEl) {
      statusEl.textContent = `Attached debugger tabs: ${count}`;
    }
  });
}

panicBtn?.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "PANIC_STOP" }, () => {
    refresh();
  });
});

refresh();
