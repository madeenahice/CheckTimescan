const test = require("node:test");
const assert = require("node:assert/strict");
const Attendance = require("./attendance.js");

function employee(id, shifts) {
  return { id, name: `พนักงาน ${id}`, shifts };
}

function scan(id, status, timestamp) {
  return { id, status, date: new Date(timestamp), name: "", department: "" };
}

test("matches overnight shift check-in from the previous date", () => {
  const result = Attendance.evaluateAttendance(
    [employee("001", { 24: "ด" })],
    [
      scan("001", "IN", "2026-10-23T23:45:00"),
      scan("001", "OUT", "2026-10-24T08:00:00")
    ],
    9,
    2026
  );
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].status, "onTime");
  assert.equal(result.rows[0].checkIn.date.getDate(), 23);
  assert.equal(result.rows[0].checkOut.date.getHours(), 8);
});

test("marks check-in after the exact shift start as late", () => {
  const result = Attendance.evaluateAttendance(
    [employee("002", { 5: "ช" })],
    [
      scan("002", "IN", "2026-10-05T08:01:00"),
      scan("002", "OUT", "2026-10-05T16:00:00")
    ],
    9,
    2026
  );
  assert.equal(result.rows[0].status, "late");
});

test("distinguishes missing check-in and missing check-out", () => {
  const result = Attendance.evaluateAttendance(
    [employee("003", { 1: "ช", 2: "ช" })],
    [scan("003", "IN", "2026-10-02T08:00:00")],
    9,
    2026
  );
  assert.equal(result.rows[0].status, "missingIn");
  assert.equal(result.rows[1].status, "missingOut");
});

test("does not assess configured off-day codes", () => {
  const result = Attendance.evaluateAttendance(
    [employee("004", { 1: "x", 2: "V", 3: "อ", 4: "" })],
    [],
    9,
    2026
  );
  assert.deepEqual(result.rows, []);
});

test("handles compound shift segments as one daily result", () => {
  const result = Attendance.evaluateAttendance(
    [employee("005", { 7: "ดบ" })],
    [
      scan("005", "IN", "2026-10-07T00:00:00"),
      scan("005", "OUT", "2026-10-07T08:00:00"),
      scan("005", "IN", "2026-10-07T16:00:00"),
      scan("005", "OUT", "2026-10-08T00:00:00")
    ],
    9,
    2026
  );
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].status, "onTime");
  assert.equal(result.rows[0].segments.length, 2);
});

test("parses Thai Buddhist-year timestamps and spreadsheet headers", () => {
  const parsed = Attendance.parseDateTime("24/10/2569 08:15:00");
  assert.equal(parsed.getFullYear(), 2026);
  assert.equal(parsed.getMonth(), 9);
  assert.equal(parsed.getDate(), 24);
  const employees = Attendance.parseRoster([
    ["รหัสพนักงาน", "ชื่อ-สกุล", "วันที่ 1", "2"],
    ["001", "ทดสอบ", "ช", "x"]
  ]);
  assert.equal(employees[0].id, "001");
  assert.equal(employees[0].shifts[1], "ช");
});

test("recognizes the Thai evening-shift alias and spreadsheet AM/PM dates", () => {
  const parsed = Attendance.parseDateTime("10/24/2026 8:15:00 PM");
  assert.equal(parsed.getMonth(), 9);
  assert.equal(parsed.getDate(), 24);
  assert.equal(parsed.getHours(), 20);
  const result = Attendance.evaluateAttendance(
    [employee("006", { 6: "บi" })],
    [
      scan("006", "IN", "2026-10-06T16:00:00"),
      scan("006", "OUT", "2026-10-07T00:00:00")
    ],
    9,
    2026
  );
  assert.equal(result.rows[0].status, "onTime");
});

function rosterTable(month, year) {
  return [
    ["", "", "เดือน", month, "", year, 1, 2, 3, 20, "วันทำการ"],
    ["Ass", "No.", "SAP", "ชื่อ-สกุล", "ตำแหน่ง", "Type", "พฤ.", "ศ", "ส", "ช"],
    ["ER", 1, 100001, "ทดสอบ", "RN", "เวรจริง", "ช", "x", "ดi"],
    ["ER", 1, 100001, "ทดสอบ", "RN", "PartTime", "บi", "ชi", ""],
    ["ER", 1, 100001, "ทดสอบ", "RN", "OT", "", "", "บ"],
    ["ER", 1, 100001, "ทดสอบ", "RN", "สาย", 15, 20, ""],
    ["", "", "หมายเหตุ", "บันทึกเพิ่มเติม"]
  ];
}

