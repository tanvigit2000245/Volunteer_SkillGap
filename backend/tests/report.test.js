import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import {
  createExcelDeploymentWorkbook,
  writePdfDeploymentReport,
} from "../src/services/report.service.js";

const sheetData = {
  run: {
    title: "Winter Response Deployment",
    targetDate: "2026-12-01T00:00:00.000Z",
    status: "CONFIRMED",
    summary: {
      totalRequiredHeadcount: 4,
      totalAssignedHeadcount: 2,
      totalGaps: 1,
    },
    createdBy: "Coordinator",
    confirmedBy: "Admin",
  },
  locations: [
    {
      name: "Community Centre",
      address: "10 Main Street",
      city: "Downtown",
      date: "2026-12-01T00:00:00.000Z",
      shiftStart: "09:00",
      shiftEnd: "17:00",
      assignments: [
        {
          task: "Teaching Support",
          volunteerName: "Alex Volunteer",
          volunteerPhone: "555-0100",
          volunteerEmail: "alex@example.test",
          coordinatorName: "Coordinator",
          startTime: "09:00",
          endTime: "17:00",
          durationDays: 5,
          matchScore: 87,
          status: "CONFIRMED",
          displayStatus: "ENGAGED",
          expiresAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
          warnings: ["Optimizer used an availability override."],
          isManualOverride: false,
        },
      ],
      skillGaps: [
        {
          task: "Teaching Support",
          requiredSkill: "Teaching",
          requiredLanguage: null,
          required: 4,
          assigned: 2,
          shortage: 2,
          reasonCodes: ["INSUFFICIENT_VOLUNTEERS"],
          description: "Two additional volunteers are needed.",
        },
      ],
    },
  ],
  totalAssignments: 1,
  activeAssignments: 1,
  totalGaps: 1,
  totalShortage: 2,
  totalOverrides: 1,
};

test("Excel deployment workbook has a summary, formatted roster, and gap analysis", async () => {
  const workbook = createExcelDeploymentWorkbook(sheetData);

  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), [
    "Executive Summary",
    "Volunteer Roster",
    "Skill Gaps",
  ]);
  assert.equal(workbook.getWorksheet("Executive Summary").getCell("A9").value, 1);
  assert.equal(workbook.getWorksheet("Volunteer Roster").getCell("E4").value, "Alex Volunteer");
  assert.equal(workbook.getWorksheet("Volunteer Roster").getCell("I4").value, "ENGAGED");
  assert.match(workbook.getWorksheet("Volunteer Roster").getCell("H4").value, /Free in \d+ days/);
  assert.equal(workbook.getWorksheet("Volunteer Roster").getCell("K4").value, "Optimizer used an availability override.");
  assert.equal(workbook.getWorksheet("Skill Gaps").getCell("G4").value, 2);

  const output = await workbook.xlsx.writeBuffer();
  assert.equal(output.subarray(0, 2).toString(), "PK");
});

test("PDF deployment report produces a printable PDF document", async () => {
  const output = new PassThrough();
  const chunks = [];
  output.on("data", (chunk) => chunks.push(chunk));

  const ended = new Promise((resolve, reject) => {
    output.once("end", resolve);
    output.once("error", reject);
  });
  writePdfDeploymentReport(sheetData, output);
  await ended;

  const pdf = Buffer.concat(chunks);
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  assert.ok(pdf.length > 1000);
  assert.equal((pdf.toString("latin1").match(/\/Type\s*\/Page\b/g) || []).length, 1);
});

test("PDF report without locations stays on one page", async () => {
  const output = new PassThrough();
  const chunks = [];
  output.on("data", (chunk) => chunks.push(chunk));

  const ended = new Promise((resolve, reject) => {
    output.once("end", resolve);
    output.once("error", reject);
  });
  writePdfDeploymentReport({
    ...sheetData,
    run: {
      ...sheetData.run,
      summary: { totalRequiredHeadcount: 0 },
    },
    locations: [],
    totalAssignments: 0,
    activeAssignments: 0,
    totalGaps: 0,
    totalShortage: 0,
    totalOverrides: 0,
  }, output);
  await ended;

  const pdf = Buffer.concat(chunks).toString("latin1");
  assert.equal((pdf.match(/\/Type\s*\/Page\b/g) || []).length, 1);
});
