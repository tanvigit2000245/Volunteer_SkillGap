import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { getDeploymentPlanById } from "./planner.service.js";
import { releaseExpiredAssignments } from "./location.service.js";

const DAY_IN_MS = 24 * 60 * 60 * 1000;

const getAssignmentReleaseLabel = (assignment) => {
  if (assignment.displayStatus !== "ENGAGED" || !assignment.expiresAt) return "";

  const expiresAt = new Date(assignment.expiresAt);
  if (Number.isNaN(expiresAt.getTime())) return "Release date unavailable";

  const daysRemaining = Math.max(0, Math.ceil((expiresAt.getTime() - Date.now()) / DAY_IN_MS));
  const dayLabel = daysRemaining === 1 ? "day" : "days";
  return `Free in ${daysRemaining} ${dayLabel} (${expiresAt.toLocaleString()})`;
};

/**
 * Build aggregated deployment sheet data grouped by service location
 */
export const getDeploymentSheetData = async (runId) => {
  await releaseExpiredAssignments();
  const plan = await getDeploymentPlanById(runId);
  const { run, assignments, skillGaps } = plan;

  // Group assignments and gaps by location
  const locationMap = new Map();

  for (const loc of run.locations) {
    locationMap.set(loc._id.toString(), {
      locationId: loc._id,
      name: loc.name,
      address: loc.address || "N/A",
      city: loc.city || "N/A",
      date: loc.date,
      shiftStart: loc.shiftStart,
      shiftEnd: loc.shiftEnd,
      assignments: [],
      skillGaps: [],
    });
  }

  for (const a of assignments) {
    const locId = (a.location?._id || a.location).toString();
    if (!locationMap.has(locId)) {
      locationMap.set(locId, {
        locationId: locId,
        name: a.location?.name || "Unknown Location",
        assignments: [],
        skillGaps: [],
      });
    }

    locationMap.get(locId).assignments.push({
      assignmentId: a._id,
      task: a.task,
      volunteerId: a.volunteer?._id,
      volunteerName: a.volunteer?.user?.fullName || "Unassigned",
      volunteerEmail: a.volunteer?.user?.email || "N/A",
      volunteerPhone: a.volunteer?.phone || "N/A",
      matchScore: a.matchScore,
      durationDays: a.durationDays,
      startTime: a.startTime,
      endTime: a.endTime,
      assignedAt: a.assignedAt,
      expiresAt: a.expiresAt,
      coordinatorName: a.coordinator?.fullName || "N/A",
      isManualOverride: a.isManualOverride,
      overriddenBy: a.overriddenBy?.fullName || null,
      overrideReason: a.overrideReason || null,
      warnings: a.warnings || [],
      status: a.status,
      displayStatus: ["PROPOSED", "CONFIRMED"].includes(a.status) ? "ENGAGED" : a.status,
    });
  }

  for (const g of skillGaps) {
    const locId = (g.location?._id || g.location).toString();
    if (locationMap.has(locId)) {
      locationMap.get(locId).skillGaps.push({
        gapId: g._id,
        task: g.task,
        requiredSkill: g.requiredSkill,
        requiredLanguage: g.requiredLanguage,
        required: g.required,
        assigned: g.assigned,
        shortage: g.shortage,
        reasonCodes: g.explanation?.reasonCodes || [],
        description: g.explanation?.description || "Unresolved constraint",
      });
    }
  }

  return {
    run: {
      id: run._id,
      title: run.title,
      targetDate: run.targetDate,
      status: run.status,
      summary: run.summary,
      createdBy: run.createdBy?.fullName,
      confirmedBy: run.confirmedBy?.fullName,
    },
    locations: Array.from(locationMap.values()),
    totalAssignments: assignments.length,
    activeAssignments: assignments.filter((assignment) =>
      ["PROPOSED", "CONFIRMED"].includes(assignment.status)
    ).length,
    totalGaps: skillGaps.length,
    totalShortage: skillGaps.reduce(
      (total, gap) => total + Math.max(0, Number(gap.shortage) || 0),
      0
    ),
    totalOverrides: assignments.filter(
      (assignment) =>
        assignment.isManualOverride || (assignment.warnings || []).length > 0
    ).length,
  };
};

