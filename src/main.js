import { registerSW } from "virtual:pwa-register";
import logoUrl from "./assets/logo.png";
import { parsePriceFile } from "./catalog.js";
import {
  calculatePrice,
  calculateInvoiceTotals,
  escapeHtml,
  formatMoney,
  normalizeText,
  productMatches,
  whatsappNumber,
} from "./core.js";
import {
  createInitialUsers,
  db,
  ensureInitialUsers,
  getSetting,
  saveInvoice,
  saveProducts,
  saveSettings,
  updateInvoice,
  verifyUser,
} from "./db.js";
import "./style.css";

registerSW({ immediate: true });

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const state = {
  user: null,
  view: "sell",
  query: "",
  category: "الكل",
  cart: [],
  customerName: "",
  customerPhone: "",
  paymentMethod: "نقدًا",
  amountPaid: null,
  marginPercent: 0,
  depositPercent: 15,
  deliveryFee: 0,
  settings: { ownerWhatsapp: "", marginPercent: 10, depositPercent: 15 },
  installPrompt: null,
  toastTimer: null,
};

function hasFullAccess(user = state.user) {
  return user?.role === "owner" || user?.role === "manager";
}
function isRestrictedCashier(user = state.user) {
  return user?.role === "cashier" && (user.username === "cashier1" || user.username === "cashier2");
}
function canAccessView(view) {
  if (!hasFullAccess() && isRestrictedCashier()) return view === "sell" || view === "invoices";
  return true;
}
const sections = {
  sell: "البيع",
  invoices: "الفواتير",
  delivery: "التوصيل",
  inspection: "فحص قبل الشحن",
  cancellations: "قسم الإلغاء",
  settings: "الإعدادات",
};
const inspectionLabels = [
  ["screen", "الشاشة واللمس"],
  ["camera", "الكاميرات"],
  ["charging", "الشحن والسماعة"],
  ["network", "الشبكة والاتصال"],
  ["accessories", "الملحقات والمظهر"],
];

function showToast(message, kind = "success") {
  const toast = $("#toast");
  toast.textContent = message;
  toast.className = `toast show ${kind}`;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove("show"), 3400);
}

function setOnlineState() {
  const online = navigator.onLine;
  $("#connection-state").innerHTML = `<span class="status-dot ${online ? "" : "offline"}"></span><span>${online ? "متصل" : "أوفلاين"}</span>`;
}

function focusAuth() {
  $("#auth-screen").classList.remove("hidden");
  $("#app-shell").classList.add("hidden");
}

async function beginAuth() {
  await ensureInitialUsers([
    { username: "owner", displayName: "المالك", role: "owner", password: "01133832906" },
    { username: "owner-cashier", displayName: "كاشير المالك", role: "manager", password: "01133832906" },
    { username: "cashier1", displayName: "كاشير 1", role: "cashier", password: "111" },
    { username: "cashier2", displayName: "كاشير 2", role: "cashier", password: "222" },
  ]);
  $("#auth-subtitle").textContent = "سجّل الدخول للمتابعة";
  $("#setup-form").classList.add("hidden");
  $("#login-form").classList.remove("hidden");
}

async function loadBundledCatalog() {
  const revision = Number(await getSetting("bundledCatalogRevision", 0));
  if (revision >= 2) return;
  const response = await fetch(`${import.meta.env.BASE_URL}assets/catalog.csv`);
  if (!response.ok) throw new Error("تعذر تحميل قائمة الأسعار المرفقة.");
  const file = new File([await response.blob()], "Mobile-Prices-672-Egypt-2026-12-30.csv", { type: "text/csv" });
  const products = await parsePriceFile(file);
  await saveProducts(products);
  await saveSettings({ bundledCatalogRevision: 2 });
  showToast(`تم تحميل ${products.length} موديلًا من قائمة الأسعار.`);
}

async function openApp(user) {
  state.user = user;
  state.settings.ownerWhatsapp = await getSetting("ownerWhatsapp", "");
  state.settings.marginPercent = Number(await getSetting("marginPercent", 10));
  state.settings.depositPercent = Number(await getSetting("depositPercent", 15));
  state.marginPercent = state.settings.marginPercent;
  state.depositPercent = state.settings.depositPercent;
  state.deliveryFee = 0;
  state.amountPaid = null;
  $("#auth-screen").classList.add("hidden");
  $("#app-shell").classList.remove("hidden");
  $("#current-user").textContent = `${user.displayName} · ${user.username}`;
  $$(".owner-only").forEach((button) => {
    button.classList.toggle("hidden", !hasFullAccess(user));
  });
  $$(".privileged-only").forEach((button) => {
    button.classList.toggle("hidden", !hasFullAccess(user));
  });
  state.view = "sell";
  renderNavigation();
  try {
    await loadBundledCatalog();
  } catch (error) {
    showToast(error.message || "تعذر تحميل قائمة الأسعار.", "error");
  }
  await renderView();
}

function renderNavigation() {
  $$(".nav-item").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === state.view);
  });
}

async function renderView() {
  if (!canAccessView(state.view)) {
    state.view = "sell";
  }
  const content = $("#main-content");
  if (state.view === "sell") return renderSale(content);
  if (state.view === "invoices") return renderInvoices(content);
  if (state.view === "products") return renderProducts(content);
  if (state.view === "customers") return renderCustomers(content);
  if (state.view === "expenses") return renderExpenses(content);
  if (state.view === "reports") return renderReports(content);
  if (state.view === "delivery") return renderDelivery(content);
  if (state.view === "inspection") return renderInspection(content);
  if (state.view === "cancellations") return renderCancellations(content);
  if (state.view === "settings") return renderSettings(content);
}

function getBrandCategories(products) {
  const categories = new Set(products.map((product) => product.category || "أخرى"));
  return ["الكل", ...[...categories].sort((a, b) => a.localeCompare(b, "ar"))];
}