test("selects the matching roster sheet and ignores appended historical tables and totals", () => {
  const sheets = [
    { name: "ค่าอาหาร", rows: [["Personnel_No", "Name_Format_Text", "WT"], [100001, "ทดสอบ", "E321"]] },
    { name: "70-10", rows: [...rosterTable("ตุลาคม", 2569), ...rosterTable("พฤศจิกายน", 2568)] },
    { name: "70-11", rows: rosterTable("พฤศจิกายน", 2569) }
  ];
  const parsed = Attendance.parseRosterSheets(sheets, 9, 2026);
  assert.equal(parsed.sheetName, "70-10");
  assert.equal(parsed.employees.length, 1);
  assert.deepEqual(parsed.employees[0].shifts, { 1: ["ช", "บi"], 2: "ชi", 3: ["ดi", "บ"] });
  assert.equal(Attendance.parseRosterSheets(sheets, 10, 2026).sheetName, "70-11");
  assert.throws(() => Attendance.parseRosterSheets(sheets, 11, 2026), /ไม่พบตารางเวร/);
  assert.throws(() => Attendance.parseRosterSheets([sheets[1], sheets[1]], 9, 2026), /หลายชีต/);
});

test("keeps generic CSV rosters and validates duplicate IDs and day columns", () => {
  const rows = [["SAP ID", "NAME", "1", "31"], ["001", "ทดสอบ", "ช", "บ"]];
  assert.equal(Attendance.parseRosterSheets([{ name: "Sheet1", rows }], 9, 2026).employees[0].shifts[31], "บ");
  assert.throws(() => Attendance.parseRoster([...rows, rows[1]]), /รหัสพนักงานซ้ำ/);
  assert.throws(() => Attendance.parseRoster([["SAP ID", "NAME", 1, 1], ["001", "ทดสอบ", "ช", "บ"]]), /วันที่ซ้ำ/);
  assert.throws(() => Attendance.parseRoster([...rosterTable("ตุลาคม", 2569), rosterTable("ตุลาคม", 2569)[2]]), /รหัสพนักงานซ้ำ/);
});

test("merges continuous PartTime duties and preserves separated shifts", () => {
  const employees = Attendance.parseRoster(rosterTable("ตุลาคม", 2569));
  const result = Attendance.evaluateAttendance(employees, [
    scan("100001", "IN", "2026-10-01T07:50:00"),
    scan("100001", "OUT", "2026-10-02T00:10:00"),
    scan("100001", "IN", "2026-10-02T08:00:00"),
    scan("100001", "OUT", "2026-10-02T16:00:00"),
    scan("100001", "IN", "2026-10-02T23:50:00"),
    scan("100001", "OUT", "2026-10-03T08:00:00"),
    scan("100001", "IN", "2026-10-03T16:00:00"),
    scan("100001", "OUT", "2026-10-04T00:00:00")
  ], 9, 2026);
  assert.deepEqual(result.rows.map((row) => row.status), ["onTime", "onTime", "onTime"]);
  assert.equal(result.rows[0].segments.length, 1);
  assert.equal(result.rows[2].segments.length, 2);
});

test("converts Buddhist-year Excel date and separate unnamed time into local timestamps", () => {
  const rows = [["DMY", "", "STATUS", "SAP ID", "NAME", "DEP"],
    [244623, 0.32708333333333334, "In", 10034871, "ทดสอบ", "ER"],
    [244623, 0, "Out", 10034871, "ทดสอบ", "ER"]];
  const scans = Attendance.parseScans(rows);
  assert.equal(scans[0].id, "10034871");
  assert.deepEqual([scans[0].date.getFullYear(), scans[0].date.getMonth(), scans[0].date.getDate(), scans[0].date.getHours(), scans[0].date.getMinutes()], [2026, 9, 1, 7, 51]);
  assert.equal(scans[1].date.getHours(), 0);
  const badRows = rows.map((row) => [...row]);
  badRows[1][1] = "";
  assert.throws(() => Attendance.parseScans(badRows), /เวลา Time Scan/);
});