const COLORS = {
  navy: "FF14243A",
  blue: "FF315A8C",
  paleBlue: "FFEAF1F8",
  teal: "FF0F766E",
  paleTeal: "FFE6F4F1",
  red: "FFB42318",
  paleRed: "FFFEF0EF",
  amber: "FF9A6700",
  paleAmber: "FFFFF5D6",
  slate: "FF475467",
  paleSlate: "FFF2F4F7",
  white: "FFFFFFFF",
  border: "FFD0D5DD",
};

const excelDate = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const styleReportHeading = (sheet, title, subtitle, columnCount) => {
  sheet.mergeCells(1, 1, 1, columnCount);
  sheet.mergeCells(2, 1, 2, columnCount);
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = title;
  titleCell.font = { name: "Aptos Display", size: 18, bold: true, color: { argb: COLORS.white } };
  titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: COLORS.navy } };
  titleCell.alignment = { vertical: "middle" };
  const subtitleCell = sheet.getCell(2, 1);
  subtitleCell.value = subtitle;
  subtitleCell.font = { name: "Aptos", size: 10, color: { argb: COLORS.slate } };
  subtitleCell.alignment = { vertical: "middle" };
  sheet.getRow(1).height = 32;
  sheet.getRow(2).height = 22;
};

const styleTableHeader = (row) => {
  row.height = 30;
  row.eachCell((cell) => {
    cell.font = { name: "Aptos", size: 10, bold: true, color: { argb: COLORS.white } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: COLORS.blue } };
    cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    cell.border = { bottom: { style: "medium", color: { argb: COLORS.navy } } };
  });
};

const styleTableRows = (sheet, firstRow) => {
  for (let rowNumber = firstRow; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    row.height = 30;
    row.eachCell((cell) => {
      cell.font = { name: "Aptos", size: 10, color: { argb: COLORS.navy } };
      cell.alignment = { vertical: "top", wrapText: true };
      cell.border = { bottom: { style: "hair", color: { argb: COLORS.border } } };
      if (rowNumber % 2 === 0) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } };
      }
    });
  }
};

/**
 * Generate Excel Deployment Sheet workbook
 */