function renderProductGrid(products) {
  const visible = products
    .filter((product) => state.category === "الكل" || product.category === state.category)
    .filter((product) => productMatches(product, state.query))
    .slice(0, 72);
  if (!visible.length) {
    return `<div class="empty-state"><span class="empty-icon">⌕</span><strong>لا توجد موديلات مطابقة</strong><p>جرّب اسمًا أو رقمًا آخر.</p></div>`;
  }
  return `<div class="product-grid">${visible.map((product) => `
    <button class="product-card" data-add-product="${escapeHtml(product.id)}">
      <span class="product-photo">${product.image
        ? `<img src="${escapeHtml(product.image)}" alt="${escapeHtml(product.name)}" loading="lazy">`
        : `<span aria-hidden="true">▯</span>`}</span>
      <span class="product-category">${escapeHtml(product.category || "موبايلات")}</span>
      <strong>${escapeHtml(product.name)}</strong>
      <span class="product-price">${formatMoney(calculatePrice(product.price, state.marginPercent, state.depositPercent).price)}</span>
      <span class="add-indicator">＋ أضف للسلة</span>
    </button>`).join("")}</div>${visible.length === 72 ? `<p class="results-note">أول 72 نتيجة — اكتب مزيدًا من اسم الموديل لتضييق البحث.</p>` : ""}`;
}

async function renderSale(content) {
  const products = await db.products.orderBy("name").toArray();
  const categories = getBrandCategories(products);
  const canEditSaleTerms = hasFullAccess();
  const categoryBar = categories.map((category) => `
    <button class="category-chip ${state.category === category ? "selected" : ""}" data-category="${escapeHtml(category)}">${escapeHtml(category)}</button>
  `).join("");
  const totals = getCartTotals();
  content.innerHTML = `
    <section class="page-heading">
      <div><p class="eyebrow">نقطة البيع</p><h1>بيع جديد</h1><p class="muted">ابحث عن الموديل وأضفه للسلة، ثم أكمل بيانات العميل.</p></div>
      <div class="date-chip">${new Intl.DateTimeFormat("ar-EG", { dateStyle: "full" }).format(new Date())}</div>
    </section>
    <div class="sales-layout">
      <section class="catalog-panel panel">
        <div class="panel-title"><div><h2>اختار الموبايل</h2><p class="muted">${products.length} موديل في الكتالوج</p></div><span class="gold-mark">${products.length}</span></div>
        <label class="search-box"><span>⌕</span><input id="product-search" type="search" placeholder="ابحث بالعربي أو الإنجليزي أو السعة..." value="${escapeHtml(state.query)}" autocomplete="off"><kbd>بحث سريع</kbd></label>
        <div class="category-row">${categoryBar}</div>
        <div id="product-results">${renderProductGrid(products)}</div>
      </section>
      <section class="cart-panel panel">
        <div class="panel-title"><div><h2>سلة البيع</h2><p class="muted">الكاشير: ${escapeHtml(state.user.displayName)}</p></div><span class="cart-count">${state.cart.length} جهاز</span></div>
        <div class="customer-fields">
          <label>اسم الزبون<input id="customer-name" placeholder="اسم العميل" autocomplete="name" value="${escapeHtml(state.customerName)}"></label>
          <label>رقم واتساب<input id="customer-phone" inputmode="tel" placeholder="01xxxxxxxxx" autocomplete="tel" value="${escapeHtml(state.customerPhone)}"></label>
        </div>
        <div class="cart-items" id="cart-items">${renderCartItems()}</div>
        ${hasFullAccess() ? `<div class="order-options">
          <label>هامش الربح %<input id="sale-margin" type="number" min="0" max="200" step="0.5" value="${state.marginPercent}" ${canEditSaleTerms ? "" : "disabled"}></label>
          <label>العربون %<input id="sale-deposit" type="number" min="0" max="100" step="1" value="${state.depositPercent}" ${canEditSaleTerms ? "" : "disabled"}></label>
          <label>مصاريف التوصيل<input id="delivery-fee" type="number" min="0" step="1" value="${state.deliveryFee}" ${canEditSaleTerms ? "" : "disabled"}></label>
        </div>` : ""}
        <label class="payment-label">طريقة الدفع
          <select id="payment-method"><option ${state.paymentMethod === "نقدًا" ? "selected" : ""}>نقدًا</option><option ${state.paymentMethod === "اتصالات كاش" ? "selected" : ""}>اتصالات كاش</option></select>
        </label>
        <label class="payment-label">المبلغ المدفوع فعليًا
          <input id="amount-paid" type="number" min="0" max="${totals.total}" step="1" value="${totals.amountPaid}">
        </label>
        <div class="total-card">
          <div><span>الإجمالي</span><strong>${formatMoney(totals.total)}</strong></div>
          ${totals.deliveryFee ? `<div><span>مصاريف التوصيل</span><b>${formatMoney(totals.deliveryFee)}</b></div>` : ""}
          <div><span>العربون</span><b>${formatMoney(totals.deposit)}</b></div>
          <div><span>المدفوع الآن</span><b>${formatMoney(totals.amountPaid)} · ${escapeHtml(state.paymentMethod)}</b></div>
          <div><span>الباقي</span><b>${formatMoney(totals.remaining)}</b></div>
        </div>
        <button id="complete-sale" class="button primary full" ${state.cart.length ? "" : "disabled"}>تأكيد البيع وإنشاء الفاتورة <span>←</span></button>
        <p class="secure-note">سيتم حفظ الفاتورة محليًا على هذا الجهاز.</p>
      </section>
    </div>`;

  $("#product-search").addEventListener("input", async (event) => {
    state.query = event.target.value;
    const result = $("#product-results");
    const current = await db.products.orderBy("name").toArray();
    result.innerHTML = renderProductGrid(current);
  });
  $("#product-results").addEventListener("click", (event) => {
    const button = event.target.closest("[data-add-product]");
    if (button) addToCart(button.dataset.addProduct);
  });
  $$(".category-chip", content).forEach((button) => button.addEventListener("click", () => {
    state.category = button.dataset.category;
    renderSale(content);
  }));
  $("#cart-items").addEventListener("input", updateCartField);
  $("#cart-items").addEventListener("change", updateCartField);
  $("#customer-name").addEventListener("input", (event) => {
    state.customerName = event.target.value;
  });
  $("#customer-phone").addEventListener("input", (event) => {
    state.customerPhone = event.target.value;
  });
  $("#payment-method").addEventListener("change", (event) => {
    state.paymentMethod = event.target.value;
    renderSale(content);
  });
  $("#sale-margin").addEventListener("change", updateSaleRates);
  $("#sale-deposit").addEventListener("change", updateSaleRates);
  $("#delivery-fee").addEventListener("change", updateDeliveryFee);
  $("#amount-paid").addEventListener("change", updateAmountPaid);
  $("#complete-sale").addEventListener("click", completeSale);
  $("#cart-items").addEventListener("click", removeCartItem);
}