test("supports named time columns and regular Excel serial dates without a timezone shift", () => {
  const rows = [["DMY", "TIME", "STATUS", "SAP ID"], [46296, "08:15:30", "In", "001"]];
  const date = Attendance.parseScans(rows)[0].date;
  assert.deepEqual([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()], [2026, 9, 1, 8, 15, 30]);
  assert.equal(Attendance.parseDateTime("2569-10-01 08:15").getFullYear(), 2026);
});

test("combines scan tabs, removes identical punches and skips empty placeholders", () => {
  const header = ["DMY", "", "STATUS", "SAP ID"];
  const sheets = [
    { name: "1-15", rows: [header, [244623, 0.3, "In", "001"]] },
    { name: "16-31", rows: [header, [244623, 0.3, "In", "001"], [244638, 0.7, "Out", "001"]] },
    { name: "empty", rows: [["", ""]] },
    { name: "header only", rows: [header] },
    { name: "summary", rows: [["จำนวนรายการ", 2]] }
  ];
  const parsed = Attendance.parseScanSheets(sheets);
  assert.deepEqual(parsed.sheetNames, ["1-15", "16-31"]);
  assert.equal(parsed.scans.length, 2);
  assert.equal(parsed.scans[1].date.getDate(), 16);
  assert.throws(() => Attendance.parseScanSheets([{ name: "bad", rows: [header, [244623, "", "In", "001"]] }]), /ชีต bad.*เวลา Time Scan/);
  assert.throws(() => Attendance.parseScanSheets(sheets.slice(2)), /ไม่พบรายการสแกน/);
});

test("reads numbered Type and Assign rows, ignoring Ambulance, punch rows and numeric OT hours", () => {
  const rows = rosterTable("ตุลาคม", 2569);
  rows[1][5] = "Assign";
  rows[1][9] = 1; // Numeric summary header must not replace the date row above it.
  rows[2][5] = "1. เวรจริง";
  rows[3][5] = "2.เวร Parttime";
  rows[4][5] = "5.OT";
  rows[4][6] = 0;
  rows.push(["ER", 1, 100001, "ทดสอบ", "RN", "3.Amb", "Am1", "Am2", "Am3"]);
  rows.push(["ER", 1, 100001, "ทดสอบ", "RN", "4.1Time-In", 0.3, 0.2, ""]);
  rows.push(["ER", 1, 100001, "ทดสอบ", "RN", "4.2Time-Out", 0.7, 0.8, ""]);
  rows.push(["ER", 1, 100001, "ทดสอบ", "RN", "5.OT", 4.5, "0", ""]);
  const parsed = Attendance.parseRoster(rows);
  assert.deepEqual(parsed[0].shifts, { 1: ["ช", "บi"], 2: "ชi", 3: ["ดi", "บ"] });
  rows[2][5] = "1.เวรปกติ";
  assert.equal(Attendance.parseRoster(rows).length, 1);
  rows[2][5] = "1เวรจริง";
  assert.equal(Attendance.parseRoster(rows).length, 1);
});

test("combines Refer role sheets and roster files by SAP, excluding copies and Ambulance", () => {
  const rn = rosterTable("ตุลาคม", 2569);
  const pn = [["SAP ID", "NAME", 1], [100002, "คนที่สอง", "ชG"]];
  const source = { name: "Refer.xlsx", sheets: [
    { name: "70-10RN", rows: rn },
    { name: "70-10PN", rows: rosterTable("ตุลาคม", 2569) },
    { name: "สำเนาของ 70-10RN", rows: rn },
    { name: "Amb EMT 70-10", rows: pn }
  ] };
  const parsed = Attendance.parseRosterSheets(source.sheets, 9, 2026);
  assert.equal(parsed.sheetName, "70-10RN, 70-10PN");
  assert.equal(parsed.employees.length, 1);
  assert.deepEqual(parsed.employees[0].shifts[1], ["ช", "บi"]);
  const merged = Attendance.parseRosterFiles([source, { name: "PN.xlsx", sheets: [{ name: "Sheet1", rows: pn }] }], 9, 2026);
  assert.equal(merged.employees.length, 2);
  assert.equal(merged.sources.length, 2);
  assert.equal(Attendance.evaluateAttendance(merged.employees, [], 9, 2026).rows.length, 4);
});