export const createExcelDeploymentWorkbook = (sheetData) => {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Volunteer Skill-Gap Deployment Planner";
  workbook.subject = "Volunteer deployment roster and skill-gap report";
  workbook.title = sheetData.run.title || "Volunteer Deployment Report";
  workbook.company = "Volunteer Skill-Gap";
  workbook.created = new Date();
  workbook.modified = new Date();
  workbook.views = [{ activeTab: 0 }];

  const targetDate = excelDate(sheetData.run.targetDate);
  const summarySheet = workbook.addWorksheet("Executive Summary", {
    properties: { tabColor: COLORS.navy },
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 1 },
  });
  summarySheet.columns = [
    { width: 28 },
    { width: 24 },
    { width: 18 },
    { width: 22 },
    { width: 18 },
    { width: 18 },
    { width: 18 },
  ];
  styleReportHeading(
    summarySheet,
    "VOLUNTEER DEPLOYMENT REPORT",
    sheetData.run.title || "Deployment plan",
    7
  );
  summarySheet.getCell("A4").value = "Plan status";
  summarySheet.getCell("B4").value = sheetData.run.status || "N/A";
  summarySheet.getCell("D4").value = "Target date";
  summarySheet.getCell("E4").value = targetDate;
  summarySheet.getCell("E4").numFmt = "dd mmm yyyy";
  summarySheet.getCell("A5").value = "Prepared by";
  summarySheet.getCell("B5").value = sheetData.run.createdBy || "N/A";
  summarySheet.getCell("D5").value = "Confirmed by";
  summarySheet.getCell("E5").value = sheetData.run.confirmedBy || "N/A";
  for (const address of ["A4", "D4", "A5", "D5"]) {
    summarySheet.getCell(address).font = { name: "Aptos", size: 10, bold: true, color: { argb: COLORS.slate } };
  }
  for (const address of ["B4", "E4", "B5", "E5"]) {
    summarySheet.getCell(address).font = { name: "Aptos", size: 11, bold: true, color: { argb: COLORS.navy } };
  }

  const metricHeaders = [
    "Locations",
    "Headcount target",
    "Active assignments",
    "Open skill gaps",
    "Volunteers short",
  ];
  const metricValues = [
    sheetData.locations.length,
    sheetData.run.summary?.totalRequiredHeadcount || 0,
    sheetData.activeAssignments,
    sheetData.totalGaps,
    sheetData.totalShortage,
  ];
  metricHeaders.forEach((header, index) => {
    const headerCell = summarySheet.getCell(8, index + 1);
    const valueCell = summarySheet.getCell(9, index + 1);
    headerCell.value = header;
    headerCell.font = { name: "Aptos", size: 9, bold: true, color: { argb: COLORS.slate } };
    headerCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: COLORS.paleBlue } };
    headerCell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    valueCell.value = metricValues[index];
    valueCell.font = { name: "Aptos Display", size: 18, bold: true, color: { argb: index === 3 || index === 4 ? COLORS.red : COLORS.navy } };
    valueCell.alignment = { horizontal: "center", vertical: "middle" };
    valueCell.border = { bottom: { style: "medium", color: { argb: COLORS.border } } };
  });
  summarySheet.getRow(8).height = 30;
  summarySheet.getRow(9).height = 36;

  summarySheet.mergeCells("A12:G12");
  summarySheet.getCell("A12").value = "LOCATION OVERVIEW";
  summarySheet.getCell("A12").font = { name: "Aptos", size: 11, bold: true, color: { argb: COLORS.white } };
  summarySheet.getCell("A12").fill = { type: "pattern", pattern: "solid", fgColor: { argb: COLORS.navy } };
  const overviewColumns = [
    "Location",
    "City",
    "Date",
    "Shift",
    "Active volunteers",
    "Open gaps",
    "Shortage",
  ];
  summarySheet.addRow(overviewColumns);
  styleTableHeader(summarySheet.getRow(13));
  for (const location of sheetData.locations) {
    const activeCount = location.assignments.filter((assignment) =>
      ["PROPOSED", "CONFIRMED"].includes(assignment.status)
    ).length;
    summarySheet.addRow([
      location.name,
      location.city || "N/A",
      excelDate(location.date),
      `${location.shiftStart || "N/A"} - ${location.shiftEnd || "N/A"}`,
      activeCount,
      location.skillGaps.length,
      location.skillGaps.reduce((total, gap) => total + (Number(gap.shortage) || 0), 0),
    ]);
  }
  for (let row = 14; row <= summarySheet.rowCount; row += 1) {
    summarySheet.getCell(row, 3).numFmt = "dd mmm yyyy";
  }
  styleTableRows(summarySheet, 14);
  summarySheet.views = [{ state: "frozen", ySplit: 13 }];
  summarySheet.autoFilter = { from: "A13", to: `G${summarySheet.rowCount}` };

  const prepareDetailSheet = (name, title, subtitle, columns, widths) => {
    const sheet = workbook.addWorksheet(name, {
      properties: { tabColor: name === "Volunteer Roster" ? COLORS.teal : COLORS.red },
      pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
      headerFooter: {
        oddFooter: "&LVolunteer Skill-Gap Deployment Report&CPage &P of &N&RConfidential",
      },
    });
    sheet.columns = columns.map((column, index) => ({
      header: column,
      key: `column${index}`,
      width: widths[index],
    }));
    styleReportHeading(sheet, title, subtitle, columns.length);
    sheet.addRow(columns);
    styleTableHeader(sheet.getRow(3));
    sheet.views = [{ state: "frozen", ySplit: 3 }];
    return sheet;
  };

  // Tab 1: Deployment Roster
  const rosterSheet = prepareDetailSheet(
    "Volunteer Roster",
    "VOLUNTEER DEPLOYMENT ROSTER",
    `${sheetData.run.title || "Deployment plan"} | Status: ${sheetData.run.status || "N/A"}`,
    ["Location", "City", "Date", "Assignment", "Volunteer", "Phone", "Email", "Work window", "Status", "Match", "Override / Notes"],
    [24, 16, 14, 24, 22, 16, 28, 24, 14, 11, 42]
  );
  for (const loc of sheetData.locations) {
    for (const a of loc.assignments) {
      const releaseLabel = getAssignmentReleaseLabel(a);
      const notes = [
        ...(a.warnings || []),
        a.overrideReason ? `Override reason: ${a.overrideReason}` : "",
      ].filter(Boolean).join(" ");
      rosterSheet.addRow([
        loc.name,
        loc.city || "N/A",
        excelDate(loc.date),
        a.task,
        a.volunteerName,
        a.volunteerPhone,
        a.volunteerEmail,
        `${a.startTime || loc.shiftStart || "N/A"} - ${a.endTime || loc.shiftEnd || "N/A"} (${a.durationDays || "N/A"} days)${releaseLabel ? ` | ${releaseLabel}` : ""}`,
        a.displayStatus || a.status || "N/A",
        a.matchScore ?? null,
        notes || (a.isManualOverride ? "Manual override" : ""),
      ]);
    }
  }
  if (rosterSheet.rowCount === 3) rosterSheet.addRow(["No assignments recorded for this run"]);
  styleTableRows(rosterSheet, 4);
  rosterSheet.autoFilter = { from: "A3", to: `K${rosterSheet.rowCount}` };
  for (let row = 4; row <= rosterSheet.rowCount; row += 1) {
    rosterSheet.getCell(row, 3).numFmt = "dd mmm yyyy";
    rosterSheet.getCell(row, 10).numFmt = '0"%"';
    const statusCell = rosterSheet.getCell(row, 9);
    if (statusCell.value === "ENGAGED" || statusCell.value === "CONFIRMED") {
      statusCell.font = { name: "Aptos", size: 10, bold: true, color: { argb: COLORS.teal } };
    }
    if (rosterSheet.getCell(row, 11).value) {
      rosterSheet.getCell(row, 11).fill = { type: "pattern", pattern: "solid", fgColor: { argb: COLORS.paleAmber } };
    }
  }

  // Tab 2: Skill Gaps & Explainability
  const gapSheet = prepareDetailSheet(
    "Skill Gaps",
    "UNRESOLVED SKILL GAPS",
    `${sheetData.totalGaps} gap(s) | ${sheetData.totalShortage} volunteer slot(s) short`,
    ["Location", "Assignment", "Required skill", "Language", "Required", "Assigned", "Shortage", "Reason codes", "Analysis"],
    [24, 24, 20, 18, 12, 12, 12, 34, 54]
  );
  for (const loc of sheetData.locations) {
    for (const g of loc.skillGaps) {
      gapSheet.addRow([
        loc.name,
        g.task,
        g.requiredSkill || "N/A",
        g.requiredLanguage || "N/A",
        g.required,
        g.assigned,
        g.shortage,
        g.reasonCodes.join(", "),
        g.description,
      ]);
    }
  }
  if (gapSheet.rowCount === 3) gapSheet.addRow(["No unresolved skill gaps"]);
  styleTableRows(gapSheet, 4);
  gapSheet.autoFilter = { from: "A3", to: `I${gapSheet.rowCount}` };
  for (let row = 4; row <= gapSheet.rowCount; row += 1) {
    const shortageCell = gapSheet.getCell(row, 7);
    if (Number(shortageCell.value) > 0) {
      shortageCell.font = { name: "Aptos", size: 10, bold: true, color: { argb: COLORS.red } };
      shortageCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: COLORS.paleRed } };
    }
  }

  return workbook;
};