function renderCartItems() {
  if (!state.cart.length) {
    return `<div class="empty-cart"><span class="empty-icon">▱</span><strong>السلة فارغة</strong><p>اضغط على موديل لإضافته.</p></div>`;
  }
  return state.cart.map((item) => {
    const price = calculatePrice(item.basePrice, state.marginPercent, state.depositPercent);
    const isIphone = normalizeText(item.name).includes("iphone");
    return `<article class="cart-item" data-cart-id="${escapeHtml(item.cartId)}">
      <div class="cart-item-head">
        <div><strong>${escapeHtml(item.name)}</strong><small>${formatMoney(price.price)} · عربون ${formatMoney(price.deposit)}</small></div>
        <button class="remove-item" data-remove-item="${escapeHtml(item.cartId)}" aria-label="حذف المنتج">×</button>
      </div>
      <label class="compact-field">IMEI<input data-cart-field="imei" value="${escapeHtml(item.imei)}" inputmode="numeric" placeholder="رقم الجهاز"></label>
      ${isIphone ? `<div class="iphone-fields">
        <label class="compact-field">صحة البطارية %<input data-cart-field="battery" type="number" min="0" max="100" value="${escapeHtml(item.battery)}" placeholder="مثال: 100"></label>
        <label class="compact-field">حالة الضريبة<select data-cart-field="taxStatus">
          <option value="مدفوعة" ${item.taxStatus === "مدفوعة" ? "selected" : ""}>مدفوعة</option>
          <option value="معفي" ${item.taxStatus === "معفي" ? "selected" : ""}>معفي</option>
          <option value="عليه ضريبة" ${item.taxStatus === "عليه ضريبة" ? "selected" : ""}>عليه ضريبة</option>
        </select></label>
      </div>` : ""}
    </article>`;
  }).join("");
}

function getCartTotals() {
  const lines = state.cart.map((item) => calculatePrice(item.basePrice, state.marginPercent, state.depositPercent));
  const subtotal = lines.reduce((sum, line) => sum + line.price, 0);
  const deposit = lines.reduce((sum, line) => sum + line.deposit, 0);
  return calculateInvoiceTotals(subtotal, deposit, state.deliveryFee, state.amountPaid ?? deposit);
}

async function addToCart(productId) {
  const product = await db.products.get(productId);
  if (!product) return showToast("الموديل غير موجود في قائمة الأسعار.", "error");
  state.amountPaid = null;
  state.cart.push({
    cartId: crypto.randomUUID(),
    productId: product.id,
    name: product.name,
    basePrice: Number(product.price),
    imei: "",
    battery: "",
    taxStatus: "مدفوعة",
  });
  await renderSale($("#main-content"));
}

function updateCartField(event) {
  const field = event.target.dataset.cartField;
  if (!field) return;
  const item = state.cart.find((cartItem) => cartItem.cartId === event.target.closest("[data-cart-id]")?.dataset.cartId);
  if (!item) return;
  item[field] = event.target.value;
}

async function updateSaleRates() {
  const margin = Number($("#sale-margin").value);
  const deposit = Number($("#sale-deposit").value);
  if (!Number.isFinite(margin) || margin < 0 || margin > 200 || !Number.isFinite(deposit) || deposit < 0 || deposit > 100) {
    showToast("الهامش من 0 إلى 200% والعربون من 0 إلى 100%.", "error");
    return;
  }
  state.marginPercent = margin;
  state.depositPercent = deposit;
  state.amountPaid = null;
  await renderSale($("#main-content"));
}

async function updateDeliveryFee() {
  const fee = Number($("#delivery-fee").value);
  if (!Number.isFinite(fee) || fee < 0) {
    showToast("مصاريف التوصيل يجب أن تكون صفرًا أو مبلغًا موجبًا.", "error");
    return;
  }
  state.deliveryFee = Math.round(fee);
  state.amountPaid = null;
  await renderSale($("#main-content"));
}

async function updateAmountPaid() {
  const amountPaid = Number($("#amount-paid").value);
  const totals = getCartTotals();
  if (!Number.isFinite(amountPaid) || amountPaid < 0 || amountPaid > totals.total) {
    showToast("المبلغ المدفوع يجب أن يكون بين صفر وإجمالي الفاتورة.", "error");
    $("#amount-paid").value = totals.amountPaid;
    return;
  }
  state.amountPaid = Math.round(amountPaid);
  await renderSale($("#main-content"));
}

async function completeSale() {
  if (!state.cart.length) return showToast("أضف جهازًا واحدًا على الأقل.", "error");
  const customerName = $("#customer-name").value.trim();
  const customerPhone = $("#customer-phone").value.trim();
  if (!customerName || whatsappNumber(customerPhone).length < 8) {
    showToast("اكتب اسم العميل ورقم واتساب صحيحًا.", "error");
    return;
  }
  const items = state.cart.map((item) => {
    const calculated = calculatePrice(item.basePrice, state.marginPercent, state.depositPercent);
    return {
      ...item,
      ...calculated,
      inspection: Object.fromEntries(inspectionLabels.map(([key]) => [key, false])),
    };
  });
  const totals = getCartTotals();
  const invoice = {
    invoiceNumber: `AS-${Date.now().toString().slice(-10)}`,
    createdAt: new Date().toISOString(),
    customerName,
    customerPhone,
    cashier: state.user.username,
    cashierName: state.user.displayName,
    paymentMethod: state.paymentMethod,
    marginPercent: state.marginPercent,
    depositPercent: state.depositPercent,
    deliveryFee: totals.deliveryFee,
    amountPaid: totals.amountPaid,
    cashPaid: state.paymentMethod === "نقدًا" ? totals.amountPaid : 0,
    etisalatCashPaid: state.paymentMethod === "اتصالات كاش" ? totals.amountPaid : 0,
    total: totals.total,
    deposit: totals.deposit,
    remaining: totals.remaining,
    status: "جاري التجهيز",
    items,
    cancellationReason: "",
  };
  try {
    invoice.id = await saveInvoice(invoice);
  } catch (error) {
    return showToast(`تعذر حفظ الفاتورة: ${error.message}`, "error");
  }
  state.cart = [];
  state.customerName = "";
  state.customerPhone = "";
  state.paymentMethod = "نقدًا";
  state.amountPaid = null;
  state.marginPercent = state.settings.marginPercent;
  state.depositPercent = state.settings.depositPercent;
  state.deliveryFee = 0;
  await renderSale($("#main-content"));
  showInvoice(invoice);
  showToast("تم حفظ البيع والفاتورة على الجهاز.");
}