test("reports conflicting sheet months and excludes the inconsistent table", () => {
  const sheets = [
    { name: "70-10", rows: rosterTable("ตุลาคม", 2569) },
    { name: "70-11", rows: rosterTable("ตุลาคม", 2569) }
  ];
  const parsed = Attendance.parseRosterSheets(sheets, 9, 2026);
  assert.equal(parsed.sheetName, "70-10");
  assert.equal(parsed.warnings.length, 1);
  assert.match(parsed.warnings[0], /70-11.*ไม่ตรง/);
  assert.throws(() => Attendance.parseRosterSheets(sheets, 10, 2026), /หัวตาราง/);
});

test("does not classify unresolved half-day leave or unknown codes as missing scans", () => {
  const result = Attendance.evaluateAttendance([employee("001", { 1: ["V0.5", "บ1"], 2: "ไม่รู้จัก", 3: "ชG" })], [], 9, 2026);
  assert.deepEqual(result.rows.map((row) => row.status), ["unknownShift", "unknownShift", "missingIn"]);
  assert.equal(result.rows[0].halfDayLeave, true);
});

test("uses the selected half-day leave period and retains extra duties", () => {
  const person = employee("001", { 1: ["V0.5", "บ1"], 2: "V0.5" });
  person.halfDayLeaves = { 1: "AM", 2: "PM" };
  const scans = [scan("001", "IN", "2026-10-01T12:00:00"), scan("001", "OUT", "2026-10-01T20:00:00"),
    scan("001", "IN", "2026-10-02T08:01:00"), scan("001", "OUT", "2026-10-02T12:00:00")];
  const result = Attendance.evaluateAttendance([person], scans, 9, 2026);
  assert.equal(result.rows[0].status, "onTime");
  assert.equal(result.rows[0].segments[0].start.getHours(), 12);
  assert.equal(result.rows[0].segments[0].end.getHours(), 20);
  assert.equal(result.rows[1].status, "late");
  assert.equal(result.rows[1].segments[0].end.getHours(), 12);
  person.halfDayLeaves[1] = "PM";
  const changed = Attendance.evaluateAttendance([person], scans, 9, 2026);
  assert.equal(changed.rows[0].segments.length, 2);
  assert.equal(changed.rows[0].segments[0].start.getHours(), 8);
});

test("handles sample combined duty codes as their defined time windows", () => {
  const result = Attendance.evaluateAttendance([employee("001", { 1: "ชiบi", 2: "ช09ช06", 3: "ช09บ1" })], [], 9, 2026);
  assert.deepEqual(result.rows.map((row) => row.segments.map((part) => [part.start.getHours(), part.end.getHours()])), [
    [[8, 0]], [[6, 16]], [[6, 20]]
  ]);
});

test("morning duties accept checkout from 16:00 through 02:00 the next day, inclusive", () => {
  for (const code of ["ช", "ชG", "ชS", "ชi"]) {
    for (const timestamp of ["2026-10-05T16:00:00", "2026-10-05T23:59:00", "2026-10-06T00:00:00", "2026-10-06T02:00:00"]) {
      const result = Attendance.evaluateAttendance([employee("001", { 5: code })], [
        scan("001", "IN", "2026-10-05T08:00:00"), scan("001", "OUT", timestamp)
      ], 9, 2026);
      assert.equal(result.rows[0].status, "onTime", `${code}: ${timestamp}`);
      assert.equal(result.rows[0].checkOut.date.getTime(), new Date(timestamp).getTime());
    }
    for (const timestamp of ["2026-10-05T15:59:59", "2026-10-06T02:00:01"]) {
      const result = Attendance.evaluateAttendance([employee("001", { 5: code })], [
        scan("001", "IN", "2026-10-05T08:00:00"), scan("001", "OUT", timestamp)
      ], 9, 2026);
      assert.equal(result.rows[0].status, "missingOut", `${code}: ${timestamp}`);
    }
  }
});

