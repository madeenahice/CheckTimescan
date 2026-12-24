(function () {
  "use strict";

  const MONTHS = [
    "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
    "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"
  ];
  const STATUS_CLASSES = {
    onTime: "status-on-time",
    late: "status-late",
    missingIn: "status-missing-in",
    missingOut: "status-missing-out",
    unknownShift: "status-missing-out"
  };
  const STATUS_FILTERS = ["all", "onTime", "late", "missingIn", "missingOut", "unknownShift"];
  const state = { employees: [], scans: [], results: [], selectedStatus: "all", month: null, year: null, leaveSelections: new Map() };

  const elements = {
    links: document.getElementById("roster-links"),
    scanLinks: document.getElementById("scan-links"),
    rememberScans: document.getElementById("remember-scans"),
    remember: document.getElementById("remember-links"),
    client: document.getElementById("google-client"),
    rosterFile: document.getElementById("roster-file"),
    scanFile: document.getElementById("scan-file"),
    month: document.getElementById("month"),
    year: document.getElementById("year"),
    employee: document.getElementById("employee"),
    process: document.getElementById("process-button"),
    message: document.getElementById("message"),
    resultsSection: document.getElementById("results-section"),
    resultPeriod: document.getElementById("result-period"),
    summary: document.getElementById("summary"),
    filters: document.getElementById("status-filters"),
    resultsBody: document.getElementById("results-body"),
    emptyResults: document.getElementById("empty-results"),
    resultCount: document.getElementById("result-count"),
    exportCsv: document.getElementById("export-csv"),
    exportExcel: document.getElementById("export-excel")
  };

  function setMessage(text, kind) {
    elements.message.className = `mt-3 alert alert-${kind}`;
    elements.message.textContent = text;
  }

  function readSpreadsheet(file, label) {
    if (!file) return Promise.reject(new Error(`กรุณาเลือก${label}`));
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error(`อ่าน${label}ไม่สำเร็จ`));
      reader.onload = () => {
        try {
          const isCsv = file.name.toLowerCase().endsWith(".csv");
          const workbook = XLSX.read(reader.result, {
            type: isCsv ? "string" : "array",
            cellDates: false,
            raw: isCsv
          });
          if (!workbook.SheetNames.length) throw new Error(`${label}ไม่มีแผ่นงาน`);
          resolve(workbook.SheetNames.map((name) => ({
            name,
            rows: XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: "", raw: !isCsv })
          })));
        } catch (error) {
          reject(new Error(`เปิด${label}ไม่สำเร็จ: ${error.message}`));
        }
      };
      if (file.name.toLowerCase().endsWith(".csv")) reader.readAsText(file, "UTF-8");
      else reader.readAsArrayBuffer(file);
    });
  }

  function setEmployeeOptions() {
    const selected = elements.employee.value;
    elements.employee.replaceChildren(new Option("เลือกทั้งหมด", ""));
    state.employees.forEach((employee) => {
      elements.employee.add(new Option(`${employee.id} - ${employee.name}`, employee.id));
    });
    elements.employee.disabled = false;
    if (state.employees.some((employee) => employee.id === selected)) elements.employee.value = selected;
  }

  function formatDate(date) {
    return new Intl.DateTimeFormat("th-TH", { day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
  }

  function formatTime(punch) {
    if (!punch) return "—";
    return new Intl.DateTimeFormat("th-TH", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .format(punch.date);
  }

  function formatShiftTime(punch, shiftDate) {
    if (!punch) return "—";
    const time = formatTime(punch);
    const punchDay = new Date(punch.date.getFullYear(), punch.date.getMonth(), punch.date.getDate());
    const dutyDay = new Date(shiftDate.getFullYear(), shiftDate.getMonth(), shiftDate.getDate());
    const dayOffset = Math.round((punchDay - dutyDay) / 86400000);
    if (dayOffset === -1) return `${time} (วันก่อน)`;
    if (dayOffset === 1) return `${time} (วันถัดไป)`;
    return time;
  }

  function visibleRows() {
    const employeeId = elements.employee.value;
    return state.results.filter((row) =>
      (!employeeId || row.id === employeeId) &&
      (state.selectedStatus === "all" || row.status === state.selectedStatus)
    );
  }

  function renderSummary(rows) {
    const counts = STATUS_FILTERS.slice(1).map((key) => ({
      label: Attendance.STATUS_LABELS[key],
      count: rows.filter((row) => row.status === key).length,
      key
    }));
    const cards = [{ label: "เวรที่ต้องตรวจ", count: rows.length, key: "all" }, ...counts];
    elements.summary.replaceChildren();
    cards.forEach(({ label, count, key }) => {
      const column = document.createElement("div");
      column.className = "col-6 col-lg";
      const card = document.createElement("div");
      card.className = "summary-card";
      const title = document.createElement("div");
      title.className = "summary-label";
      title.textContent = label;
      const value = document.createElement("div");
      value.className = "summary-value";
      value.textContent = String(count);
      if (key !== "all") value.classList.add(`text-${key === "onTime" ? "success" : key === "late" ? "warning" : "danger"}`);
      card.append(title, value);
      column.append(card);
      elements.summary.append(column);
    });
  }

  function renderFilters(rows) {
    elements.filters.replaceChildren();
    STATUS_FILTERS.forEach((key) => {
      const count = key === "all" ? rows.length : rows.filter((row) => row.status === key).length;
      const button = document.createElement("button");
      button.type = "button";
      button.className = `nav-link${state.selectedStatus === key ? " active" : ""}`;
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", String(state.selectedStatus === key));
      button.textContent = `${Attendance.STATUS_LABELS[key]} (${count})`;
      button.addEventListener("click", () => {
        state.selectedStatus = key;
        renderResults();
      });
      elements.filters.append(button);
    });
  }

  function renderTable(rows) {
    const fragment = document.createDocumentFragment();
    rows.forEach((row) => {
      const tr = document.createElement("tr");
      const values = [
        formatDate(row.date), row.id, row.name, row.code,
        formatShiftTime(row.checkIn, row.date), formatShiftTime(row.checkOut, row.date)
      ];
      values.forEach((value, column) => {
        const td = document.createElement("td");
        td.textContent = value;
        if ((column === 4 || column === 5) && row.segments.length > 1) {
          td.textContent = "";
          row.segments.forEach((segment, index) => {
            const line = document.createElement("div");
            line.className = "shift-round";
            const punch = column === 4 ? segment.checkIn : segment.checkOut;
            line.textContent = `${roundLabel(segment, index)}: ${formatShiftTime(punch, row.date)}`;
            td.append(line);
          });
        }
        if (column === 3 && row.halfDayLeave) {
          const select = document.createElement("select");
          select.className = "form-select form-select-sm mt-1";
          select.setAttribute("aria-label", `ช่วงลาครึ่งวัน ${row.name} ${formatDate(row.date)}`);
          select.add(new Option("เลือกช่วงลา V0.5", ""));
          select.add(new Option("ลาเช้า · ทำงาน 12:00–16:00", "AM"));
          select.add(new Option("ลาบ่าย · ทำงาน 08:00–12:00", "PM"));
          select.value = row.leavePeriod || "";
          select.addEventListener("change", () => {
            const employee = state.employees.find((item) => item.id === row.id);
            employee.halfDayLeaves = employee.halfDayLeaves || {};
            employee.halfDayLeaves[row.day] = select.value;
            state.leaveSelections.set(`${state.year}-${state.month}-${row.id}-${row.day}`, select.value);
            state.results = Attendance.evaluateAttendance(state.employees, state.scans, state.month, state.year).rows;
            renderResults();
            showImportMessage();
          });
          td.append(select);
        }
        tr.append(td);
      });
      const statusCell = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = `status-badge ${STATUS_CLASSES[row.status]}`;
      badge.textContent = Attendance.STATUS_LABELS[row.status];
      statusCell.append(badge);
      if (row.segments.length > 1) {
        row.segments.forEach((segment, index) => {
          const line = document.createElement("div");
          line.className = "shift-round small";
          line.textContent = `${roundLabel(segment, index)}: ${Attendance.STATUS_LABELS[segment.status]}`;
          statusCell.append(line);
        });
      }
      tr.append(statusCell);
      fragment.append(tr);
    });
    elements.resultsBody.replaceChildren(fragment);
    elements.emptyResults.classList.toggle("d-none", rows.length !== 0);
    elements.resultCount.textContent = `แสดง ${rows.length.toLocaleString("th-TH")} รายการ`;
  }

  function renderResults() {
    const allRows = state.results.filter((row) => !elements.employee.value || row.id === elements.employee.value);
    renderSummary(allRows);
    renderFilters(allRows);
    renderTable(visibleRows());
    elements.resultsSection.classList.remove("d-none");
  }

  function roundLabel(segment, index) {
    return `รอบ ${index + 1} (${segment.label || segment.code})`;
  }

  function exportPunches(row, key) {
    const format = (punch) => punch ? `${formatDate(punch.date)} ${formatTime(punch)}` : "";
    if (row.segments.length <= 1) return format(row[key]);
    return row.segments.map((segment, index) => `${roundLabel(segment, index)}: ${format(segment[key]) || "ไม่มี"}`).join(" | ");
  }

  function statusDetail(row) {
    if (row.unknownCodes) return `ยังไม่กำหนดเวลาเวรสำหรับรหัส: ${row.unknownCodes.join(", ")}`;
    const leaveDetail = row.halfDayLeave ? `${row.leavePeriod === "AM" ? "ลาเช้า (ทำงาน 12:00–16:00)" : "ลาบ่าย (ทำงาน 08:00–12:00)"}; ` : "";
    return leaveDetail + row.segments.map((segment, index) => {
      const inText = segment.checkIn ? formatShiftTime(segment.checkIn, row.date) : "ไม่มี";
      const outText = segment.checkOut ? formatShiftTime(segment.checkOut, row.date) : "ไม่มี";
      return `${roundLabel(segment, index)}: เข้า ${inText}, ออก ${outText}, ${Attendance.STATUS_LABELS[segment.status]}`;
    }).join(" | ");
  }

  function exportRows() {
    return visibleRows().map((row) => ({
      วันที่: formatDate(row.date),
      "รหัสพนักงาน": row.id,
      "ชื่อ-สกุล": row.name,
      "รหัสเวร": row.code,
      "เวลาเข้า": exportPunches(row, "checkIn"),
      "เวลาออก": exportPunches(row, "checkOut"),
      สถานะ: Attendance.STATUS_LABELS[row.status],
      รายละเอียดแต่ละช่วงเวร: statusDetail(row)
    }));
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportCsv() {
    const data = exportRows();
    if (!data.length) {
      setMessage("ไม่มีรายการที่ตรงกับตัวกรองสำหรับส่งออก", "warning");
      return;
    }
    const headers = Object.keys(data[0]);
    const escape = (value) => `"${String(value).replace(/"/g, '""')}"`;
    const csv = [headers.map(escape).join(","), ...data.map((row) => headers.map((key) => escape(row[key])).join(","))]
      .join("\r\n");
    downloadBlob(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }), "attendance-report.csv");
  }

  function exportExcel() {
    const data = exportRows();
    if (!data.length) {
      setMessage("ไม่มีรายการที่ตรงกับตัวกรองสำหรับส่งออก", "warning");
      return;
    }
    const worksheet = XLSX.utils.json_to_sheet(data);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "ผลตรวจสอบ");
    XLSX.writeFile(workbook, "attendance-report.xlsx");
  }

  function bindLinkStorage(input, remember, storageKey) {
    try {
      input.value = localStorage.getItem(storageKey) || "";
      remember.checked = Boolean(input.value);
    } catch { /* Storage is optional. */ }
    function saveLinks() {
      try {
        if (remember.checked) localStorage.setItem(storageKey, input.value);
        else localStorage.removeItem(storageKey);
      } catch {
        setMessage("เบราว์เซอร์ไม่อนุญาตให้บันทึกหรือลบลิงก์", "warning");
      }
    }
    remember.addEventListener("change", saveLinks);
    input.addEventListener("input", () => {
      if (remember.checked) saveLinks();
    });
  }

  function spreadsheetIds(value, label) {
    const ids = new Set();
    value.split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return;
      const match = line.trim().match(/^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]+)(?:[/?#]|$)/);
      if (!match || match[1] === "e") throw new Error(`ลิงก์${label} บรรทัดที่ ${i + 1} ไม่ถูกต้อง กรุณาคัดลอก URL จากหน้า Google Sheets`);
      ids.add(match[1]);
    });
    return [...ids];
  }

  function signIn(client) {
    return new Promise((resolve, reject) => {
      const fail = () => reject(new Error("เข้าสู่ระบบ Google ไม่สำเร็จ ตรวจสอบ Client ID และอนุญาตหน้าต่างป๊อปอัป"));
      if (!window.google?.accounts?.oauth2) return fail();
      google.accounts.oauth2.initTokenClient({
        client_id: client,
        scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
        include_granted_scopes: false,
        callback: result => result.access_token ? resolve(result.access_token) : fail(),
        error_callback: fail
      }).requestAccessToken();
    });
  }

  async function googleWorkbook(id, index, token, label) {
    const name = `${label} Google Sheets #${index + 1}`;
    const options = { credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" };
    async function request(url) {
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(60000) });
      if (!response.ok) throw new Error(String(response.status));
      return response;
    }
    try {
      if (token) {
        options.headers = { Authorization: "Bearer " + token };
        const base = "https://sheets.googleapis.com/v4/spreadsheets/" + id;
        const meta = await (await request(base + "?fields=sheets(properties(title,sheetType))")).json();
        const titles = meta.sheets.filter(s => s.properties.sheetType === "GRID").map(s => s.properties.title);
        const sheets = [];
        for (let i = 0; i < titles.length; i += 10) {
          const batch = titles.slice(i, i + 10);
          const query = batch.map(title => "ranges=" + encodeURIComponent("'" + title.replaceAll("'", "''") + "'")).join("&");
          const data = await (await request(base + "/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&" + query)).json();
          batch.forEach((title, j) => sheets.push({ name: title, rows: data.valueRanges[j].values || [] }));
        }
        return { name, sheets };
      }
      const response = await request(`https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`);
      const blob = await response.blob();
      if (await blob.slice(0, 2).text() !== "PK") throw new Error();
      return { name, sheets: await readSpreadsheet(new File([blob], name + ".xlsx"), name) };
    } catch (error) {
      const status = /^\d{3}$/.test(error.message) ? " (HTTP " + error.message + ")" : "";
      const hint = token ? "ตรวจสอบสิทธิ์บัญชีและการเปิดใช้ Google Sheets API" : "ลองเข้าสู่ระบบด้วย Client ID ขององค์กร หรืออัปโหลดไฟล์ Excel";
      throw new Error(`อ่าน ${name} ไม่สำเร็จ${status} ตรวจสอบลิงก์และเครือข่าย ${hint}`);
    }
  }

  async function processFiles() {
    elements.process.disabled = true;
    elements.resultsSection.classList.add("d-none");
    try {
      const rosterFiles = Array.from(elements.rosterFile.files);
      const ids = spreadsheetIds(elements.links.value, "ตารางเวร");
      const scanIds = spreadsheetIds(elements.scanLinks.value, "Time Scan");
      if (!rosterFiles.length && !ids.length) throw new Error("ยังไม่มีตารางเวร กรุณาวางลิงก์ในช่องลิงก์ตารางเวร Google Sheets หรือเลือกไฟล์ตารางเวร");
      const scan = elements.scanFile.files[0];
      if (!scan && !scanIds.length) throw new Error("กรุณาเลือกไฟล์ Time Scan หรือวางลิงก์ Google Sheets");
      const month = Number(elements.month.value);
      const inputYear = Number(elements.year.value);
      const client = elements.client.value.trim();
      setMessage("กำลังอ่านข้อมูล…", "info");
      const token = (ids.length || scanIds.length) && client ? await signIn(client) : null;
      const [rosterData, scanGroups] = await Promise.all([
        Promise.all([
          ...rosterFiles.map(async (file) => ({ name: file.name, sheets: await readSpreadsheet(file, `ไฟล์ตารางเวร ${file.name}`) })),
          ...ids.map((id, index) => googleWorkbook(id, index, token, "ตารางเวร"))
        ]),
        Promise.all([
          ...(scan ? [readSpreadsheet(scan, "ไฟล์ Time Scan")] : []),
          ...scanIds.map(async (id, index) => {
            const book = await googleWorkbook(id, index, token, "Time Scan");
            return book.sheets.map(sheet => ({ ...sheet, name: book.name + " / " + sheet.name }));
          })
        ])
      ]);
      const year = inputYear >= 2400 ? inputYear - 543 : inputYear;
      if (!Number.isInteger(month) || month < 0 || month > 11 || !Number.isInteger(year) || year < 1900 || year > 2457) {
        throw new Error("กรุณาระบุเดือนและปีให้ถูกต้อง");
      }
      const roster = Attendance.parseRosterFiles(rosterData, month, year);
      const scanData = Attendance.parseScanSheets(scanGroups.flat());
      const imported = new Set(scanData.sheetNames);
      scanIds.forEach((id, index) => {
        const group = scanGroups[index + (scan ? 1 : 0)];
        if (!group.some(sheet => imported.has(sheet.name))) {
          throw new Error(`Time Scan Google Sheets #${index + 1} ไม่พบรายการสแกนที่มี DMY, STATUS และ SAP ID`);
        }
      });
      state.employees = roster.employees;
      state.scans = scanData.scans;
      state.month = month;
      state.year = year;
      state.employees.forEach((employee) => {
        employee.halfDayLeaves = {};
        Object.keys(employee.shifts).forEach((day) => {
          const selected = state.leaveSelections.get(`${year}-${month}-${employee.id}-${day}`);
          if (selected) employee.halfDayLeaves[day] = selected;
        });
      });
      const result = Attendance.evaluateAttendance(state.employees, state.scans, month, year);
      state.results = result.rows;
      state.selectedStatus = "all";
      setEmployeeOptions();
      elements.resultPeriod.textContent = `${MONTHS[month]} ${year + 543}`;
      renderResults();
      state.importInfo = { roster, scanData };
      showImportMessage();
    } catch (error) {
      setMessage(error.message || "เกิดข้อผิดพลาดขณะประมวลผลไฟล์", "danger");
    } finally {
      elements.process.disabled = false;
    }
  }

  function showImportMessage() {
      const { roster, scanData } = state.importInfo;
      const periodScans = state.scans.filter((scan) => scan.date.getMonth() === state.month && scan.date.getFullYear() === state.year);
      const bounds = state.scans.reduce((range, scan) => [Math.min(range[0], scan.date.getTime()), Math.max(range[1], scan.date.getTime())], [Infinity, -Infinity]);
      const firstScan = new Date(bounds[0]);
      const lastScan = new Date(bounds[1]);
      const coverage = periodScans.length ? "" : ` อ่าน Time Scan ได้ แต่ไม่มีรายการในเดือน${MONTHS[state.month]} ${state.year + 543} กรุณาตรวจเดือนและปีที่เลือก`;
      const unknownCodes = [...new Set(state.results.flatMap((row) => row.unknownCodes || []))];
      const codeWarning = unknownCodes.length ? ` รหัสที่ต้องตรวจสอบเวลาเวร: ${unknownCodes.join(", ")}${unknownCodes.includes("V0.5") ? " (เลือกลาเช้าหรือลาบ่ายที่แถวผลตรวจสอบ)" : ""}` : "";
      setMessage(
        `อ่านตารางเวร ${roster.sources.join("; ")}: พนักงาน ${state.employees.length.toLocaleString("th-TH")} คน และ Time Scan ${scanData.sheetNames.length} ชีต รวม ${state.scans.length.toLocaleString("th-TH")} รายการ (ช่วง ${formatDate(firstScan)}–${formatDate(lastScan)})${coverage}${codeWarning}${roster.warnings.length ? ` ${roster.warnings.join("; ")}` : ""} — วันที่ไม่มีข้อมูลสแกนอาจขึ้นสถานะไม่สแกนเข้า/ออก`,
        periodScans.length && !unknownCodes.length && !roster.warnings.length ? "success" : "warning"
      );
  }

  function initialize() {
    const sourceStatus = document.getElementById("source-status");
    function showSources() {
      const describe = (input, file) => {
        const count = input.value.split(/\r?\n/).filter(line => line.trim()).length;
        return [count && `${count} ลิงก์`, file.files.length && `${file.files.length} ไฟล์`].filter(Boolean).join(" + ") || "ยังไม่ได้ระบุ";
      };
      sourceStatus.textContent = `ใช้ลิงก์แทนไฟล์ได้ · ตารางเวร ${describe(elements.links, elements.rosterFile)} · Time Scan ${describe(elements.scanLinks, elements.scanFile)}`;
    }
    bindLinkStorage(elements.links, elements.remember, "timescan.rosterLinks");
    bindLinkStorage(elements.scanLinks, elements.rememberScans, "timescan.scanLinks");
    [elements.links, elements.scanLinks].forEach(input => input.addEventListener("input", showSources));
    [elements.rosterFile, elements.scanFile].forEach(input => input.addEventListener("change", showSources));
    showSources();
    elements.client.addEventListener("input", () => {
      if (!elements.client.value.trim() || document.getElementById("google-identity")) return;
      const script = document.createElement("script");
      script.id = "google-identity";
      script.src = "https://accounts.google.com/gsi/client";
      script.onerror = () => script.remove();
      document.head.append(script);
    });
    MONTHS.forEach((name, index) => elements.month.add(new Option(name, String(index))));
    const now = new Date();
    elements.month.value = String(now.getMonth());
    elements.year.value = String(now.getFullYear() + 543);
    elements.process.addEventListener("click", processFiles);
    elements.employee.addEventListener("change", () => {
      if (state.results.length) renderResults();
    });
    elements.exportCsv.addEventListener("click", exportCsv);
    elements.exportExcel.addEventListener("click", exportExcel);
  }

  initialize();
})();
