import test from "node:test";
import assert from "node:assert/strict";
import Assignment from "../src/models/Assignment.js";
import Location from "../src/models/Location.js";
import {
  assignmentWindowHasEnded,
  calculateSkillMatchScore,
  completeRequirement,
  expirePastAssignments,
  getAdminAssignmentRoster,
  isAvailabilityOnlyConflict,
  resolveAssignmentTimes,
  resolveAssignmentSchedule,
  selectCoordinator,
} from "../src/services/assignment.service.js";

test("resolveAssignmentTimes defaults to the location shift", () => {
  assert.deepEqual(
    resolveAssignmentTimes({ shiftStart: "09:00", shiftEnd: "17:00" }),
    { startTime: "09:00", endTime: "17:00" }
  );
});

test("resolveAssignmentTimes rejects invalid and out-of-shift windows", () => {
  const location = { shiftStart: "09:00", shiftEnd: "17:00" };
  assert.throws(
    () => resolveAssignmentTimes(location, "14:00", "12:00"),
    /end time must be later/
  );
  assert.throws(
    () => resolveAssignmentTimes(location, "08:00", "12:00"),
    /within the location shift/
  );
});

test("selectCoordinator chooses the coordinator with highest matching proficiency", () => {
  const selected = selectCoordinator(
    { requiredSkill: "First Aid" },
    [
      {
        user: { _id: "coordinator-low", fullName: "Low" },
        skills: [{ skill: "First Aid", proficiency: 2 }],
      },
      {
        user: { _id: "coordinator-high", fullName: "High" },
        skills: [{ skillName: "First Aid", proficiency: 5 }],
      },
      {
        user: { _id: "coordinator-other", fullName: "Other" },
        skills: [{ skill: "Teaching", proficiency: 5 }],
      },
    ]
  );

  assert.equal(selected._id, "coordinator-high");
});

test("selectCoordinator falls back to the assigning coordinator when no skill profile matches", () => {
  const selected = selectCoordinator(
    { requiredSkill: "Teaching" },
    [{ user: { _id: "other-coordinator" }, skills: [{ skill: "First Aid", proficiency: 5 }] }],
    "assigning-coordinator"
  );

  assert.equal(selected, "assigning-coordinator");
});

test("assignmentWindowHasEnded releases assignments at their scheduled end time", () => {
  const assignmentDate = "2026-12-01T00:00:00.000Z";

  assert.equal(
    assignmentWindowHasEnded(assignmentDate, "17:00", new Date("2026-12-01T16:59:59.000Z")),
    false
  );
  assert.equal(
    assignmentWindowHasEnded(assignmentDate, "17:00", new Date("2026-12-01T17:00:00.000Z")),
    true
  );
  assert.equal(
    assignmentWindowHasEnded(assignmentDate, "17:00", new Date("2026-12-02T00:00:00.000Z")),
    true
  );
});

test("resolveAssignmentSchedule expires each volunteer after its selected duration", () => {
  const start = new Date("2026-12-01T10:00:00.000Z");
  const schedule = resolveAssignmentSchedule(5, start);

  assert.equal(schedule.durationDays, 5);
  assert.equal(schedule.assignedAt.toISOString(), start.toISOString());
  assert.equal(schedule.expiresAt.toISOString(), "2026-12-06T10:00:00.000Z");
  assert.throws(() => resolveAssignmentSchedule(1.5, start), /whole number between 1 and 365/);
});

test("assignment stays engaged until its selected duration expires, even after the shift ends", async (t) => {
  const expiresAt = new Date("2026-12-21T10:00:00.000Z");
  const updates = [];
  t.mock.method(Assignment, "find", () => ({
    populate: async () => [{
      _id: "assignment-1",
      expiresAt,
      location: {
        date: "2026-12-16T00:00:00.000Z",
        shiftEnd: "17:00",
      },
    }],
  }));
  t.mock.method(Assignment, "updateMany", async (...args) => {
    updates.push(args);
  });

  const expiredBeforeDuration = await expirePastAssignments(
    new Date("2026-12-16T18:00:00.000Z")
  );
  const expiredAtDuration = await expirePastAssignments(expiresAt);

  assert.equal(expiredBeforeDuration, 0);
  assert.equal(expiredAtDuration, 1);
  assert.deepEqual(updates, [[
    {
      _id: { $in: ["assignment-1"] },
      status: { $in: ["PROPOSED", "CONFIRMED"] },
    },
    {
      $set: { status: "COMPLETED", completedAt: expiresAt },
    },
  ]]);
});