test("evening duties accept check-in from same-day midnight through 16:00, inclusive", () => {
  for (const code of ["บ", "บi"]) {
    for (const timestamp of ["2026-10-05T00:00:00", "2026-10-05T07:50:00", "2026-10-05T16:00:00"]) {
      const result = Attendance.evaluateAttendance([employee("001", { 5: code })], [
        scan("001", "IN", timestamp), scan("001", "OUT", "2026-10-06T00:10:00")
      ], 9, 2026);
      assert.equal(result.rows[0].status, "onTime", `${code}: ${timestamp}`);
      assert.equal(result.rows[0].checkIn.date.getTime(), new Date(timestamp).getTime());
    }
    for (const timestamp of ["2026-10-04T23:59:59", "2026-10-06T00:00:00"]) {
      const result = Attendance.evaluateAttendance([employee("001", { 5: code })], [
        scan("001", "IN", timestamp), scan("001", "OUT", "2026-10-06T00:10:00")
      ], 9, 2026);
      assert.equal(result.rows[0].status, "missingIn", `${code}: ${timestamp}`);
    }
  }
});

test("evening entry after 16:00 is late and preserves next night's entry", () => {
  for (const code of ["บ", "บi"]) {
    const result = Attendance.evaluateAttendance([employee("001", { 15: code, 16: "ด" })], [
      scan("001", "IN", "2026-11-15T16:04:00"),
      scan("001", "IN", "2026-11-15T23:55:00"),
      scan("001", "OUT", "2026-11-16T00:17:00")
    ], 10, 2026);
    assert.equal(result.rows[0].status, "late");
    assert.equal(result.rows[0].checkIn.date.getMinutes(), 4);
    assert.equal(result.rows[1].checkIn.date.getMinutes(), 55);
  }
});

test("extended scan windows cross month boundaries", () => {
  const result = Attendance.evaluateAttendance([employee("001", { 31: "ชS" })], [
    scan("001", "IN", "2026-10-31T08:00:00"), scan("001", "OUT", "2026-11-01T02:00:00")
  ], 9, 2026);
  assert.equal(result.rows[0].status, "onTime");
  assert.equal(result.rows[0].checkOut.date.getMonth(), 10);
});

test("selects the nearest eligible punch and does not reuse cross-day checkouts", () => {
  const result = Attendance.evaluateAttendance([
    employee("001", { 5: "ช", 6: "ชG" }), employee("002", { 5: "บ" })
  ], [
    scan("001", "IN", "2026-10-05T08:00:00"), scan("001", "IN", "2026-10-06T08:00:00"),
    scan("001", "OUT", "2026-10-06T01:00:00"),
    scan("002", "IN", "2026-10-05T07:50:00"), scan("002", "IN", "2026-10-05T15:59:00"),
    scan("002", "OUT", "2026-10-06T00:00:00")
  ], 9, 2026);
  assert.equal(result.byEmployee.get("001")[0].status, "onTime");
  assert.equal(result.byEmployee.get("001")[1].status, "missingOut");
  assert.equal(result.byEmployee.get("002")[0].checkIn.date.getHours(), 15);
  const morning = Attendance.evaluateAttendance([employee("003", { 5: "ช" })], [
    scan("003", "IN", "2026-10-05T08:00:00"), scan("003", "OUT", "2026-10-05T16:05:00"),
    scan("003", "OUT", "2026-10-06T01:00:00")
  ], 9, 2026);
  assert.equal(morning.rows[0].checkOut.date.getHours(), 16);
});

test("merged continuous duties use the first check-in window and final checkout window", () => {
  const result = Attendance.evaluateAttendance([employee("001", { 5: ["ช", "บ"] })], [
    scan("001", "IN", "2026-10-05T07:50:00"), scan("001", "OUT", "2026-10-06T03:00:00")
  ], 9, 2026);
  assert.equal(result.rows[0].segments.length, 1);
  assert.equal(result.rows[0].status, "onTime");
  const early = Attendance.evaluateAttendance([employee("001", { 5: ["ช", "บ"] })], [
    scan("001", "IN", "2026-10-05T00:00:00"), scan("001", "OUT", "2026-10-06T03:00:00")
  ], 9, 2026);
  assert.equal(early.rows[0].status, "missingIn");
});

