const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Attendance = require("./attendance.js");

function element() {
  return {
    value: "", textContent: "", files: [], children: [], events: {},
    classList: { add() {}, remove() {}, toggle() {} },
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    add(item) { this.children.push(item); },
    addEventListener(event, handler) { this.events[event] = handler; },
    setAttribute() {}
  };
}

test("Google Sheets validates links, deduplicates tabs and handles private access", async () => {
  const elements = {};
  const calls = [];
  const google = { accounts: { oauth2: { initTokenClient: config => ({
    requestAccessToken: () => config.callback({ access_token: "test" })
  }) } } };
  const rows = [["SAP ID", "NAME", 5], ["001", "ทดสอบ", "ช"]];
  class FileReader {
    readAsArrayBuffer(file) {
      this.result = { SheetNames: ["Sheet1"], Sheets: { Sheet1: file.content || rows } };
      this.onload();
    }
  }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "app.js"), "utf8"), {
    document: { getElementById: id => elements[id] ||= element(), createElement: element, createDocumentFragment: element },
    google, window: { google }, Attendance: { ...Attendance, scanHeaderIndex: undefined },
    AbortSignal, FileReader, Option: function () {},
    File: class { constructor(parts, name) {
      this.name = name;
      if (name.startsWith("Time Scan")) this.content = scanRows;
    } },
    XLSX: { read: data => data, utils: { sheet_to_json: data => data } },
    fetch: async (url, options) => {
      calls.push(url);
      if (url.includes("/denied/")) return { ok: false, status: 403 };
      if (!options.headers) return { ok: true, blob: async () => new Blob(["PK"]) };
      return { ok: true, json: async () => url.includes("batchGet") ? { valueRanges: [{ values: url.includes("/scan/") ? scanRows : rows }] }
        : { sheets: [{ properties: { title: "Sheet1", sheetType: "GRID" } }] } };
    }
  });
  const scanRows = [["DMY", "STATUS", "SAP ID"], ["2026-10-05 08:00:00", "In", "001"]];
  elements["scan-file"].files = [{ name: "scan.xlsx", content: scanRows }];
  elements.month.value = "9";
  elements.year.value = "2569";
  const run = elements["process-button"].events.click;
  const links = elements["roster-links"];
  links.value = "https://example.com";
  await run();
  assert.match(elements.message.textContent, /บรรทัดที่ 1/);
  const base = "https://docs.google.com/spreadsheets/d/";
  links.value = base + "abc/edit#gid=1\n" + base + "abc/edit#gid=2";
  await run();
  assert.deepEqual(calls, [base + "abc/export?format=xlsx"]);
  assert.match(elements.message.className, /success/);
  elements["google-client"].value = "demo";
  await run();
  assert.match(calls[2], /values:batchGet/);
  assert.match(elements.message.className, /success/);
  elements["google-client"].value = "";
  links.value = base + "denied/edit";
  await run();
  assert.match(elements.message.textContent, /403/);
  links.value = base + "abc/edit";
  const scans = elements["scan-links"];
  scans.value = base + "scan/edit";
  await run();
  assert.match(elements.message.textContent, /2 ชีต รวม 1 รายการ/);
  elements["scan-file"].files = [];
  await run();
  assert.match(elements.message.textContent, /1 ชีต รวม 1 รายการ/);
  elements["google-client"].value = "demo";
  await run();
  assert.match(elements.message.className, /success/);
  links.value = "";
  elements["roster-file"].files = [{ name: "local.xlsx", content: rows }];
  await run();
  assert.match(elements.message.textContent, /1 ชีต รวม 1 รายการ/);
  scans.value = base + "abc/edit";
  await run();
  assert.match(elements.message.textContent, /พบตารางเวรในช่อง Time Scan/);
  assert.match(elements.message.textContent, /Time Scan.*DMY/);
  scans.value = base + "scan/edit\n" + base + "abc/edit";
  await run();
  assert.match(elements.message.textContent, /Time Scan Google Sheets #2.*DMY/);
  scans.value = "bad";
  await run();
  assert.match(elements.message.textContent, /Time Scan บรรทัดที่ 1/);
});

test("screen and Excel export show both ดบ rounds and identify a missing night checkout", async () => {
  const elements = {};
  const document = {
    getElementById(id) { return elements[id] ||= element(); },
    createElement: element,
    createDocumentFragment: element
  };
  let exported;
  const XLSX = {
    read: (data) => data,
    utils: {
      sheet_to_json: (rows) => rows,
      json_to_sheet: (rows) => rows,
      book_new: () => ({ Sheets: {} }),
      book_append_sheet: (workbook, sheet, name) => { workbook.Sheets[name] = sheet; }
    },
    writeFile: (workbook) => { exported = workbook; }
  };
  class FileReader {
    readAsArrayBuffer(file) { this.result = file.content; this.onload(); }
  }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "app.js"), "utf8"), {
    document, Attendance, XLSX, FileReader, Date, Intl,
    Option: function (text, value) { return { text, value }; }
  });
  const workbook = (rows) => ({ SheetNames: ["Sheet1"], Sheets: { Sheet1: rows } });
  elements["roster-file"].files = [{ name: "roster.xlsx", content: workbook([
    ["SAP ID", "NAME", 5], ["001", "ทดสอบ", "ดบ"]
  ]) }];
  const scans = [
    ["DMY", "STATUS", "SAP ID"],
    ["2026-10-04 23:50:00", "In", "001"],
    ["2026-10-05 15:50:00", "In", "001"],
    ["2026-10-06 00:10:00", "Out", "001"]
  ];
  elements["scan-file"].files = [{ name: "scans.xlsx", content: workbook(scans) }];
  elements.month.value = "9";
  elements.year.value = "2569";
  await elements["process-button"].events.click();
  assert.match(elements.message.className, /success/);
  const row = elements["results-body"].children[0].children[0];
  assert.equal(row.children[4].children.length, 2);
  assert.match(row.children[4].children[0].textContent, /รอบ 1 \(ด\).*23:50.*วันก่อน/);
  assert.match(row.children[4].children[1].textContent, /รอบ 2 \(บ\).*15:50/);
  assert.match(row.children[5].children[0].textContent, /รอบ 1 \(ด\).*—/);
  assert.match(row.children[5].children[1].textContent, /รอบ 2 \(บ\).*00:10.*วันถัดไป/);
  assert.equal(row.children[6].children[0].textContent, "ไม่สแกนออก");
  assert.equal(row.children[6].children[1].textContent, "รอบ 1 (ด): ไม่สแกนออก");
  assert.equal(row.children[6].children[2].textContent, "รอบ 2 (บ): ปกติ");
  elements["export-excel"].events.click();
  const report = exported.Sheets["ผลตรวจสอบ"][0];
  assert.match(report["เวลาเข้า"], /รอบ 1 \(ด\).*23:50.*รอบ 2 \(บ\).*15:50/);
  assert.match(report["เวลาออก"], /รอบ 1 \(ด\): ไม่มี.*รอบ 2 \(บ\).*00:10/);
  assert.match(report["รายละเอียดแต่ละช่วงเวร"], /รอบ 1 \(ด\).*ไม่สแกนออก.*รอบ 2 \(บ\).*ปกติ/);

  scans.push(["2026-10-05 08:00:00", "Out", "001"]);
  await elements["process-button"].events.click();
  elements["export-excel"].events.click();
  const complete = exported.Sheets["ผลตรวจสอบ"][0];
  assert.equal(complete["สถานะ"], "ปกติ");
  assert.match(complete["เวลาออก"], /รอบ 1 \(ด\).*08:00.*รอบ 2 \(บ\).*00:10/);
});