function removeCartItem(event) {
  const id = event.target.closest("[data-remove-item]")?.dataset.removeItem;
  if (!id) return;
  state.cart = state.cart.filter((item) => item.cartId !== id);
  state.amountPaid = null;
  renderSale($("#main-content"));
}

async function getVisibleInvoices() {
  const invoices = await db.invoices.orderBy("createdAt").reverse().toArray();
  return hasFullAccess()
    ? invoices
    : invoices.filter((invoice) => invoice.cashier === state.user.username);
}

function invoiceSearchMatch(invoice, query) {
  const value = normalizeText(query);
  if (!value) return true;
  return [
    invoice.invoiceNumber,
    invoice.customerName,
    invoice.customerPhone,
    ...invoice.items.map((item) => item.imei),
  ].some((field) => normalizeText(field).includes(value));
}

async function renderInvoices(content) {
  const invoices = await getVisibleInvoices();
  content.innerHTML = `<section class="page-heading"><div><p class="eyebrow">سجل المبيعات</p><h1>الفواتير</h1><p class="muted">ابحث برقم الفاتورة أو رقم العميل أو IMEI.</p></div><span class="count-chip">${invoices.length} فاتورة</span></section>
    <section class="panel list-panel">
      <label class="search-box"><span>⌕</span><input id="invoice-search" type="search" placeholder="رقم الفاتورة، واتساب، IMEI..." autocomplete="off"></label>
      <div id="invoice-list">${invoiceRows(invoices)}</div>
    </section>`;
  $("#invoice-search").addEventListener("input", (event) => {
    const filtered = invoices.filter((invoice) => invoiceSearchMatch(invoice, event.target.value));
    $("#invoice-list").innerHTML = invoiceRows(filtered);
    bindInvoiceButtons($("#invoice-list"));
  });
  bindInvoiceButtons(content);
}

async function renderProducts(content) {
  if (!hasFullAccess()) return showRestricted(content);
  const products = await db.products.orderBy("name").toArray();
  content.innerHTML = `<section class="page-heading"><div><p class="eyebrow">الكتالوج والمخزن</p><h1>المنتجات والمخزن</h1><p class="muted">${products.length} موديل مسجل · المخزون غير محدود ولا يُخصم عند البيع.</p></div><span class="count-chip">${products.length} موديل</span></section>
    <section class="panel list-panel">
      <label class="search-box"><span>⌕</span><input id="products-search" type="search" placeholder="ابحث باسم الموديل أو الفئة..."></label>
      <div id="products-list">${productRows(products)}</div>
    </section>`;
  $("#products-search").addEventListener("input", (event) => {
    const query = normalizeText(event.target.value);
    const filtered = products.filter((product) => normalizeText(`${product.name} ${product.category}`).includes(query));
    $("#products-list").innerHTML = productRows(filtered);
  });
}

function productRows(products) {
  if (!products.length) return `<div class="empty-state"><strong>لا توجد منتجات مطابقة</strong></div>`;
  return `<div class="table-wrap"><table><thead><tr><th>الموديل</th><th>الفئة</th><th>السعر الأساسي</th><th>المخزون</th></tr></thead><tbody>
    ${products.slice(0, 500).map((product) => `<tr><td><strong>${escapeHtml(product.name)}</strong></td><td>${escapeHtml(product.category || "أخرى")}</td><td>${formatMoney(product.price)}</td><td>غير محدود</td></tr>`).join("")}</tbody></table></div>`;
}