const splitDutyPunches = () => [
  scan("001", "IN", "2026-10-04T23:50:00"),
  scan("001", "OUT", "2026-10-05T08:00:00"),
  scan("001", "IN", "2026-10-05T15:50:00"),
  scan("001", "OUT", "2026-10-06T00:10:00")
];

test("ดบ exposes independent night and evening rounds with four distinct punches", () => {
  const row = Attendance.evaluateAttendance([employee("001", { 5: "ดบ" })], splitDutyPunches(), 9, 2026).rows[0];
  assert.equal(row.status, "onTime");
  assert.deepEqual(row.segments.map((part) => [part.label, part.start.getHours(), part.end.getHours(), part.status]), [
    ["ด", 0, 8, "onTime"], ["บ", 16, 0, "onTime"]
  ]);
  assert.equal(new Set(row.segments.flatMap((part) => [part.checkIn, part.checkOut])).size, 4);
});

test("ดบ flags the specific round when any of the four required punches is absent", () => {
  for (let missing = 0; missing < 4; missing += 1) {
    const punches = splitDutyPunches().filter((_, index) => index !== missing);
    const row = Attendance.evaluateAttendance([employee("001", { 5: "ดบ" })], punches, 9, 2026).rows[0];
    const affected = missing < 2 ? 0 : 1;
    const status = missing % 2 === 0 ? "missingIn" : "missingOut";
    assert.equal(row.segments[affected].status, status, `missing punch ${missing}`);
    assert.equal(row.segments[1 - affected].status, "onTime", `unaffected round for missing punch ${missing}`);
    assert.equal(row.status, status);
  }
});

test("ดบ cannot pass with only the first entry and final exit", () => {
  const punches = splitDutyPunches();
  const row = Attendance.evaluateAttendance([employee("001", { 5: "ดบ" })], [punches[0], punches[3]], 9, 2026).rows[0];
  assert.deepEqual(row.segments.map((part) => part.status), ["missingOut", "missingIn"]);
  assert.equal(row.status, "missingIn");
});

test("ดบ evening round accepts a separate early entry without reusing the night entry", () => {
  const punches = splitDutyPunches();
  punches[2] = scan("001", "IN", "2026-10-05T08:05:00");
  const row = Attendance.evaluateAttendance([employee("001", { 5: "ดบ" })], punches, 9, 2026).rows[0];
  assert.equal(row.status, "onTime");
  assert.equal(row.segments[0].checkIn.date.getDate(), 4);
  assert.equal(row.segments[1].checkIn.date.getHours(), 8);
});

test("ดบ reports a late night entry even when the evening round is complete", () => {
  const punches = splitDutyPunches();
  punches[0] = scan("001", "IN", "2026-10-05T00:01:00");
  const row = Attendance.evaluateAttendance([employee("001", { 5: "ดบ" })], punches, 9, 2026).rows[0];
  assert.deepEqual(row.segments.map((part) => part.status), ["late", "onTime"]);
  assert.equal(row.status, "late");
});

test("บ1 and D accept their exact check-in and checkout window boundaries", () => {
  for (const [code, lastIn] of [["บ1", "16:00:00"], ["D", "08:00:00"]]) {
    for (const inTime of ["00:00:00", "07:50:00", lastIn]) {
      for (const outTime of ["2026-10-31T20:00:00", "2026-10-31T23:59:59", "2026-11-01T00:00:00"]) {
        const row = Attendance.evaluateAttendance([employee("001", { 31: code })], [
          scan("001", "IN", `2026-10-31T${inTime}`), scan("001", "OUT", outTime)
        ], 9, 2026).rows[0];
        assert.equal(row.status, "onTime", `${code}: ${inTime} / ${outTime}`);
      }
    }
  }
});

