import Dexie from "dexie";

export const db = new Dexie("abu-seifein-phone-pos");
db.version(1).stores({
  users: "&username, role",
  products: "&id, name, category",
  invoices: "++id, &invoiceNumber, createdAt, cashier, status, customerPhone",
  settings: "&key",
});

const ITERATIONS = 240_000;

async function digestPassword(password, salt) {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
    material,
    256,
  );
  return Array.from(new Uint8Array(bits));
}

export async function createInitialUsers(credentials) {
  const users = await Promise.all(credentials.map(async ({ username, displayName, role, password }) => {
    if (!password) throw new Error("يجب إدخال كلمة مرور لكل حساب.");
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await digestPassword(password, salt);
    return { username, displayName, role, salt: Array.from(salt), hash };
  }));
  await db.transaction("rw", db.users, async () => {
    if (await db.users.count()) throw new Error("تم إعداد الحسابات بالفعل.");
    await db.users.bulkAdd(users);
  });
}

export async function ensureInitialUsers(credentials) {
  const users = await Promise.all(credentials.map(async ({ username, displayName, role, password }) => {
    if (!password) throw new Error("يجب إدخال كلمة مرور لكل حساب.");
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await digestPassword(password, salt);
    return { username, displayName, role, salt: Array.from(salt), hash };
  }));
  await db.transaction("rw", db.users, db.settings, async () => {
    const marker = await db.settings.get("initialAccountRevision");
    if (marker?.value === 4) return;
    await db.users.clear();
    await db.users.bulkAdd(users);
    await db.settings.put({ key: "initialAccountRevision", value: 4 });
  });
}

export async function verifyUser(username, password) {
  const user = await db.users.get(username.trim().toLowerCase());
  if (!user) return null;
  const candidate = await digestPassword(password, new Uint8Array(user.salt));
  let mismatch = candidate.length ^ user.hash.length;
  for (let index = 0; index < Math.min(candidate.length, user.hash.length); index += 1) {
    mismatch |= candidate[index] ^ user.hash[index];
  }
  return mismatch === 0 ? user : null;
}

export async function saveProducts(products) {
  if (!products.length) throw new Error("لم يتم العثور على منتجات صالحة.");
  await db.transaction("rw", db.products, async () => {
    for (const product of products) {
      const existing = await db.products.get(product.id);
      await db.products.put({
        ...product,
        image: existing?.image || product.image || "",
      });
    }
  });
  return products.length;
}

export async function getSetting(key, fallback = "") {
  const setting = await db.settings.get(key);
  return setting ? setting.value : fallback;
}

export async function saveSettings(values) {
  const records = Object.entries(values).map(([key, value]) => ({ key, value }));
  await db.settings.bulkPut(records);
}

export async function saveInvoice(invoice) {
  return db.invoices.add(invoice);
}

export async function updateInvoice(id, changes) {
  await db.invoices.update(id, changes);
}
