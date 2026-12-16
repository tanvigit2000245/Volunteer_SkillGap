import test from "node:test";
import assert from "node:assert/strict";
import Assignment from "../src/models/Assignment.js";
import DeploymentRun from "../src/models/DeploymentRun.js";
import Location from "../src/models/Location.js";
import {
  deleteLocation,
  isDeploymentOver,
  reopenCompletedAssignments,
  reopenCompletedLocations,
  selectLocationsForDashboard,
  withActiveAssignmentCounts,
} from "../src/services/location.service.js";

test("deleting a location cancels its active assignments and refreshes deployment counts", async (t) => {
  const location = { _id: "location-1" };
  let assignmentUpdate;
  let runUpdate;
  let deletedId;

  t.mock.method(Location, "findById", async () => location);
  t.mock.method(Location, "findByIdAndDelete", async (id) => {
    deletedId = id;
    return location;
  });
  t.mock.method(Assignment, "find", () => ({
    select: () => ({
      lean: async () => [{ run: "run-1" }, { run: "run-1" }, { run: null }],
    }),
  }));
  t.mock.method(Assignment, "updateMany", async (filter, updates) => {
    assignmentUpdate = { filter, updates };
    return { modifiedCount: 2 };
  });
  t.mock.method(Assignment, "countDocuments", async () => 1);
  t.mock.method(DeploymentRun, "updateOne", async (filter, updates) => {
    runUpdate = { filter, updates };
  });

  const deletedLocation = await deleteLocation("location-1");

  assert.equal(deletedLocation, location);
  assert.equal(deletedId, "location-1");
  assert.deepEqual(assignmentUpdate.filter, {
    location: "location-1",
    status: { $in: ["PROPOSED", "CONFIRMED"] },
  });
  assert.deepEqual(assignmentUpdate.updates, {
    $set: { status: "CANCELLED" },
  });
  assert.deepEqual(runUpdate, {
    filter: { _id: "run-1" },
    updates: { $set: { "summary.totalAssignedHeadcount": 1 } },
  });
});

test("location expiry uses the inclusive ending date and shift", () => {
  const startDate = "2026-12-01T00:00:00.000Z";
  const endDate = "2026-12-03T00:00:00.000Z";

  assert.equal(
    isDeploymentOver(startDate, "17:00", endDate, new Date("2026-12-03T16:59:59.000Z")),
    false
  );
  assert.equal(
    isDeploymentOver(startDate, "17:00", endDate, new Date("2026-12-03T17:00:00.000Z")),
    true
  );
});

test("reopens completed locations whose scheduled end has not passed", async (t) => {
  const updates = [];
  t.mock.method(Location, "find", async () => [
    {
      _id: "medical-camp",
      date: "2026-12-16T00:00:00.000Z",
      endDate: "2026-12-17T00:00:00.000Z",
      shiftStart: "09:00",
      shiftEnd: "17:00",
    },
    {
      _id: "ended-site",
      date: "2026-12-15T00:00:00.000Z",
      endDate: "2026-12-15T00:00:00.000Z",
      shiftStart: "09:00",
      shiftEnd: "17:00",
    },
  ]);
  t.mock.method(Location, "updateOne", async (...args) => {
    updates.push(args);
  });

  const reopenedCount = await reopenCompletedLocations(new Date("2026-12-16T18:00:00.000Z"));

  assert.equal(reopenedCount, 1);
  assert.deepEqual(updates, [[
    { _id: "medical-camp" },
    { $set: { status: "ACTIVE" } },
  ]]);
});

test("reopens prematurely completed assignments until their selected duration expires", async (t) => {
  const updates = [];
  const now = new Date("2026-12-16T18:00:00.000Z");
  t.mock.method(Assignment, "find", () => ({
    populate: async () => [
      {
        _id: "active-assignment",
        requirementId: "open-requirement",
        location: {
          status: "ACTIVE",
          requirements: [{ _id: "open-requirement", status: "OPEN" }],
        },
      },
      {
        _id: "completed-requirement-assignment",
        requirementId: "completed-requirement",
        location: {
          status: "ACTIVE",
          requirements: [{ _id: "completed-requirement", status: "COMPLETED" }],
        },
      },
      {
        _id: "cancelled-location-assignment",
        requirementId: "open-requirement",
        location: {
          status: "CANCELLED",
          requirements: [{ _id: "open-requirement", status: "OPEN" }],
        },
      },
    ],
  }));
  t.mock.method(Assignment, "updateMany", async (...args) => {
    updates.push(args);
  });

  const reopenedCount = await reopenCompletedAssignments(now);

  assert.equal(reopenedCount, 1);
  assert.deepEqual(updates, [[
    {
      _id: { $in: ["active-assignment"] },
      status: "COMPLETED",
      expiresAt: { $gt: now },
    },
    {
      $set: { status: "CONFIRMED" },
      $unset: { completedAt: "" },
    },
  ]]);
});

test("location list keeps all active locations and only five most recent expired ones", () => {
  const locations = [
    { _id: "active-1", date: "2026-12-10", endDate: "2026-12-20", status: "ACTIVE" },
    { _id: "active-2", date: "2026-12-15", endDate: "2026-12-21", status: "UPCOMING" },
    ...Array.from({ length: 7 }, (_, index) => ({
      _id: `expired-${index + 1}`,
      date: `2026-12-0${index + 1}`,
      endDate: `2026-12-0${index + 1}`,
      status: "COMPLETED",
    })),
  ];

  const selected = selectLocationsForDashboard(
    locations,
    new Date("2026-12-16T12:00:00.000Z")
  );

  assert.equal(selected.length, 7);
  assert.ok(selected.some((location) => location._id === "active-1"));
  assert.ok(selected.some((location) => location._id === "active-2"));
  assert.ok(selected.some((location) => location._id === "expired-7"));
  assert.ok(!selected.some((location) => location._id === "expired-2"));
});

test("location requirements receive counts of their active volunteer assignments", () => {
  const locations = [
    {
      _id: "location-1",
      requirements: [
        { _id: "requirement-1", requiredCount: 3 },
        { _id: "requirement-2", requiredCount: 1 },
      ],
    },
  ];
  const assignments = [
    { location: "location-1", requirementId: "requirement-1" },
    { location: "location-1", requirementId: "requirement-1" },
  ];

  const [location] = withActiveAssignmentCounts(locations, assignments);

  assert.equal(location.requirements[0].activeAssignedCount, 2);
  assert.equal(location.requirements[1].activeAssignedCount, 0);
  assert.equal(locations[0].requirements[0].activeAssignedCount, undefined);
});