test("บ1 and D reject punches just outside their allowed time windows", () => {
  for (const [code, lateIn] of [["บ1", "2026-10-05T16:00:01"], ["D", "2026-10-05T08:00:01"]]) {
    for (const inTime of ["2026-10-04T23:59:59", lateIn]) {
      const row = Attendance.evaluateAttendance([employee("001", { 5: code })], [
        scan("001", "IN", inTime), scan("001", "OUT", "2026-10-05T20:00:00")
      ], 9, 2026).rows[0];
      assert.equal(row.status, "missingIn", `${code}: ${inTime}`);
    }
    for (const outTime of ["2026-10-05T19:59:59", "2026-10-06T00:00:01"]) {
      const row = Attendance.evaluateAttendance([employee("001", { 5: code })], [
        scan("001", "IN", "2026-10-05T07:50:00"), scan("001", "OUT", outTime)
      ], 9, 2026).rows[0];
      assert.equal(row.status, "missingOut", `${code}: ${outTime}`);
    }
  }
});

test("combined and merged duties retain the updated ช06 and บ1 checkout windows", () => {
  const result = Attendance.evaluateAttendance([
    employee("001", { 5: "ช09ช06" }), employee("002", { 5: "ช09บ1" }),
    employee("003", { 5: ["ช06", "บ1"] })
  ], [
    scan("001", "IN", "2026-10-05T05:55:00"), scan("001", "OUT", "2026-10-06T02:00:00"),
    scan("002", "IN", "2026-10-05T05:55:00"), scan("002", "OUT", "2026-10-05T08:00:00"),
    scan("002", "IN", "2026-10-05T15:50:00"), scan("002", "OUT", "2026-10-06T00:00:00"),
    scan("003", "IN", "2026-10-05T07:50:00"), scan("003", "OUT", "2026-10-05T23:59:00")
  ], 9, 2026);
  assert.ok(result.rows.every((row) => row.status === "onTime"));
  assert.equal(result.byEmployee.get("002")[0].segments.length, 1);
  const rejected = Attendance.evaluateAttendance([employee("003", { 5: ["ช06", "บ1"] })], [
    scan("003", "IN", "2026-10-05T07:50:00"), scan("003", "OUT", "2026-10-06T00:00:01")
  ], 9, 2026);
  assert.equal(rejected.rows[0].status, "missingOut");
});

test("ช09 accepts checkout from 08:00 through the final minute of its duty date and rejects midnight", () => {
  for (const [code, inTime] of [["ช09", "05:50:00"]]) {
    for (const outTime of ["2026-10-31T08:00:00", "2026-10-31T12:00:00", "2026-10-31T16:00:00", "2026-10-31T23:59:00", "2026-10-31T23:59:59.999"]) {
      const row = Attendance.evaluateAttendance([employee("001", { 31: code })], [
        scan("001", "IN", `2026-10-31T${inTime}`), scan("001", "OUT", outTime)
      ], 9, 2026).rows[0];
      assert.equal(row.status, "onTime", `${code}: ${outTime}`);
      assert.equal(row.checkOut.date.getTime(), new Date(outTime).getTime());
    }
    for (const outTime of ["2026-10-31T07:59:59.999", "2026-11-01T00:00:00", "2026-11-01T00:00:01", "2026-11-01T02:00:00"]) {
      const row = Attendance.evaluateAttendance([employee("001", { 31: code })], [
        scan("001", "IN", `2026-10-31T${inTime}`), scan("001", "OUT", outTime)
      ], 9, 2026).rows[0];
      assert.equal(row.status, "missingOut", `${code}: ${outTime}`);
    }
  }
});

test("ช09บ1 passes with one entry between 00:00 and 06:00 and one exit between 20:00 and midnight", () => {
  for (const inTime of ["00:00:00", "05:50:00", "06:00:00"]) {
    for (const outTime of ["2026-10-31T20:00:00", "2026-10-31T23:59:59", "2026-11-01T00:00:00"]) {
      const row = Attendance.evaluateAttendance([employee("001", { 31: "ช09บ1" })], [
        scan("001", "IN", `2026-10-31T${inTime}`), scan("001", "OUT", outTime)
      ], 9, 2026).rows[0];
      assert.equal(row.status, "onTime", `${inTime} / ${outTime}`);
      assert.equal(row.segments.length, 1);
      assert.equal(row.checkIn.date.getTime(), new Date(`2026-10-31T${inTime}`).getTime());
      assert.equal(row.checkOut.date.getTime(), new Date(outTime).getTime());
    }
  }
});