async function renderCustomers(content) {
  if (!hasFullAccess()) return showRestricted(content);
  const invoices = await db.invoices.orderBy("createdAt").reverse().toArray();
  const customers = new Map();
  invoices.forEach((invoice) => {
    const key = `${invoice.customerPhone}|${invoice.customerName}`;
    if (!customers.has(key)) customers.set(key, { name: invoice.customerName, phone: invoice.customerPhone, count: 0, total: 0, last: invoice.createdAt });
    const customer = customers.get(key);
    customer.count += 1;
    customer.total += Number(invoice.total) || 0;
  });
  const rows = [...customers.values()];
  content.innerHTML = `<section class="page-heading"><div><p class="eyebrow">قاعدة العملاء</p><h1>العملاء</h1><p class="muted">${rows.length} عميل مسجل من الفواتير.</p></div><span class="count-chip">${rows.length} عميل</span></section>
    <section class="panel list-panel">${rows.length ? `<div class="table-wrap"><table><thead><tr><th>العميل</th><th>رقم واتساب</th><th>عدد الفواتير</th><th>إجمالي المشتريات</th><th>آخر طلب</th></tr></thead><tbody>
      ${rows.map((customer) => `<tr><td><strong>${escapeHtml(customer.name)}</strong></td><td>${escapeHtml(customer.phone)}</td><td>${customer.count}</td><td>${formatMoney(customer.total)}</td><td>${formatDate(customer.last)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty-state"><strong>لا يوجد عملاء بعد</strong></div>`}</section>`;
}

async function renderExpenses(content) {
  if (!hasFullAccess()) return showRestricted(content);
  content.innerHTML = `<section class="page-heading"><div><p class="eyebrow">إدارة المصروفات</p><h1>المصاريف</h1><p class="muted">سجل المصاريف التشغيلية للفرع.</p></div></section>
    <section class="panel empty-state" style="min-height:260px"><span class="empty-icon">◫</span><strong>قسم المصاريف جاهز للتفعيل</strong><p>لا توجد مصاريف مسجلة في النسخة الحالية.</p></section>`;
}

async function renderReports(content) {
  if (!hasFullAccess()) return showRestricted(content);
  const invoices = await db.invoices.orderBy("createdAt").reverse().toArray();
  const active = invoices.filter((invoice) => invoice.status !== "ملغي");
  const sales = active.reduce((sum, invoice) => sum + Number(invoice.total || 0), 0);
  const cashPaid = active.reduce((sum, invoice) => sum + Number(invoice.amountPaid || 0), 0);
  const profit = active.reduce((sum, invoice) => sum + Number(invoice.items?.reduce((itemSum, item) => itemSum + Number(item.margin || 0), 0) || 0), 0);
  content.innerHTML = `<section class="page-heading"><div><p class="eyebrow">تحليل المبيعات</p><h1>التقارير</h1><p class="muted">ملخص الفواتير والنقد والأرباح المسجلة.</p></div></section>
    <div class="reports-grid">
      <section class="panel report-card"><span>إجمالي المبيعات</span><strong>${formatMoney(sales)}</strong></section>
      <section class="panel report-card"><span>المبلغ المحصل</span><strong>${formatMoney(cashPaid)}</strong></section>
      <section class="panel report-card"><span>الربح الإجمالي</span><strong>${formatMoney(profit)}</strong></section>
      <section class="panel report-card"><span>الفواتير النشطة</span><strong>${active.length}</strong></section>
    </div>`;
}

function showRestricted(content) {
  content.innerHTML = `<section class="panel empty-state" style="min-height:360px"><span class="empty-icon">⛔</span><strong>هذه الصلاحية غير متاحة لحسابك</strong><p>صلاحية الكاشير 1 والكاشير 2 محددة للبيع وطباعة فاتوراتهم فقط.</p></section>`;
}

function invoiceRows(invoices) {
  if (!invoices.length) return `<div class="empty-state"><span class="empty-icon">▤</span><strong>لا توجد فواتير بعد</strong></div>`;
  return `<div class="table-wrap"><table><thead><tr><th>رقم الفاتورة</th><th>العميل</th><th>التاريخ</th><th>الحالة</th><th>الإجمالي</th><th></th></tr></thead><tbody>
    ${invoices.map((invoice) => `<tr>
      <td><strong>${escapeHtml(invoice.invoiceNumber)}</strong></td>
      <td>${escapeHtml(invoice.customerName)}<small>${escapeHtml(invoice.customerPhone)}</small></td>
      <td>${formatDate(invoice.createdAt)}</td>
      <td><span class="status-badge ${statusClass(invoice.status)}">${escapeHtml(invoice.status)}</span></td>
      <td>${formatMoney(invoice.total)}</td>
      <td><button class="button tiny" data-open-invoice="${invoice.id}">التفاصيل</button></td>
    </tr>`).join("")}</tbody></table></div>`;
}

function bindInvoiceButtons(root) {
  $$("[data-open-invoice]", root).forEach((button) => button.addEventListener("click", async () => {
    const invoice = await db.invoices.get(Number(button.dataset.openInvoice));
    if (invoice) showInvoice(invoice);
  }));
}

async function renderDelivery(content) {
  const invoices = (await getVisibleInvoices()).filter((invoice) => invoice.status !== "ملغي");
  content.innerHTML = `<section class="page-heading"><div><p class="eyebrow">متابعة الطلبات</p><h1>التوصيل</h1><p class="muted">حدّث حالة الطلبات من التجهيز حتى التسليم.</p></div></section>
    <section class="panel list-panel">${invoices.length ? `<div class="table-wrap"><table><thead><tr><th>الفاتورة</th><th>العميل</th><th>الموديل</th><th>الحالة</th><th>آخر تحديث</th></tr></thead><tbody>
    ${invoices.map((invoice) => `<tr><td>${escapeHtml(invoice.invoiceNumber)}</td><td>${escapeHtml(invoice.customerName)}<small>${escapeHtml(invoice.customerPhone)}</small></td><td>${escapeHtml(invoice.items.map((item) => item.name).join("، "))}</td><td><select class="status-select" data-delivery-id="${invoice.id}">${["جاري التجهيز", "اتشحن", "اتسلم"].map((status) => `<option ${status === invoice.status ? "selected" : ""}>${status}</option>`).join("")}</select></td><td>${formatDate(invoice.createdAt)}</td></tr>`).join("")}
    </tbody></table></div>` : `<div class="empty-state"><strong>لا توجد طلبات للتوصيل</strong></div>`}</section>`;
  $$("[data-delivery-id]", content).forEach((select) => select.addEventListener("change", async () => {
    await updateInvoice(Number(select.dataset.deliveryId), { status: select.value, updatedAt: new Date().toISOString() });
    showToast("تم تحديث حالة التوصيل.");
  }));
}

async function renderInspection(content) {
  const invoices = (await getVisibleInvoices()).filter((invoice) => invoice.status !== "ملغي");
  content.innerHTML = `<section class="page-heading"><div><p class="eyebrow">ضمان جودة الطلب</p><h1>فحص قبل الشحن</h1><p class="muted">أكمل قائمة الفحص لكل جهاز قبل تسليمه لشركة الشحن.</p></div></section>
    <div class="inspection-list">${invoices.map((invoice) => `<section class="panel inspection-card">
      <div class="inspection-header"><div><span class="eyebrow">${escapeHtml(invoice.invoiceNumber)}</span><h2>${escapeHtml(invoice.customerName)}</h2><p>${escapeHtml(invoice.customerPhone)}</p></div><span class="status-badge ${statusClass(invoice.status)}">${escapeHtml(invoice.status)}</span></div>
      ${invoice.items.map((item, itemIndex) => `<div class="device-check"><strong>${escapeHtml(item.name)}</strong><small>IMEI: ${escapeHtml(item.imei || "غير مسجل")}</small><div class="checklist">
      ${inspectionLabels.map(([key, label]) => `<label class="check-row"><input type="checkbox" data-check-invoice="${invoice.id}" data-check-item="${itemIndex}" data-check-key="${key}" ${item.inspection?.[key] ? "checked" : ""}><span>${label}</span></label>`).join("")}
      </div></div>`).join("")}
    </section>`).join("") || `<div class="panel empty-state"><strong>لا توجد طلبات للفحص</strong></div>`}</div>`;
  $$("[data-check-invoice]", content).forEach((checkbox) => checkbox.addEventListener("change", async () => {
    const invoice = await db.invoices.get(Number(checkbox.dataset.checkInvoice));
    const item = invoice?.items[Number(checkbox.dataset.checkItem)];
    if (!item) return;
    item.inspection ??= {};
    item.inspection[checkbox.dataset.checkKey] = checkbox.checked;
    await updateInvoice(invoice.id, { items: invoice.items, updatedAt: new Date().toISOString() });
    showToast("تم حفظ نتيجة الفحص.");
  }));
}

async function renderCancellations(content) {
  const invoices = (await getVisibleInvoices()).filter((invoice) => invoice.status === "ملغي");
  content.innerHTML = `<section class="page-heading"><div><p class="eyebrow">إدارة الطلبات الملغاة</p><h1>قسم الإلغاء</h1><p class="muted">سبب الإلغاء محفوظ مع الفاتورة للمراجعة.</p></div></section>
    <section class="panel list-panel">${invoices.length ? `<div class="table-wrap"><table><thead><tr><th>الفاتورة</th><th>العميل</th><th>الموديلات</th><th>سبب الإلغاء</th><th>التاريخ</th></tr></thead><tbody>
    ${invoices.map((invoice) => `<tr><td>${escapeHtml(invoice.invoiceNumber)}</td><td>${escapeHtml(invoice.customerName)}<small>${escapeHtml(invoice.customerPhone)}</small></td><td>${escapeHtml(invoice.items.map((item) => item.name).join("، "))}</td><td>${escapeHtml(invoice.cancellationReason)}</td><td>${formatDate(invoice.createdAt)}</td></tr>`).join("")}
    </tbody></table></div>` : `<div class="empty-state"><strong>لا توجد طلبات ملغاة</strong></div>`}</section>`;
}

async function renderSettings(content) {
  const values = await Promise.all([
    getSetting("ownerWhatsapp", ""),
    getSetting("marginPercent", 10),
    getSetting("depositPercent", 15),
  ]);
  content.innerHTML = `<section class="page-heading"><div><p class="eyebrow">إدارة البرنامج</p><h1>الإعدادات</h1><p class="muted">تُحفظ هذه الإعدادات على هذا الجهاز وتُستخدم كقيم افتراضية للبيع.</p></div></section>
    <div class="settings-grid">
      <form id="settings-form" class="panel settings-card">
        <div class="panel-title"><div><h2>بيانات المتجر</h2><p class="muted">تظهر في الفواتير ورسائل واتساب.</p></div><span class="settings-icon">⚙</span></div>
        <label>رقم واتساب المالك<input id="owner-whatsapp" inputmode="tel" value="${escapeHtml(values[0])}" placeholder="مثال: 010xxxxxxxx"></label>
        <label>هامش الربح الافتراضي %<input id="default-margin" type="number" min="0" max="200" step="0.5" value="${escapeHtml(values[1])}"></label>
        <label>نسبة العربون الافتراضية %<input id="default-deposit" type="number" min="0" max="100" step="1" value="${escapeHtml(values[2])}"></label>
        <button class="button primary" type="submit">حفظ الإعدادات</button>
      </form>
      <section class="panel settings-card">
        <div class="panel-title"><div><h2>تحديث قائمة الأسعار</h2><p class="muted">ارفع CSV بنفس أعمدة id,name,price. يدعم أيضًا XLSX وPDF.</p></div><span class="settings-icon">↥</span></div>
        <div class="import-drop">
          <div class="import-file-icon">CSV</div>
          <strong>استيراد قائمة أسعار جديدة</strong>
          <p>تُحدّث الموديلات المتطابقة وتُضاف الجديدة، دون حذف موديلات من القائمة الحالية.</p>
          <label class="button secondary file-button">اختيار ملف الأسعار
            <input id="price-file" type="file" accept=".csv,.xlsx,.xlsm,.pdf">
          </label>
        </div>
        <p id="catalog-count" class="catalog-count"></p>
      </section>
      <section class="panel settings-card">
        <div class="panel-title"><div><h2>صور الموديلات</h2><p class="muted">اختر الموديل وارفع صورته؛ تُحفظ على هذا الجهاز أوفلاين.</p></div><span class="settings-icon">▧</span></div>
        <label>البحث عن موديل
          <input id="product-image-search" type="search" placeholder="اسم الموديل أو رقم السعة">
        </label>
        <label>الموديل
          <select id="product-image-select"></select>
        </label>
        <div class="product-image-manager">
          <div id="product-image-preview" class="product-image-preview"><span>لا توجد صورة</span></div>
          <label class="button secondary file-button">اختيار صورة
            <input id="product-image-file" type="file" accept="image/png,image/jpeg,image/webp">
          </label>
          <button id="remove-product-image" class="button danger-outline" type="button">حذف الصورة</button>
        </div>
      </section>
      <section class="panel settings-card">
        <div class="panel-title"><div><h2>خصوصية وحفظ البيانات</h2><p class="muted">المبيعات وبيانات العملاء لا تُرسل إلى خادم.</p></div><span class="settings-icon">◈</span></div>
        <ul class="privacy-list"><li>الفواتير والأسعار والحسابات محفوظة في قاعدة بيانات المتصفح على هذا الجهاز.</li><li>يمكن تشغيل البرنامج دون إنترنت بعد فتحه مرة واحدة.</li><li>إرسال واتساب يحتاج اتصالًا بالإنترنت.</li></ul>
      </section>
    </div>`;

  $("#settings-form").addEventListener("submit", saveSettingsForm);
  $("#price-file").addEventListener("change", importCatalog);
  $("#catalog-count").textContent = `عدد الموديلات المسجلة: ${await db.products.count()}`;
  await setupProductImages();
}

async function saveSettingsForm(event) {
  event.preventDefault();
  const ownerWhatsapp = $("#owner-whatsapp").value.trim();
  const marginPercent = Number($("#default-margin").value);
  const depositPercent = Number($("#default-deposit").value);
  if (!Number.isFinite(marginPercent) || marginPercent < 0 || marginPercent > 200
      || !Number.isFinite(depositPercent) || depositPercent < 0 || depositPercent > 100) {
    showToast("تحقق من الهامش (0–200%) والعربون (0–100%).", "error");
    return;
  }
  await saveSettings({ ownerWhatsapp, marginPercent, depositPercent });
  state.settings = { ownerWhatsapp, marginPercent, depositPercent };
  state.marginPercent = marginPercent;
  state.depositPercent = depositPercent;
  showToast("تم حفظ الإعدادات.");
}

async function importCatalog(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const products = await parsePriceFile(file);
    const count = await saveProducts(products);
    $("#catalog-count").textContent = `تم تحديث ${count} موديلًا. إجمالي القائمة الآن: ${await db.products.count()}.`;
    showToast(`تم استيراد أو تحديث ${count} موديلًا.`);
  } catch (error) {
    showToast(error.message || "تعذر استيراد قائمة الأسعار.", "error");
  } finally {
    event.target.value = "";
  }
}

async function setupProductImages() {
  const products = await db.products.orderBy("name").toArray();
  const select = $("#product-image-select");
  const search = $("#product-image-search");

  function refreshOptions(query = "") {
    const normalized = normalizeText(query);
    const visible = products
      .filter((product) => !normalized || productMatches(product, query))
      .slice(0, 250);
    select.innerHTML = visible.length
      ? visible.map((product) => `<option value="${escapeHtml(product.id)}">${escapeHtml(product.name)}</option>`).join("")
      : `<option value="">لا توجد موديلات مطابقة</option>`;
    previewSelectedImage();
  }

  async function previewSelectedImage() {
    const productId = select.value;
    const preview = $("#product-image-preview");
    const removeButton = $("#remove-product-image");
    const product = productId ? await db.products.get(productId) : null;
    if (product?.image) {
      preview.innerHTML = `<img src="${escapeHtml(product.image)}" alt="${escapeHtml(product.name)}">`;
      removeButton.disabled = false;
    } else {
      preview.innerHTML = `<span>لا توجد صورة</span>`;
      removeButton.disabled = true;
    }
  }

  search.addEventListener("input", () => refreshOptions(search.value));
  select.addEventListener("change", previewSelectedImage);
  $("#product-image-file").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    const productId = select.value;
    if (!file || !productId) return;
    try {
      const image = await resizeProductImage(file);
      await db.products.update(productId, { image });
      await previewSelectedImage();
      showToast("تم حفظ صورة الموديل على الجهاز.");
      await renderView();
    } catch (error) {
      showToast(error.message || "تعذر حفظ صورة الموديل.", "error");
    } finally {
      event.target.value = "";
    }
  });
  $("#remove-product-image").addEventListener("click", async () => {
    const productId = select.value;
    if (!productId) return;
    await db.products.update(productId, { image: "" });
    await previewSelectedImage();
    showToast("تم حذف صورة الموديل.");
    await renderView();
  });

  refreshOptions();
}

async function resizeProductImage(file) {
  if (!file.type.startsWith("image/")) throw new Error("اختر ملف صورة صحيحًا.");
  if (file.size > 12 * 1024 * 1024) throw new Error("حجم الصورة يجب ألا يتجاوز 12 ميجابايت.");

  try {
    const bitmap = await createImageBitmap(file);
    const maxSide = 720;
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL("image/jpeg", 0.82);
  } catch {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("تعذر قراءة صورة الموديل."));
      reader.readAsDataURL(file);
    });
  }
}

function formatDate(value) {
  return new Intl.DateTimeFormat("ar-EG", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function statusClass(status) {
  if (status === "اتسلم") return "delivered";
  if (status === "اتشحن") return "shipped";
  if (status === "ملغي") return "cancelled";
  return "preparing";
}

function getInvoicePaymentAmounts(invoice) {
  const amountPaid = Number(invoice.amountPaid ?? invoice.deposit ?? 0);
  return {
    cash: Number(invoice.cashPaid ?? (invoice.paymentMethod === "نقدًا" ? amountPaid : 0)),
    etisalatCash: Number(invoice.etisalatCashPaid ?? (invoice.paymentMethod === "اتصالات كاش" ? amountPaid : 0)),
  };
}

function invoiceText(invoice) {
  const payments = getInvoicePaymentAmounts(invoice);
  const lines = [
    "أبو سيفين فون",
    `فاتورة رقم: ${invoice.invoiceNumber}`,
    `العميل: ${invoice.customerName}`,
    `التاريخ: ${formatDate(invoice.createdAt)}`,
    "",
    ...invoice.items.map((item) => [
      `${item.name} — ${formatMoney(item.price)}`,
      `IMEI: ${item.imei || "غير مسجل"}`,
      ...(normalizeText(item.name).includes("iphone") ? [`البطارية: ${item.battery || "—"}%`, `الضريبة: ${item.taxStatus}`] : []),
    ].join("\n")),
    "",
    `الإجمالي: ${formatMoney(invoice.total)}`,
    `مصاريف التوصيل: ${formatMoney(invoice.deliveryFee || 0)}`,
    `العربون المحسوب: ${formatMoney(invoice.deposit)}`,
    `المبلغ المدفوع نقدًا: ${formatMoney(payments.cash)}`,
    `المبلغ المدفوع اتصالات كاش: ${formatMoney(payments.etisalatCash)}`,
    `إجمالي المدفوع: ${formatMoney(invoice.amountPaid ?? invoice.deposit ?? 0)}`,
    `الباقي: ${formatMoney(invoice.remaining)}`,
    `طريقة الدفع: ${invoice.paymentMethod}`,
    "",
    "الضمان: شهر ضد عيوب الصناعة فقط.",
  ];
  return lines.join("\n");
}

function showInvoice(invoice) {
  const dialog = $("#invoice-dialog");
  const details = $("#invoice-dialog-content");
  const payments = getInvoicePaymentAmounts(invoice);
  details.innerHTML = `<article class="print-invoice">
    <div class="invoice-top"><img src="${logoUrl}" alt="شعار أبو سيفين فون"><div><p class="eyebrow">فاتورة بيع</p><h2>أبو سيفين فون</h2><small>رقم الفاتورة: ${escapeHtml(invoice.invoiceNumber)}</small><small>${formatDate(invoice.createdAt)}</small></div></div>
    <div class="invoice-customer"><div><small>اسم العميل</small><strong>${escapeHtml(invoice.customerName)}</strong></div><div><small>واتساب</small><strong>${escapeHtml(invoice.customerPhone)}</strong></div><div><small>الكاشير</small><strong>${escapeHtml(invoice.cashierName)}</strong></div></div>
    <div class="invoice-products">${invoice.items.map((item) => `<section class="invoice-product">
      <div class="invoice-product-row"><strong>${escapeHtml(item.name)}</strong><b>${formatMoney(item.price)}</b></div>
      ${hasFullAccess() ? `<small>السعر الأساسي ${formatMoney(item.basePrice)} · الهامش ${formatMoney(item.margin)} (${escapeHtml(invoice.marginPercent)}%)</small>` : ""}
      <small>IMEI: ${escapeHtml(item.imei || "غير مسجل")}</small>
      ${normalizeText(item.name).includes("iphone") ? `<small>البطارية: ${escapeHtml(item.battery || "—")}% · حالة الضريبة: ${escapeHtml(item.taxStatus)}</small>` : ""}
    </section>`).join("")}</div>
    <div class="invoice-totals"><div><span>الإجمالي</span><strong>${formatMoney(invoice.total)}</strong></div><div><span>مصاريف التوصيل</span><strong>${formatMoney(invoice.deliveryFee || 0)}</strong></div><div><span>العربون المحسوب (${escapeHtml(invoice.depositPercent)}%)</span><strong>${formatMoney(invoice.deposit)}</strong></div><div><span>المدفوع نقدًا</span><strong>${formatMoney(payments.cash)}</strong></div><div><span>المدفوع اتصالات كاش</span><strong>${formatMoney(payments.etisalatCash)}</strong></div><div><span>إجمالي المدفوع</span><strong>${formatMoney(invoice.amountPaid ?? invoice.deposit ?? 0)}</strong></div><div><span>الباقي</span><strong>${formatMoney(invoice.remaining)}</strong></div></div>
    <div class="invoice-payment-method">طريقة الدفع المسجلة: <strong>${escapeHtml(invoice.paymentMethod)}</strong></div>
    <div class="invoice-warranty"><strong>ضمان شهر</strong><span>ضد عيوب الصناعة فقط</span></div>
    <div class="invoice-foot">حالة الطلب: ${escapeHtml(invoice.status)}<br>شكرًا لاختياركم أبو سيفين فون</div>
  </article>
  <div class="dialog-actions no-print">
    ${hasFullAccess() ? `<button id="whatsapp-customer" class="button secondary">إرسال للعميل واتساب</button>` : ""}
    ${hasFullAccess() ? `<button id="whatsapp-owner" class="button secondary">إرسال نسخة للمالك</button>` : ""}
    <button id="print-invoice" class="button primary">طباعة / حفظ PDF</button>
    ${hasFullAccess() ? `<button id="cancel-order" class="button danger-outline" ${invoice.status === "ملغي" ? "disabled" : ""}>إلغاء الطلب</button>` : ""}
    <button id="close-invoice" class="button ghost">إغلاق</button>
  </div>`;
  if (!dialog.open) dialog.showModal();
  $("#close-invoice").addEventListener("click", () => dialog.close());
  $("#print-invoice").addEventListener("click", () => window.print());
  $("#whatsapp-customer")?.addEventListener("click", () => openWhatsApp(invoice.customerPhone, invoice));
  $("#whatsapp-owner")?.addEventListener("click", () => openWhatsApp(state.settings.ownerWhatsapp, invoice));
  $("#cancel-order")?.addEventListener("click", () => cancelInvoice(invoice));
}

function openWhatsApp(phone, invoice) {
  const number = whatsappNumber(phone);
  if (number.length < 8) return showToast("أضف رقم واتساب صحيحًا في بيانات العميل أو الإعدادات.", "error");
  const url = `https://wa.me/${number}?text=${encodeURIComponent(invoiceText(invoice))}`;
  window.open(url, "_blank", "noopener,noreferrer");
}

async function cancelInvoice(invoice) {
  if (!hasFullAccess()) return showToast("لا تملك صلاحية إلغاء الطلب.", "error");
  const reason = prompt("اكتب سبب إلغاء الطلب:");
  if (!reason?.trim()) {
    if (reason !== null) showToast("يجب كتابة سبب الإلغاء.", "error");
    return;
  }
  await updateInvoice(invoice.id, {
    status: "ملغي",
    cancellationReason: reason.trim(),
    cancelledAt: new Date().toISOString(),
  });
  $("#invoice-dialog").close();
  showToast("تم إلغاء الطلب وحفظ السبب.");
  await renderView();
}

$("#setup-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const passwords = [
    $("#setup-owner").value,
    $("#setup-cashier1").value,
    $("#setup-cashier2").value,
  ];
  const ownerCashierPassword = $("#setup-owner-cashier").value;
  if (!ownerCashierPassword) {
    $("#setup-error").textContent = "أدخل كلمة مرور كاشير المالك.";
    return;
  }
  try {
    await createInitialUsers([
      { username: "owner", displayName: "المالك", role: "owner", password: passwords[0] },
      { username: "owner-cashier", displayName: "كاشير المالك", role: "manager", password: ownerCashierPassword },
      { username: "cashier1", displayName: "كاشير 1", role: "cashier", password: passwords[1] },
      { username: "cashier2", displayName: "كاشير 2", role: "cashier", password: passwords[2] },
    ]);
    await beginAuth();
    showToast("تم إنشاء الحسابات. سجّل الدخول بحساب المالك.");
  } catch (error) {
    $("#setup-error").textContent = error.message;
  }
});

