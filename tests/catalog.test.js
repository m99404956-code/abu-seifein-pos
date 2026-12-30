import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parsePriceFile } from "../src/catalog.js";

test("extracts all 672 models from the bundled price PDF", async () => {
  const bytes = await readFile(new URL("../public/assets/catalog.pdf", import.meta.url));
  const file = new File([bytes], "catalog.pdf", { type: "application/pdf" });
  const products = await parsePriceFile(file);

  assert.equal(products.length, 672);
  assert.ok(products.every((product) => product.id && product.name && product.price > 0));
});

test("loads the provided Egypt CSV with its editable profit margin", async () => {
  const bytes = await readFile(new URL("../public/assets/catalog.csv", import.meta.url));
  const file = new File([bytes], "catalog.csv", { type: "text/csv" });
  const products = await parsePriceFile(file);

  assert.equal(products.length, 672);
  assert.deepEqual(products[0], {
    id: "1",
    name: "Samsung Galaxy A07 4GB RAM 128GB 4G",
    price: 8855,
    category: "سامسونج",
  });
  assert.ok(products.every((product) => product.id && product.name && product.price > 0));
});
