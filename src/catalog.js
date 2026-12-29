import { parseCsv, productCategory } from "./core.js";

function normalizeHeader(value) {
  return String(value ?? "").trim().toLocaleLowerCase();
}

function readTableRows(values) {
  const headers = values[0].map(normalizeHeader);
  const idIndex = headers.indexOf("id");
  const nameIndex = headers.indexOf("name");
  const priceIndex = headers.indexOf("price");
  if (idIndex < 0 || nameIndex < 0 || priceIndex < 0) {
    throw new Error("يجب أن يحتوي الملف على الأعمدة: id,name,price.");
  }
  const products = new Map();
  for (const [offset, row] of values.slice(1).entries()) {
    const id = String(row[idIndex] ?? "").trim();
    const name = String(row[nameIndex] ?? "").trim();
    const price = Number(String(row[priceIndex] ?? "").replaceAll(",", ""));
    if (!id || !name || !Number.isFinite(price) || price <= 0) {
      throw new Error(`بيانات غير صالحة في صف الملف رقم ${offset + 2}.`);
    }
    products.set(id, { id, name, price: Math.round(price), category: productCategory(name) });
  }
  if (!products.size) throw new Error("لم يتم العثور على منتجات في الملف.");
  return [...products.values()];
}

function getPdfLines(items) {
  const positioned = items
    .filter((item) => item.str?.trim())
    .map((item) => ({
      text: item.str.trim(),
      x: item.transform[4],
      y: item.transform[5],
      width: item.width,
    }))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const item of positioned) {
    let line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= 2);
    if (!line) {
      line = { y: item.y, parts: [] };
      lines.push(line);
    }
    line.parts.push(item);
  }
  return lines.map((line) => line.parts
    .sort((a, b) => a.x - b.x)
    .reduce((text, item, index, parts) => {
      const previous = parts[index - 1];
      const gap = previous && item.x - (previous.x + previous.width) > 2;
      return `${text}${gap ? " " : ""}${item.text}`;
    }, "")
    .replace(/\s+/g, " ")
    .trim());
}

async function readPdf(file) {
  const isNode = typeof process !== "undefined" && Boolean(process.versions?.node);
  const pdfjs = await import(isNode ? "pdfjs-dist/legacy/build/pdf.mjs" : "pdfjs-dist");
  if (isNode) {
    pdfjs.GlobalWorkerOptions.workerSrc = import.meta.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs");
  } else {
    const workerModule = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
  }
  const document = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const products = new Map();
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const lines = getPdfLines((await page.getTextContent()).items);
    for (const line of lines) {
      const match = line.match(/^\s*(\d{1,4})\s+(.+?)\s+([\d,]{4,})(?:\s+.*)?$/);
      if (!match) continue;
      const id = String(Number(match[1]));
      const name = match[2].trim();
      const price = Number(match[3].replaceAll(",", ""));
      if (name && Number.isFinite(price) && price > 0) {
        products.set(id, { id, name, price, category: productCategory(name) });
      }
    }
  }
  if (!products.size) throw new Error("لم أستطع قراءة صفوف الأسعار من ملف PDF.");
  return [...products.values()];
}

export async function parsePriceFile(file) {
  const extension = file.name.split(".").pop().toLocaleLowerCase();
  if (extension === "csv") return parseCsv(await file.text());
  if (extension === "pdf") return readPdf(file);
  if (extension === "xlsx" || extension === "xlsm") {
    const { default: ExcelJS } = await import("exceljs/dist/exceljs.min.js");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await file.arrayBuffer());
    const sheet = workbook.worksheets[0];
    if (!sheet) throw new Error("ملف Excel لا يحتوي على ورقة بيانات.");
    const values = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      values.push(row.values.slice(1).map((value) => {
        if (value && typeof value === "object" && "text" in value) return value.text;
        return value;
      }));
    });
    return readTableRows(values);
  }
  throw new Error("الصيغ المدعومة: CSV وExcel (XLSX) وPDF.");
}