test("completing a requirement persists completion while retaining assigned volunteers", async (t) => {
  let locationSaved = false;
  const requirement = { _id: "requirement-1", status: "OPEN" };
  const location = {
    _id: "location-1",
    requirements: { id: () => requirement },
    save: async () => {
      locationSaved = true;
    },
  };
  let update;

  t.mock.method(Location, "findById", () => ({
    populate: async () => location,
  }));
  t.mock.method(Assignment, "updateMany", async (filter, changes) => {
    update = { filter, changes };
    return { modifiedCount: 2 };
  });

  const result = await completeRequirement("location-1", "requirement-1");

  assert.equal(locationSaved, true);
  assert.equal(requirement.status, "COMPLETED");
  assert.equal(result.status, "COMPLETED");
  assert.equal(result.completedAssignmentCount, 2);
  assert.equal(update.filter.location, location._id);
  assert.equal(update.filter.requirementId, requirement._id);
  assert.deepEqual(update.changes.$set.status, "COMPLETED");
  assert.ok(update.changes.$set.completedAt instanceof Date);
  assert.equal("volunteer" in update.changes.$set, false);
});

test("calculateSkillMatchScore ranks missing and underqualified skills accurately", () => {
  assert.equal(calculateSkillMatchScore(0, 3), 0);
  assert.equal(calculateSkillMatchScore(2, 3), 67);
  assert.equal(calculateSkillMatchScore(4, 3), 100);
});

test("availability override is allowed only when it is the sole eligibility failure", () => {
  assert.equal(isAvailabilityOnlyConflict(["AVAILABILITY_SHIFT_CONFLICT"]), true);
  assert.equal(
    isAvailabilityOnlyConflict(["AVAILABILITY_SHIFT_CONFLICT", "NO_VOLUNTEERS_WITH_SKILL"]),
    false
  );
  assert.equal(isAvailabilityOnlyConflict([]), false);
});

test("admin assignment roster returns volunteers for the selected location and skill", async (t) => {
  const location = {
    _id: "location-1",
    name: "Community Centre",
    city: "Downtown",
    date: new Date("2026-12-01T00:00:00.000Z"),
    endDate: new Date("2026-12-02T00:00:00.000Z"),
    shiftStart: "09:00",
    shiftEnd: "17:00",
    requirements: [
      { _id: "requirement-teaching", task: "Teaching Support", requiredSkill: "Teaching" },
      { _id: "requirement-first-aid", task: "First Aid Support", requiredSkill: "First Aid" },
    ],
  };
  const assignments = [
    {
      _id: "assignment-teaching",
      requirementId: "requirement-teaching",
      volunteer: {
        _id: "volunteer-1",
        user: { fullName: "Alex Volunteer", email: "alex@example.com" },
        skills: [{ skillName: "Teaching", proficiency: 4 }],
      },
      task: "Teaching Support",
      status: "CONFIRMED",
      startTime: "10:00",
      endTime: "12:00",
      durationDays: 5,
      assignedAt: new Date("2026-11-30T10:00:00.000Z"),
      expiresAt: new Date("2026-12-05T10:00:00.000Z"),
    },
    {
      _id: "assignment-first-aid",
      requirementId: "requirement-first-aid",
      volunteer: {
        _id: "volunteer-2",
        user: { fullName: "Sam Volunteer", email: "sam@example.com" },
        skills: [{ skillName: "First Aid", proficiency: 5 }],
      },
      task: "First Aid Support",
      status: "COMPLETED",
      durationDays: 3,
      createdAt: new Date("2026-11-28T10:00:00.000Z"),
    },
  ];
  t.mock.method(Location, "findById", async () => location);
  t.mock.method(Assignment, "find", (filter) => {
    assert.equal(String(filter.location), location._id);
    return {
      populate() {
        return this;
      },
      sort: async () => assignments,
    };
  });

  const roster = await getAdminAssignmentRoster("location-1", "Teaching");

  assert.equal(roster.location.name, "Community Centre");
  assert.deepEqual(roster.skills, ["Teaching", "First Aid"]);
  assert.equal(roster.assignments.length, 1);
  assert.equal(roster.assignments[0].volunteer.name, "Alex Volunteer");
  assert.equal(roster.assignments[0].skill, "Teaching");
  assert.equal(roster.assignments[0].status, "CONFIRMED");
});