test("ช09บ1 rejects punches outside its windows and requires both entry and exit", () => {
  const person = employee("001", { 5: "ช09บ1" });
  const validIn = scan("001", "IN", "2026-10-05T06:00:00");
  const validOut = scan("001", "OUT", "2026-10-06T00:00:00");
  for (const inTime of ["2026-10-04T23:59:59", "2026-10-05T06:00:01", "2026-10-05T16:00:00"]) {
    const row = Attendance.evaluateAttendance([person], [scan("001", "IN", inTime), validOut], 9, 2026).rows[0];
    assert.equal(row.status, "missingIn", inTime);
  }
  for (const outTime of ["2026-10-05T08:00:00", "2026-10-05T19:59:59", "2026-10-06T00:00:01"]) {
    const row = Attendance.evaluateAttendance([person], [validIn, scan("001", "OUT", outTime)], 9, 2026).rows[0];
    assert.equal(row.status, "missingOut", outTime);
  }
  assert.equal(Attendance.evaluateAttendance([person], [validIn], 9, 2026).rows[0].status, "missingOut");
  assert.equal(Attendance.evaluateAttendance([person], [validOut], 9, 2026).rows[0].status, "missingIn");
});

test("ช06 accepts entry from midnight through 08:00 and exit from 16:00 through next-day 02:00", () => {
  for (const inTime of ["00:00:00", "07:50:00", "08:00:00"]) {
    for (const outTime of ["2026-10-31T16:00:00", "2026-11-01T00:00:00", "2026-11-01T02:00:00"]) {
      const row = Attendance.evaluateAttendance([employee("001", { 31: "ช06" })], [
        scan("001", "IN", `2026-10-31T${inTime}`), scan("001", "OUT", outTime)
      ], 9, 2026).rows[0];
      assert.equal(row.status, "onTime", `${inTime} / ${outTime}`);
      assert.equal(row.checkIn.date.getTime(), new Date(`2026-10-31T${inTime}`).getTime());
      assert.equal(row.checkOut.date.getTime(), new Date(outTime).getTime());
    }
  }
});

test("ช06 rejects entry before the duty date or after 08:00 and exit outside 16:00–02:00", () => {
  for (const inTime of ["2026-10-30T23:59:59", "2026-10-31T08:00:01"]) {
    const row = Attendance.evaluateAttendance([employee("001", { 31: "ช06" })], [
      scan("001", "IN", inTime), scan("001", "OUT", "2026-10-31T16:00:00")
    ], 9, 2026).rows[0];
    assert.equal(row.status, "missingIn", inTime);
  }
  for (const code of ["ช06", "ช09ช06"]) {
    for (const outTime of ["2026-10-31T08:00:00", "2026-10-31T15:59:59", "2026-11-01T02:00:01"]) {
      const row = Attendance.evaluateAttendance([employee("001", { 31: code })], [
        scan("001", "IN", "2026-10-31T05:50:00"), scan("001", "OUT", outTime)
      ], 9, 2026).rows[0];
      assert.equal(row.status, "missingOut", `${code}: ${outTime}`);
    }
  }
});

test("ช09 matches the reported 05:41 entry and 20:12 exit within a multi-day scan report", () => {
  const rows = [
    ["DMY", "", "STATUS", "SAP ID"],
    [244623, (5 * 60 + 58) / 1440, "In", "001"],
    [244623, (16 * 60 + 10) / 1440, "Out", "001"],
    [244624, (5 * 60 + 41) / 1440, "In", "001"],
    [244624, (20 * 60 + 12) / 1440, "Out", "001"],
    [244625, (6 * 60 + 8) / 1440, "In", "001"],
    [244625, (15 * 60 + 1) / 1440, "Out", "001"]
  ];
  const scans = Attendance.parseScans(rows);
  const result = Attendance.evaluateAttendance([employee("001", { 1: "ช", 2: "ช09" })], scans, 9, 2026);
  const row = result.rows.find((item) => item.day === 2);
  assert.equal(row.status, "onTime");
  assert.equal(row.checkIn.date.getHours(), 5);
  assert.equal(row.checkIn.date.getMinutes(), 41);
  assert.equal(row.checkOut.date.getHours(), 20);
  assert.equal(row.checkOut.date.getMinutes(), 12);
});