$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("#login-error").textContent = "";
  try {
    const user = await verifyUser($("#login-username").value, $("#login-password").value);
    if (!user) {
      $("#login-error").textContent = "اسم المستخدم أو كلمة المرور غير صحيحة.";
      return;
    }
    await openApp(user);
  } catch {
    $("#login-error").textContent = "تعذر التحقق من الحساب. أعد المحاولة.";
  }
});

$("#main-nav").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-view]");
  if (!button) return;
  if (!canAccessView(button.dataset.view)) {
    showToast("لا تملك صلاحية الدخول إلى هذا القسم.", "error");
    return;
  }
  state.view = button.dataset.view;
  renderNavigation();
  await renderView();
});

$("#logout-button").addEventListener("click", () => {
  state.user = null;
  state.cart = [];
  state.customerName = "";
  state.customerPhone = "";
  state.amountPaid = null;
  focusAuth();
  beginAuth();
});

window.addEventListener("online", setOnlineState);
window.addEventListener("offline", setOnlineState);
setOnlineState();

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  state.installPrompt = event;
  $("#install-button").classList.remove("hidden");
});

$("#install-button").addEventListener("click", async () => {
  if (!state.installPrompt) return;
  await state.installPrompt.prompt();
  await state.installPrompt.userChoice;
  state.installPrompt = null;
  $("#install-button").classList.add("hidden");
});

window.addEventListener("appinstalled", () => {
  $("#install-button").classList.add("hidden");
  showToast("تم تثبيت أبو سيفين فون على جهازك.");
});

$("#invoice-dialog").addEventListener("click", (event) => {
  if (event.target === $("#invoice-dialog")) event.target.close();
});

$("#invoice-dialog").addEventListener("close", () => {
  if (state.view === "invoices") renderView();
});

beginAuth();
