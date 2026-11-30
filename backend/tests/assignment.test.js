import test from "node:test";
import assert from "node:assert/strict";
import Assignment from "../src/models/Assignment.js";
import Location from "../src/models/Location.js";
import {
  assignmentWindowHasEnded,
  calculateSkillMatchScore,
  completeRequirement,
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