export const generateExcelDeploymentSheet = async (runId) =>
  createExcelDeploymentWorkbook(await getDeploymentSheetData(runId));

/**
 * Generate PDF Deployment Sheet document stream
 */
export const writePdfDeploymentReport = (sheetData, res) => {
  const doc = new PDFDocument({
    margin: 36,
    size: "A4",
    layout: "portrait",
    bufferPages: true,
    info: {
      Title: sheetData.run.title || "Volunteer Deployment Report",
      Author: sheetData.run.createdBy || "Volunteer Skill-Gap",
      Subject: "Volunteer deployment roster and skill-gap summary",
    },
  });
  doc.pipe(res);

  const palette = {
    navy: "#14243A",
    blue: "#315A8C",
    paleBlue: "#EAF1F8",
    teal: "#0F766E",
    paleTeal: "#E6F4F1",
    red: "#B42318",
    paleRed: "#FEF0EF",
    amber: "#9A6700",
    paleAmber: "#FFF5D6",
    slate: "#475467",
    paleSlate: "#F2F4F7",
    border: "#D0D5DD",
    white: "#FFFFFF",
  };
  const margin = 36;
  const contentWidth = doc.page.width - margin * 2;
  const contentBottom = doc.page.height - 68;
  const formatDate = (value) => {
    if (!value) return "N/A";
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? "N/A"
      : new Intl.DateTimeFormat("en", {
          day: "2-digit",
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        }).format(date);
  };
  const startNewContentPage = () => {
    doc.addPage();
    doc.y = 68;
  };
  const ensureSpace = (height) => {
    if (doc.y + height > contentBottom) startNewContentPage();
  };
  const writeParagraph = (text, options = {}) => {
    const width = options.width || contentWidth;
    const font = options.font || "Helvetica";
    const fontSize = options.fontSize || 9;
    doc.font(font).fontSize(fontSize);
    const height = doc.heightOfString(String(text || ""), { width, fontSize, lineGap: 2 });
    ensureSpace(height + 4);
    doc.fillColor(options.color || palette.slate).text(String(text || ""), {
      x: options.x || margin,
      y: doc.y,
      width,
      font,
      fontSize,
      lineGap: 2,
    });
    doc.y += 4;
  };
  const drawSectionHeading = (title, color = palette.navy) => {
    ensureSpace(32);
    const y = doc.y;
    doc.font("Helvetica-Bold").fontSize(12).fillColor(color).text(title, margin, y);
    doc.moveTo(margin, y + 20).lineTo(margin + contentWidth, y + 20)
      .lineWidth(0.7).strokeColor(palette.border).stroke();
    doc.y = y + 27;
  };
  const drawMetricCards = (metrics) => {
    const columnsPerRow = 3;
    const gap = 10;
    const cardWidth = (contentWidth - gap * (columnsPerRow - 1)) / columnsPerRow;
    const rows = Math.ceil(metrics.length / columnsPerRow);
    const cardsHeight = rows * 56 + (rows - 1) * gap;
    ensureSpace(cardsHeight + 10);
    const top = doc.y;
    metrics.forEach((metric, index) => {
      const row = Math.floor(index / columnsPerRow);
      const column = index % columnsPerRow;
      const x = margin + column * (cardWidth + gap);
      const cardTop = top + row * (56 + gap);
      doc.roundedRect(x, cardTop, cardWidth, 56, 6)
        .fillAndStroke(metric.fill, palette.border);
      doc.font("Helvetica").fontSize(8).fillColor(palette.slate)
        .text(metric.label, x + 10, cardTop + 8, { width: cardWidth - 20 });
      doc.font("Helvetica-Bold").fontSize(18).fillColor(metric.color || palette.navy)
        .text(String(metric.value), x + 10, cardTop + 27, { width: cardWidth - 20 });
    });
    doc.y = top + cardsHeight + 10;
  };
  const drawTableHeader = (columns) => {
    const headerHeight = 24;
    ensureSpace(headerHeight);
    const top = doc.y;
    doc.rect(margin, top, contentWidth, headerHeight).fill(palette.blue);
    let x = margin;
    for (const column of columns) {
      doc.font("Helvetica-Bold").fontSize(8).fillColor(palette.white)
        .text(column.label, x + 5, top + 7, {
          width: column.width - 10,
          height: headerHeight - 8,
          lineBreak: false,
        });
      x += column.width;
    }
    doc.y = top + headerHeight;
  };
  const drawTableRow = (columns, values, options = {}) => {
    doc.font("Helvetica").fontSize(8);
    const heights = columns.map((column, index) =>
      doc.heightOfString(String(values[index] ?? ""), {
        width: column.width - 10,
        fontSize: 8,
      })
    );
    const rowHeight = Math.max(25, ...heights.map((height) => height + 10));
    if (doc.y + rowHeight > contentBottom) {
      startNewContentPage();
      drawTableHeader(columns);
    }
    const top = doc.y;
    doc.rect(margin, top, contentWidth, rowHeight)
      .fillAndStroke(options.highlight ? palette.paleRed : options.alternate ? "#F8FAFC" : palette.white, palette.border);
    let x = margin;
    columns.forEach((column, index) => {
      doc.font("Helvetica").fontSize(8)
        .fillColor(index === options.emphasisColumn ? palette.red : palette.navy)
        .text(String(values[index] ?? "N/A"), x + 5, top + 5, {
          width: column.width - 10,
          height: rowHeight - 8,
          lineGap: 1,
        });
      x += column.width;
    });
    doc.y = top + rowHeight;
  };

  doc.y = 68;
  writeParagraph("DEPLOYMENT OPERATIONS", {
    font: "Helvetica-Bold",
    fontSize: 9,
    color: palette.teal,
  });
  writeParagraph(sheetData.run.title || "Volunteer deployment plan", {
    font: "Helvetica-Bold",
    fontSize: 23,
    color: palette.navy,
  });
  writeParagraph(
    `Status: ${sheetData.run.status || "N/A"}    |    Target date: ${formatDate(sheetData.run.targetDate)}    |    Prepared by: ${sheetData.run.createdBy || "N/A"}`,
    { fontSize: 9 }
  );
  if (sheetData.run.confirmedBy) {
    writeParagraph(`Confirmed by: ${sheetData.run.confirmedBy}`, { fontSize: 9 });
  }
  doc.y += 8;

  drawSectionHeading("Executive summary");
  drawMetricCards([
    { label: "Locations", value: sheetData.locations.length, fill: palette.paleBlue, color: palette.blue },
    { label: "Headcount target", value: sheetData.run.summary?.totalRequiredHeadcount || 0, fill: palette.paleBlue, color: palette.blue },
    { label: "Active assignments", value: sheetData.activeAssignments, fill: palette.paleTeal, color: palette.teal },
    { label: "Open skill gaps", value: sheetData.totalGaps, fill: palette.paleRed, color: palette.red },
    { label: "Volunteer shortage", value: sheetData.totalShortage, fill: palette.paleAmber, color: palette.amber },
  ]);
  writeParagraph(
    `Assignment records: ${sheetData.totalAssignments}    |    Overrides / warnings: ${sheetData.totalOverrides}`,
    { fontSize: 8, color: palette.slate }
  );
  doc.y += 8;

  const gapColumns = [
    { label: "Assignment", width: 105 },
    { label: "Required skill", width: 90 },
    { label: "Staffing", width: 75 },
    { label: "Shortage", width: 55 },
    { label: "Reason / analysis", width: 198 },
  ];

  if (sheetData.locations.length === 0) {
    drawSectionHeading("Location detail");
    writeParagraph("No locations are linked to this deployment run.");
  }

  for (const [locationIndex, location] of sheetData.locations.entries()) {
    ensureSpace(58);
    drawSectionHeading(`${locationIndex + 1}. ${location.name}`);
    writeParagraph(
      `${location.address || "Address not provided"}  |  ${location.city || "City not provided"}  |  ${formatDate(location.date)}  |  ${location.shiftStart || "N/A"} - ${location.shiftEnd || "N/A"}`,
      { fontSize: 8 }
    );
    doc.y += 3;

    doc.font("Helvetica-Bold").fontSize(9).fillColor(palette.navy)
      .text("Volunteer roster", margin, doc.y);
    doc.y += 17;
    if (location.assignments.length === 0) {
      writeParagraph("No volunteer assignments recorded for this location.", { fontSize: 8 });
    } else {
      location.assignments.forEach((assignment, assignmentIndex) => {
        const notes = [
          ...(assignment.warnings || []),
          assignment.overrideReason ? `Override reason: ${assignment.overrideReason}` : "",
        ].filter(Boolean).join(" ");
        const releaseLabel = getAssignmentReleaseLabel(assignment);
        const cardHeight = 94 + (releaseLabel ? 14 : 0) + (notes ? 18 : 0);
        ensureSpace(cardHeight + 4);
        const cardTop = doc.y;
        doc.roundedRect(margin, cardTop, contentWidth, cardHeight, 5)
          .fillAndStroke(assignmentIndex % 2 === 1 ? "#F8FAFC" : palette.white, palette.border);
        doc.font("Helvetica-Bold").fontSize(9).fillColor(palette.navy)
          .text(assignment.volunteerName, margin + 10, cardTop + 9, {
            width: contentWidth - 175,
          });
        doc.font("Helvetica-Bold").fontSize(7).fillColor(palette.teal)
          .text(assignment.displayStatus || assignment.status || "N/A", margin + contentWidth - 160, cardTop + 10, {
            width: 75,
            align: "right",
          });
        doc.font("Helvetica-Bold").fontSize(8).fillColor(palette.blue)
          .text(assignment.matchScore == null ? "N/A" : `${Math.round(assignment.matchScore)}% match`, margin + contentWidth - 80, cardTop + 10, {
            width: 70,
            align: "right",
          });
        doc.font("Helvetica-Bold").fontSize(8).fillColor(palette.navy)
          .text(assignment.task, margin + 10, cardTop + 28, {
            width: contentWidth - 20,
          });
        doc.font("Helvetica").fontSize(7.5).fillColor(palette.slate)
          .text(`${assignment.volunteerPhone}  |  ${assignment.volunteerEmail}`, margin + 10, cardTop + 43, {
            width: contentWidth - 20,
          });
        doc.text(`Coordinator: ${assignment.coordinatorName}`, margin + 10, cardTop + 57, {
          width: contentWidth - 20,
        });
        doc.text(
          `Work window: ${formatDate(location.date)}, ${assignment.startTime || location.shiftStart || "N/A"}-${assignment.endTime || location.shiftEnd || "N/A"}  |  ${assignment.durationDays || "N/A"} days`,
          margin + 10,
          cardTop + 70,
          { width: contentWidth - 20 }
        );
        if (releaseLabel) {
          doc.font("Helvetica-Bold").fontSize(7.5).fillColor(palette.teal)
            .text(`Volunteer engaged; ${releaseLabel}`, margin + 10, cardTop + 84, {
              width: contentWidth - 20,
            });
        }
        if (notes) {
          doc.font("Helvetica").fontSize(7.5).fillColor(palette.amber)
            .text(`Note: ${notes}`, margin + 10, cardTop + (releaseLabel ? 98 : 84), {
              width: contentWidth - 20,
              height: cardHeight - (releaseLabel ? 102 : 88),
            });
        }
        doc.y = cardTop + cardHeight + 5;
      });
    }

    if (location.skillGaps.length > 0) {
      doc.y += 10;
      doc.font("Helvetica-Bold").fontSize(9).fillColor(palette.red)
        .text("Unresolved skill gaps", margin, doc.y);
      doc.y += 17;
      drawTableHeader(gapColumns);
      location.skillGaps.forEach((gap, gapIndex) => {
        drawTableRow(
          gapColumns,
          [
            gap.task,
            gap.requiredSkill || "N/A",
            `${gap.assigned} assigned / ${gap.required} required`,
            String(gap.shortage),
            gap.description || "No explanation provided",
          ],
          { highlight: true, emphasisColumn: 3, alternate: gapIndex % 2 === 1 }
        );
      });
    }
    doc.y += 15;
  }

  ensureSpace(82);
  drawSectionHeading("Coordinator sign-off");
  const signY = doc.y + 10;
  const signWidth = (contentWidth - 36) / 3;
  ["Prepared by", "Signature", "Date"].forEach((label, index) => {
    const x = margin + index * (signWidth + 18);
    doc.moveTo(x, signY + 25).lineTo(x + signWidth, signY + 25)
      .lineWidth(0.7).strokeColor(palette.slate).stroke();
    doc.font("Helvetica").fontSize(8).fillColor(palette.slate)
      .text(label, x, signY + 30);
  });

  const pageRange = doc.bufferedPageRange();
  for (let pageIndex = pageRange.start; pageIndex < pageRange.start + pageRange.count; pageIndex += 1) {
    doc.switchToPage(pageIndex);
    const pageWidth = doc.page.width;
    const pageHeight = doc.page.height;
    doc.save();
    doc.rect(0, 0, pageWidth, 48).fill(palette.navy);
    doc.font("Helvetica-Bold").fontSize(9).fillColor(palette.white)
      .text("VOLUNTEER SKILL-GAP", margin, 17);
    doc.font("Helvetica").fontSize(8).fillColor("#D7E3F1")
      .text("DEPLOYMENT REPORT", pageWidth - margin - 150, 18, { width: 150, align: "right" });
    const footerRuleY = pageHeight - 58;
    const footerTextY = pageHeight - 49;
    doc.moveTo(margin, footerRuleY).lineTo(pageWidth - margin, footerRuleY)
      .lineWidth(0.5).strokeColor(palette.border).stroke();
    doc.font("Helvetica").fontSize(7).fillColor(palette.slate)
      .text("Operational use | Volunteer deployment and skill-gap record", margin, footerTextY);
    doc.text(`Page ${pageIndex - pageRange.start + 1} of ${pageRange.count}`, pageWidth - margin - 80, footerTextY, {
      width: 80,
      align: "right",
    });
    doc.restore();
  }
  doc.end();
  return doc;
};

export const generatePdfDeploymentSheet = async (runId, res) =>
  writePdfDeploymentReport(await getDeploymentSheetData(runId), res);
