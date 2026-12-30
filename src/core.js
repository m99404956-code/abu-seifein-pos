export const BRAND_NAMES = {
  "آيفون": ["iphone", "apple"],
  "ايفون": ["iphone", "apple"],
  "ابل": ["iphone", "apple"],
  "سامسونج": ["samsung", "galaxy"],
  "شاومي": ["xiaomi", "redmi"],
  "ريدمي": ["redmi", "xiaomi"],
  "ريلمي": ["realme"],
  "اوبو": ["oppo"],
  "فيفو": ["vivo"],
  "بوكو": ["poco"],
};

export function normalizeText(value) {
  return String(value ?? "")
    .toLocaleLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ـ/g, "")
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .trim();
}

export function productMatches(product, query) {
  const normalizedQuery = normalizeText(query);
  if (!normalizedQuery) return true;
  const haystack = normalizeText(`${product.name} ${product.category ?? ""}`);
  return normalizedQuery.split(/\s+/).every((word) => {
    if (haystack.includes(word)) return true;
    const aliases = BRAND_NAMES[word];
    return aliases ? aliases.some((alias) => haystack.includes(alias)) : false;
  });
}

export function productCategory(name) {
  const value = normalizeText(name);
  if (value.includes("iphone")) return "آيفون";
  if (value.includes("galaxy")) return "سامسونج";
  if (value.includes("redmi") || value.includes("xiaomi")) return "شاومي";
  if (value.includes("poco")) return "بوكو";
  if (value.includes("realme")) return "ريلمي";
  if (value.includes("oppo")) return "أوبو";
  if (value.includes("vivo")) return "فيفو";
  return "أخرى";
}

export function calculatePrice(basePrice, marginPercent, depositPercent) {
  const base = Number(basePrice);
  const margin = Number(marginPercent);
  const depositRate = Number(depositPercent);
  if (![base, margin, depositRate].every(Number.isFinite) || base < 0 || margin < 0 || depositRate < 0 || depositRate > 100) {
    throw new RangeError("تحقق من السعر ونسبة الهامش والعربون.");
  }
  const price = Math.round(base * (1 + margin / 100));
  const deposit = Math.round(price * depositRate / 100);
  return { price, margin: price - base, deposit, remaining: price - deposit };
}

export function calculateInvoiceTotals(subtotal, deposit, deliveryFee, amountPaid = deposit) {
  const values = [subtotal, deposit, deliveryFee, amountPaid].map(Number);
  if (!values.every(Number.isFinite) || values.some((value) => value < 0)) {
    throw new RangeError("تحقق من إجمالي المنتجات والعربون والتوصيل والمبلغ المدفوع.");
  }
  const fee = Math.round(values[2]);
  const total = Math.round(values[0]) + fee;
  const depositAmount = Math.round(values[1]);
  const paidAmount = Math.round(values[3]);
  if (paidAmount > total) throw new RangeError("المبلغ المدفوع لا يمكن أن يتجاوز إجمالي الفاتورة.");
  return {
    subtotal: Math.round(values[0]),
    deliveryFee: fee,
    total,
    deposit: depositAmount,
    amountPaid: paidAmount,
    remaining: total - paidAmount,
  };
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  const input = String(text).replace(/^\uFEFF/, "");
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (char === '"' && quoted && input[index + 1] === '"') {
      cell += '"';
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      row.push(cell.trim());
      cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && input[index + 1] === "\n") index += 1;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error("الملف يحتوي على علامة اقتباس غير مكتملة.");
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  if (rows.length < 2) throw new Error("ملف الأسعار فارغ أو لا يحتوي على صفوف منتجات.");

  const headers = rows[0].map((header) => normalizeText(header));
  const idIndex = headers.indexOf("id");
  const nameIndex = headers.indexOf("name");
  const priceIndex = headers.indexOf("price");
  const egyptCatalog = idIndex < 0 && headers.includes("الكود");
  if (idIndex < 0 || nameIndex < 0 || priceIndex < 0) {
    if (!egyptCatalog) throw new Error("يجب أن يحتوي ملف CSV على الأعمدة: id,name,price.");
  }

  const sourceIdIndex = egyptCatalog ? headers.indexOf("الكود") : idIndex;
  const sourceNameIndex = egyptCatalog ? -1 : nameIndex;
  const costIndex = egyptCatalog ? headers.indexOf("سعر_التكلفة_جنيه") : priceIndex;
  const marginIndex = egyptCatalog ? headers.indexOf("هامش_الربح_%_قابل_للتعديل") : -1;
  const brandIndex = egyptCatalog ? headers.indexOf("الماركة") : -1;
  const modelIndex = egyptCatalog ? headers.indexOf("الموديل") : -1;
  const ramIndex = egyptCatalog ? headers.indexOf("الرام_gb") : -1;
  const storageIndex = egyptCatalog ? headers.indexOf("المساحة_gb") : -1;
  const networkIndex = egyptCatalog ? headers.indexOf("الشبكة") : -1;
  if (egyptCatalog && [costIndex, marginIndex, brandIndex, modelIndex, ramIndex, storageIndex, networkIndex].some((index) => index < 0)) {
    throw new Error("قائمة الأسعار لا تحتوي على الأعمدة المطلوبة للموديلات المصرية.");
  }

  const unique = new Map();
  for (const [offset, values] of rows.slice(1).entries()) {
    const id = String(values[sourceIdIndex] ?? "").trim();
    const brand = String(values[brandIndex] ?? "").trim();
    const model = String(values[modelIndex] ?? "").trim();
    const name = egyptCatalog
      ? [brand, model, `${String(values[ramIndex] ?? "").trim()}GB RAM`, `${String(values[storageIndex] ?? "").trim()}GB`, String(values[networkIndex] ?? "").trim()].filter((part) => part && part !== "GB RAM" && part !== "GB").join(" ")
      : String(values[sourceNameIndex] ?? "").trim();
    const rawPrice = Number(String(values[costIndex] ?? "").replaceAll(",", ""));
    const margin = egyptCatalog ? Number(String(values[marginIndex] ?? "").replaceAll(",", "")) : 0;
    const price = rawPrice;
    if (!id || !name || !Number.isFinite(price) || price <= 0 || !Number.isFinite(margin) || margin < 0 || margin > 200) {
      throw new Error(`بيانات غير صالحة في صف CSV رقم ${offset + 2}.`);
    }
    unique.set(id, { id, name, price: Math.round(price), category: productCategory(name) });
  }
  return [...unique.values()];
}

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

export function formatMoney(amount) {
  return `${new Intl.NumberFormat("ar-EG", { maximumFractionDigits: 0 }).format(Number(amount) || 0)} ج.م`;
}

export function whatsappNumber(value) {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = `20${digits.slice(1)}`;
  return digits;
}
