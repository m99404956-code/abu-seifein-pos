import test from "node:test";
import assert from "node:assert/strict";
import {
  calculatePrice,
  calculateInvoiceTotals,
  parseCsv,
  productCategory,
  productMatches,
  whatsappNumber,
} from "../src/core.js";

test("parses the requested catalog CSV and preserves model IDs", () => {
  const products = parseCsv('\uFEFFid,name,price\n1,"iPhone 17, 256GB",62000\n2,Galaxy A05 64GB,7480\n');
  assert.equal(products.length, 2);
  assert.deepEqual(products[0], {
    id: "1",
    name: "iPhone 17, 256GB",
    price: 62000,
    category: "آيفون",
  });
});

test("rejects malformed price rows instead of silently skipping them", () => {
  assert.throws(() => parseCsv("id,name,price\n1,Galaxy A05,invalid\n"), /صف CSV رقم 2/);
});

test("calculates editable margin and deposit on the adjusted sale price", () => {
  assert.deepEqual(calculatePrice(10000, 10, 15), {
    price: 11000,
    margin: 1000,
    deposit: 1650,
    remaining: 9350,
  });
});

test("adds delivery fee to invoice total and remaining balance", () => {
  assert.deepEqual(calculateInvoiceTotals(11000, 1650, 150), {
    subtotal: 11000,
    deliveryFee: 150,
    total: 11150,
    deposit: 1650,
    amountPaid: 1650,
    remaining: 9500,
  });
  assert.deepEqual(calculateInvoiceTotals(11000, 1650, 150, 4000), {
    subtotal: 11000,
    deliveryFee: 150,
    total: 11150,
    deposit: 1650,
    amountPaid: 4000,
    remaining: 7150,
  });
  assert.throws(() => calculateInvoiceTotals(11000, 1650, 150, 12000), /يتجاوز إجمالي الفاتورة/);
});

test("matches Arabic brand search against English catalog names", () => {
  assert.equal(productMatches({ name: "Galaxy A05s 128GB", category: "سامسونج" }, "سامسونج A05"), true);
  assert.equal(productCategory("Redmi Note 13"), "شاومي");
});

test("normalizes Egyptian mobile numbers for WhatsApp links", () => {
  assert.equal(whatsappNumber("010 1234 5678"), "201012345678");
});
