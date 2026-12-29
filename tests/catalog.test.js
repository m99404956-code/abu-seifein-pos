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
