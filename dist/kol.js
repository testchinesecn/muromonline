(() => {
  const TOKEN_KEY = "murom_kol_token_v1";
  const API_KEY = "murom_kol_api_override_v1";
  const fmt = new Intl.NumberFormat("vi-VN");
  const $ = (id) => document.getElementById(id);

  let token = localStorage.getItem(TOKEN_KEY) || "";
  let dashboard = null;
  let activeOrder = null;
  let pollHandle = null;
  let timerHandle = null;

  function apiBase() {
    const saved = (localStorage.getItem(API_KEY) || "").trim();
    const configured = (window.MUROM_KOL_CONFIG && window.MUROM_KOL_CONFIG.apiBaseUrl) || "";
    return (saved || configured || window.location.origin).replace(/\/+$/, "");
  }

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.hidden = true; }, 3200);
  }

  function formatVnd(n) { return fmt.format(Math.round(Number(n) || 0)) + "đ"; }
  function formatTime(iso) {
    if (!iso) return "—";
    try {
      return new Date(iso).toLocaleString("vi-VN", { hour12: false });
    } catch { return iso; }
  }

  async function api(path, options = {}) {
    const headers = Object.assign({ "Accept": "application/json" }, options.headers || {});
    if (options.body) headers["Content-Type"] = "application/json";
    if (token) headers["Authorization"] = "Bearer " + token;
    const res = await fetch(apiBase() + "/api/kol/v1" + path, {
      method: options.method || "GET",
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text }; }
    if (!res.ok) {
      if (res.status === 401 && path !== "/auth/login") {
        clearSession();
      }
      const err = new Error(data.message || ("Lỗi máy chủ (" + res.status + ")"));
      err.status = res.status;
      err.code = data.code;
      throw err;
    }
    return data;
  }

  function clearSession() {
    token = "";
    localStorage.removeItem(TOKEN_KEY);
    stopPolling();
    $("login-view").hidden = false;
    $("dashboard-view").hidden = true;
    $("header-actions").hidden = true;
  }

  function stopPolling() {
    if (pollHandle) { clearInterval(pollHandle); pollHandle = null; }
    if (timerHandle) { clearInterval(timerHandle); timerHandle = null; }
  }

  function parseAmountVnd(raw) {
    const digits = String(raw || "").replace(/\D+/g, "");
    if (!digits) return 0;
    const n = Number(digits);
    return Number.isSafeInteger(n) ? n : 0;
  }

  function formatAmountDigits(digits) {
    const clean = String(digits || "").replace(/^0+(?=\d)/, "");
    if (!clean) return "";
    return clean.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  }

  function updateCalculator() {
    const vnd = parseAmountVnd($("order-amount").value);
    const dpct = dashboard?.profile?.diamondPercent || 250;
    const cpct = Number(dashboard?.profile?.commissionPercent ?? 10);
    const diamonds = Math.floor(vnd * dpct / 100000);
    const comm = Math.floor(vnd * cpct / 100);
    $("calc-dpct").textContent = dpct + "%";
    $("calc-cpct").textContent = cpct + "%";
    $("calc-diamonds").textContent = fmt.format(diamonds) + " Kim Cương";
    $("calc-comm").textContent = "+" + formatVnd(comm);
  }

  function renderDashboard() {
    if (!dashboard) return;
    const p = dashboard.profile;
    const s = dashboard.summary;
    $("header-kol-badge").textContent = p.displayName + " (" + p.commissionPercent + "%)";
    $("kol-greeting").textContent = p.displayName + " (@" + p.username + ")";
    $("kol-policy-line").textContent =
      `Mốc ưu đãi khách nạp: ${p.diamondPercent}% Kim Cương (đơn từ ${formatVnd(dashboard.minOrderVnd)}) • Hoa hồng KOL: ${p.commissionPercent}% giá trị đơn.`;
    $("rate-tag").textContent = `${p.diamondPercent}% KC • Tối thiểu ${formatVnd(dashboard.minOrderVnd)}`;

    const sepayBadge = $("sepay-status-badge");
    if (dashboard.sePayReady) {
      sepayBadge.className = "sepay-badge";
      sepayBadge.textContent = `● SePay sẵn sàng (${dashboard.bank} • ${dashboard.receiveVa})`;
    } else {
      sepayBadge.className = "sepay-badge off";
      sepayBadge.textContent = "● Cổng SePay đang tạm đóng";
    }

    $("kpi-today-vnd").textContent = formatVnd(s.todayPaidVnd);
    $("kpi-today-sub").textContent = `${s.todayPaidCount} đơn • Hoa hồng ${formatVnd(s.todayCommissionVnd)}`;
    $("kpi-month-vnd").textContent = formatVnd(s.monthPaidVnd);
    $("kpi-month-sub").textContent = `${s.monthPaidCount} đơn • Hoa hồng ${formatVnd(s.monthCommissionVnd)}`;
    $("kpi-total-comm").textContent = formatVnd(s.totalCommissionVnd);
    $("kpi-total-sub").textContent = `Tổng doanh số ${formatVnd(s.totalPaidVnd)} (${s.totalPaidCount} đơn)`;
    $("kpi-avail-comm").textContent = formatVnd(s.availableCommissionVnd);
    $("kpi-paidout-sub").textContent = `Đã chi trả: ${formatVnd(s.totalPaidOutVnd)}`;

    const curAmount = parseAmountVnd($("order-amount").value);
    if (curAmount > 0) $("order-amount").value = formatAmountDigits(String(curAmount));
    updateCalculator();
    renderOrdersTable();
    renderPayoutsTable();
  }

  function statusBadgeHtml(status) {
    if (status === "PAID") return '<span class="status-pill status-paid">Đã thanh toán</span>';
    if (status === "PENDING") return '<span class="status-pill status-pending">Chờ thanh toán</span>';
    return '<span class="status-pill status-expired">Hết hạn</span>';
  }

  function renderOrdersTable() {
    const tbody = $("orders-tbody");
    const statusFilter = $("filter-status").value;
    const q = ($("filter-search").value || "").trim().toLowerCase();
    const list = (dashboard?.orders || []).filter((o) => {
      if (statusFilter !== "ALL" && o.status !== statusFilter) return false;
      if (q && !o.characterName.toLowerCase().includes(q) && !o.orderCode.toLowerCase().includes(q)) return false;
      return true;
    });

    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:26px;">Chưa có đơn nạp nào khớp bộ lọc.</td></tr>';
      return;
    }

    tbody.innerHTML = list.map((o) => `
      <tr>
        <td>${formatTime(o.paidAtUtc || o.createdAtUtc)}</td>
        <td class="mono">${o.orderCode}</td>
        <td><strong>${escapeHtml(o.characterName)}</strong></td>
        <td class="num">${formatVnd(o.amountVnd)}</td>
        <td class="num text-cyan">${fmt.format(o.diamonds)} KC</td>
        <td class="num text-gold">+${formatVnd(o.commissionVnd)}</td>
        <td>${statusBadgeHtml(o.status)}</td>
        <td>${o.status === "PENDING" ? `<button type="button" class="btn-mini" data-open-order="${o.orderCode}">Xem QR</button>` : ""}</td>
      </tr>
    `).join("");

    tbody.querySelectorAll("[data-open-order]").forEach((btn) => {
      btn.addEventListener("click", () => openExistingOrder(btn.dataset.openOrder));
    });
  }

  function renderPayoutsTable() {
    const tbody = $("payouts-tbody");
    const list = dashboard?.payouts || [];
    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="3" style="text-align:center;color:var(--muted);padding:26px;">Chưa có đợt quyết toán hoa hồng nào.</td></tr>';
      return;
    }
    tbody.innerHTML = list.map((p) => `
      <tr>
        <td>${formatTime(p.createdAtUtc)}</td>
        <td class="num text-gold"><strong>${formatVnd(p.amountVnd)}</strong></td>
        <td>${escapeHtml(p.note || "Đã chuyển khoản quyết toán hoa hồng")}</td>
      </tr>
    `).join("");
  }

  function escapeHtml(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function showActiveOrder(order) {
    activeOrder = order;
    $("qr-empty").hidden = true;
    $("qr-active").hidden = false;

    const pill = $("qr-status-pill");
    const overlay = $("qr-paid-overlay");
    if (order.status === "PAID") {
      pill.className = "status-pill status-paid";
      pill.textContent = "Đã thanh toán";
      overlay.hidden = false;
      $("qr-paid-detail").textContent = `Đã cộng ${fmt.format(order.diamonds)} KC cho ${order.characterName} (+${formatVnd(order.commissionVnd)} hoa hồng).`;
      stopPolling();
    } else if (order.status === "EXPIRED") {
      pill.className = "status-pill status-expired";
      pill.textContent = "Hết hạn";
      overlay.hidden = true;
      stopPolling();
    } else {
      pill.className = "status-pill status-pending";
      pill.textContent = "Chờ khách chuyển khoản";
      overlay.hidden = true;
    }

    const img = $("qr-image");
    if (order.qrPng) {
      img.src = "data:image/png;base64," + order.qrPng;
    } else if (order.qrUrl) {
      img.src = order.qrUrl;
    }

    $("qr-char").textContent = order.characterName;
    $("qr-diamonds").textContent = `${fmt.format(order.diamonds)} Kim Cương`;
    $("qr-comm").textContent = `+${formatVnd(order.commissionVnd)} (${order.commissionPercent}%)`;
    $("qr-bank").textContent = order.bank;
    $("qr-va").textContent = order.receiveVa;
    $("qr-holder-row").hidden = !order.accountHolder;
    $("qr-holder").textContent = order.accountHolder || "";
    $("qr-amount").textContent = formatVnd(order.amountVnd);
    $("qr-amount-raw").textContent = String(order.amountVnd);
    $("qr-code").textContent = order.orderCode;

    if (order.status === "PENDING") {
      startPolling(order);
    } else {
      $("qr-timer").textContent = order.status === "PAID" ? "Hoàn tất" : "00:00";
    }
  }

  function startPolling(order) {
    stopPolling();
    const expiresAtMs = new Date(order.expiresAtUtc).getTime();
    const tickClock = () => {
      const sec = Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000));
      const m = String(Math.floor(sec / 60)).padStart(2, "0");
      const s = String(sec % 60).padStart(2, "0");
      $("qr-timer").textContent = m + ":" + s;
      if (sec <= 0 && activeOrder && activeOrder.status === "PENDING") {
        checkActiveOrder();
      }
    };
    tickClock();
    timerHandle = setInterval(tickClock, 1000);
    pollHandle = setInterval(checkActiveOrder, 3000);
  }

  async function checkActiveOrder() {
    if (!activeOrder || !token) return;
    try {
      const updated = await api("/orders/" + encodeURIComponent(activeOrder.orderCode));
      if (updated.status !== activeOrder.status) {
        if (!updated.qrPng && activeOrder.qrPng) updated.qrPng = activeOrder.qrPng;
        if (!updated.qrUrl && activeOrder.qrUrl) updated.qrUrl = activeOrder.qrUrl;
        showActiveOrder(updated);
        if (updated.status === "PAID") {
          showToast(`Thanh toán thành công! Đã cộng ${fmt.format(updated.diamonds)} KC cho ${updated.characterName}`);
          await loadDashboard();
        }
      }
    } catch { /* ignore transient poll errors */ }
  }

  async function openExistingOrder(code) {
    try {
      const order = await api("/orders/" + encodeURIComponent(code) + "?qr=1");
      showActiveOrder(order);
      $("qr-panel").scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch (e) {
      showToast(e.message);
    }
  }

  async function loadDashboard() {
    const data = await api("/dashboard?limit=100");
    dashboard = data;
    $("login-view").hidden = true;
    $("dashboard-view").hidden = false;
    $("header-actions").hidden = false;
    renderDashboard();
  }

  // Event bindings
  document.addEventListener("DOMContentLoaded", () => {
    $("api-base-input").value = apiBase();

    $("login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = $("login-error");
      errEl.hidden = true;
      const customApi = ($("api-base-input").value || "").trim();
      if (customApi) localStorage.setItem(API_KEY, customApi);
      else localStorage.removeItem(API_KEY);

      const btn = $("btn-login");
      btn.disabled = true;
      try {
        const res = await api("/auth/login", {
          method: "POST",
          body: { username: $("login-username").value.trim(), password: $("login-password").value }
        });
        token = res.token;
        localStorage.setItem(TOKEN_KEY, token);
        $("login-password").value = "";
        await loadDashboard();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
      } finally {
        btn.disabled = false;
      }
    });

    $("btn-logout").addEventListener("click", async () => {
      try { await api("/auth/logout", { method: "POST" }); } catch {}
      clearSession();
    });

    $("btn-refresh").addEventListener("click", async () => {
      try { await loadDashboard(); showToast("Đã cập nhật doanh số mới nhất."); }
      catch (e) { showToast(e.message); }
    });

    $("btn-lookup").addEventListener("click", async () => {
      const name = $("order-char").value.trim();
      const box = $("char-preview");
      if (!name) { box.hidden = true; return; }
      box.hidden = false;
      box.className = "char-preview";
      box.textContent = "Đang kiểm tra nhân vật…";
      try {
        const c = await api("/characters/lookup?name=" + encodeURIComponent(name));
        $("order-char").value = c.name;
        box.className = "char-preview";
        box.textContent = `✓ Nhân vật hợp lệ: ${c.name} — Cấp ${c.level} (${c.className}, ID #${c.characterId})`;
      } catch (err) {
        box.className = "char-preview error";
        box.textContent = "✕ " + err.message;
      }
    });

    $("order-amount").addEventListener("input", () => {
      const input = $("order-amount");
      const raw = input.value;
      const caret = input.selectionStart ?? raw.length;
      const digitsBeforeCaret = raw.slice(0, caret).replace(/\D+/g, "").length;
      const digits = raw.replace(/\D+/g, "").slice(0, 9);
      const formatted = formatAmountDigits(digits);
      if (input.value !== formatted) {
        input.value = formatted;
        let seen = 0, nextPos = formatted.length;
        for (let i = 0; i < formatted.length; i++) {
          if (seen === digitsBeforeCaret) { nextPos = i; break; }
          if (/\d/.test(formatted[i])) seen++;
        }
        try { input.setSelectionRange(nextPos, nextPos); } catch {}
      }
      const v = String(parseAmountVnd(formatted));
      document.querySelectorAll("#quick-amounts button").forEach((b) => b.classList.toggle("active", b.dataset.vnd === v));
      updateCalculator();
    });

    document.querySelectorAll("#quick-amounts button").forEach((b) => {
      b.addEventListener("click", () => {
        $("order-amount").value = formatAmountDigits(b.dataset.vnd);
        document.querySelectorAll("#quick-amounts button").forEach((x) => x.classList.toggle("active", x === b));
        updateCalculator();
      });
    });

    $("create-order-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = $("order-error");
      errEl.hidden = true;
      const amountVnd = parseAmountVnd($("order-amount").value);
      const minVnd = dashboard?.minOrderVnd ?? 10000;
      const maxVnd = dashboard?.maxOrderVnd ?? 50000000;
      const stepVnd = dashboard?.stepVnd ?? 1000;
      if (amountVnd < minVnd || amountVnd > maxVnd || amountVnd % stepVnd !== 0) {
        errEl.textContent = `Số tiền nạp phải từ ${formatVnd(minVnd)} đến ${formatVnd(maxVnd)} và là bội số của ${formatVnd(stepVnd)}.`;
        errEl.hidden = false;
        return;
      }
      const btn = $("btn-create-order");
      btn.disabled = true;
      try {
        const order = await api("/orders", {
          method: "POST",
          body: {
            characterName: $("order-char").value.trim(),
            amountVnd
          }
        });
        showActiveOrder(order);
        showToast("Đã tạo mã QR thành công! Gửi cho khách hàng để thanh toán.");
        await loadDashboard();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
      } finally {
        btn.disabled = false;
      }
    });

    $("btn-check-order").addEventListener("click", async () => {
      await checkActiveOrder();
      showToast("Đã kiểm tra trạng thái thanh toán.");
    });

    $("btn-download-qr").addEventListener("click", () => {
      if (!activeOrder) return;
      const a = document.createElement("a");
      a.href = activeOrder.qrPng ? ("data:image/png;base64," + activeOrder.qrPng) : activeOrder.qrUrl;
      a.download = `QR_${activeOrder.characterName}_${activeOrder.amountVnd}.png`;
      a.target = "_blank";
      a.click();
    });

    document.querySelectorAll("[data-copy]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const text = $(btn.dataset.copy).textContent.trim();
        try { await navigator.clipboard.writeText(text); showToast("Đã sao chép: " + text); }
        catch { showToast("Nội dung: " + text); }
      });
    });

    document.querySelectorAll(".tab[data-htab]").forEach((t) => {
      t.addEventListener("click", () => {
        document.querySelectorAll(".tab[data-htab]").forEach((x) => x.classList.toggle("active", x === t));
        const isOrders = t.dataset.htab === "orders";
        $("tab-orders").hidden = !isOrders;
        $("order-filters").hidden = !isOrders;
        $("tab-payouts").hidden = isOrders;
      });
    });

    $("filter-status").addEventListener("change", renderOrdersTable);
    $("filter-search").addEventListener("input", renderOrdersTable);

    $("btn-open-pw").addEventListener("click", () => {
      $("pw-error").hidden = true;
      $("pw-ok").hidden = true;
      $("pw-old").value = "";
      $("pw-new").value = "";
      $("pw-modal").hidden = false;
    });
    $("btn-close-pw").addEventListener("click", () => { $("pw-modal").hidden = true; });
    $("pw-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      $("pw-error").hidden = true;
      $("pw-ok").hidden = true;
      try {
        const res = await api("/auth/change-password", {
          method: "POST",
          body: { oldPassword: $("pw-old").value, newPassword: $("pw-new").value }
        });
        $("pw-ok").textContent = res.message;
        $("pw-ok").hidden = false;
        setTimeout(() => { $("pw-modal").hidden = true; clearSession(); }, 1400);
      } catch (err) {
        $("pw-error").textContent = err.message;
        $("pw-error").hidden = false;
      }
    });

    if (token) {
      loadDashboard().catch(() => clearSession());
    }
  });
})();
