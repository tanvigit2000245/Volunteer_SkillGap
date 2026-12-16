import test from "node:test";
import assert from "node:assert";
import {
  buildOptimizationPayload,
  checkAvailability,
  checkAvailabilityForDateRange,
  evaluateHardConstraints,
  calculateMatchScore,
  runLocalConstraintMatching,
} from "../src/services/matching.service.js";

test("buildOptimizationPayload normalizes existing volunteer and requirement field names", () => {
  const payload = buildOptimizationPayload(
    [
      {
        _id: "location-1",
        name: "Community Centre",
        date: "2026-12-01",
        shiftStart: "09:00",
        shiftEnd: "17:00",
        requirements: [
          {
            _id: "requirement-1",
            task: "Teaching",
            requiredSkill: "Teaching",
            requiredLanguage: "English",
            isLanguageMandatory: true,
            minMobilityLevel: "High",
            requiredCount: 1,
          },
        ],
      },
    ],
    [
      {
        _id: "volunteer-1",
        user: { fullName: "Volunteer", email: "volunteer@example.com" },
        skills: [{ skillName: "Teaching", proficiency: 3.5 }],
        languages: [{ language: "English", proficiency: "FLUENT" }],
        experienceYears: 2.5,
        busyUntil: new Date("2026-12-01T10:00:00.000Z"),
        availability: [],
      },
    ]
  );
  const [location] = payload.locations;
  const [volunteer] = payload.volunteers;

  assert.equal(location.requirements[0].mobilityLevel, "High");
  assert.equal(location.requirements[0].isLanguageMandatory, true);
  assert.equal(volunteer.skills[0].skill, "Teaching");
  assert.equal(volunteer.languages[0].fluency, "FLUENT");
  assert.equal(volunteer.experienceYears, 2.5);
  assert.equal(volunteer.busyUntil, "2026-12-01T10:00:00.000Z");
});

test("checkAvailability: returns true when volunteer slot covers requirement window", () => {
  const volunteer = {
    availability: [
      {
        date: "2026-11-01",
        startTime: "08:00",
        endTime: "16:00",
      },
    ],
  };

  const isAvailable = checkAvailability(volunteer, "2026-11-01", "09:00", "13:00");
  assert.strictEqual(isAvailable, true);
});

test("checkAvailability: returns false when date or time does not cover requirement", () => {
  const volunteer = {
    availability: [
      {
        date: "2026-11-01",
        startTime: "14:00",
        endTime: "18:00",
      },
    ],
  };

  // Volunteer starts at 14:00, but shift starts at 09:00
  const isAvailable = checkAvailability(volunteer, "2026-11-01", "09:00", "13:00");
  assert.strictEqual(isAvailable, false);
});

test("date range availability requires a volunteer slot for every daily shift", () => {
  const volunteer = {
    availability: [
      { date: "2026-11-01", startTime: "08:00", endTime: "16:00" },
    ],
  };

  assert.equal(
    checkAvailabilityForDateRange(volunteer, "2026-11-01", "2026-11-02", "09:00", "13:00")
      .isAvailable,
    false
  );

  volunteer.availability.push({
    date: "2026-11-02",
    startTime: "08:00",
    endTime: "16:00",
  });
  assert.equal(
    checkAvailabilityForDateRange(volunteer, "2026-11-01", "2026-11-02", "09:00", "13:00")
      .isAvailable,
    true
  );
});

test("evaluateHardConstraints: passes eligible volunteer with sufficient skill & mobility", () => {
  const volunteer = {
    mobilityLevel: "High",
    skills: [{ skill: "First Aid", proficiency: 4 }],
    languages: [{ language: "English", fluency: "FLUENT" }],
    availability: [
      {
        date: "2026-11-01",
        startTime: "08:00",
        endTime: "16:00",
      },
    ],
  };

  const requirement = {
    task: "Paramedic Support",
    requiredSkill: "First Aid",
    minProficiency: 3,
    requiredLanguage: "English",
    minLanguageFluency: "CONVERSATIONAL",
    minMobilityLevel: "Medium",
    requiredCount: 1,
  };

  const result = evaluateHardConstraints(volunteer, requirement, "2026-11-01", "09:00", "13:00");
  assert.strictEqual(result.eligible, true);
  assert.strictEqual(result.failureReasons.length, 0);
  assert.strictEqual(result.skillProficiency, 4);
});

test("evaluateHardConstraints prefers a qualified exact skill over an earlier related skill", () => {
  const volunteer = {
    mobilityLevel: "High",
    skills: [
      { skillName: "Medical Advanced", proficiency: 1 },
      { skillName: "First Aid", proficiency: 4 },
    ],
    availability: [],
  };
  const requirement = {
    task: "First Aid Support",
    requiredSkill: "First Aid",
    minProficiency: 3,
    minMobilityLevel: "Low",
  };

  const result = evaluateHardConstraints(
    volunteer,
    requirement,
    "2026-11-01",
    "09:00",
    "13:00"
  );

  assert.equal(result.eligible, true);
  assert.equal(result.skillProficiency, 4);
  assert.equal(result.failureReasons.includes("BELOW_MINIMUM_PROFICIENCY"), false);
});

test("evaluateHardConstraints: blocks a volunteer committed through the next assignment start", () => {
  const volunteer = {
    mobilityLevel: "High",
    busyUntil: "2026-11-01T10:30:00.000Z",
    skills: [{ skill: "First Aid", proficiency: 4 }],
    languages: [],
    availability: [
      {
        date: "2026-11-01",
        startTime: "08:00",
        endTime: "16:00",
      },
    ],
  };
  const requirement = {
    task: "Paramedic Support",
    requiredSkill: "First Aid",
    minProficiency: 3,
    minMobilityLevel: "Medium",
    requiredCount: 1,
  };

  const result = evaluateHardConstraints(
    volunteer,
    requirement,
    "2026-11-01",
    "10:00",
    "12:00"
  );
  assert.strictEqual(result.eligible, false);
  assert.ok(result.failureReasons.includes("VOLUNTEER_COMMITTED_TO_ACTIVE_ASSIGNMENT"));
});

test("evaluateHardConstraints: fails volunteer when proficiency is below threshold", () => {
  const volunteer = {
    mobilityLevel: "High",
    skills: [{ skill: "First Aid", proficiency: 2 }],
    languages: [{ language: "English", fluency: "FLUENT" }],
    availability: [
      {
        date: "2026-11-01",
        startTime: "08:00",
        endTime: "16:00",
      },
    ],
  };

  const requirement = {
    task: "Paramedic Support",
    requiredSkill: "First Aid",
    minProficiency: 3,
    requiredLanguage: "English",
    minLanguageFluency: "CONVERSATIONAL",
    minMobilityLevel: "Medium",
    requiredCount: 1,
  };

  const result = evaluateHardConstraints(volunteer, requirement, "2026-11-01", "09:00", "13:00");
  assert.strictEqual(result.eligible, false);
  assert.ok(result.failureReasons.includes("BELOW_MINIMUM_PROFICIENCY"));
});

test("calculateMatchScore: computes valid score between 0 and 100", () => {
  const volunteer = {
    rating: 4.8,
    experienceYears: 3,
    mobilityLevel: "High",
  };

  const requirement = {
    minProficiency: 3,
    minLanguageFluency: "CONVERSATIONAL",
    minMobilityLevel: "Medium",
  };

  const result = calculateMatchScore(volunteer, requirement, 4, "FLUENT");
  assert.ok(typeof result.matchScore === "number");
  assert.ok(result.matchScore >= 0 && result.matchScore <= 100);
  assert.ok(result.scoreBreakdown !== undefined);
});

test("local matching allows an availability-only override and records it", () => {
  const result = runLocalConstraintMatching(
    [
      {
        _id: "location-override",
        date: "2026-11-01",
        shiftStart: "09:00",
        shiftEnd: "13:00",
        requirements: [
          {
            _id: "requirement-override",
            task: "Teaching Support",
            requiredSkill: "Teaching",
            requiredCount: 1,
            minProficiency: 3,
          },
        ],
      },
    ],
    [
      {
        _id: "volunteer-override",
        user: { fullName: "Skilled Volunteer" },
        skills: [{ skillName: "Teaching", proficiency: 5 }],
        availability: [
          { date: "2026-11-01", startTime: "14:00", endTime: "18:00" },
        ],
      },
    ]
  );

  assert.equal(result.proposedAssignments.length, 1);
  assert.equal(result.proposedAssignments[0].availabilityOverride, true);
  assert.equal(result.detectedSkillGaps.length, 0);
});

test("local matching allows availability override when volunteer lives in another city", () => {
  const result = runLocalConstraintMatching(
    [
      {
        _id: "location-nonlocal-override",
        city: "Site City",
        date: "2026-11-01",
        shiftStart: "09:00",
        shiftEnd: "13:00",
        requirements: [
          {
            _id: "requirement-nonlocal-override",
            task: "Construction Support",
            requiredSkill: "Construction",
            requiredCount: 1,
            minProficiency: 3,
          },
        ],
      },
    ],
    [
      {
        _id: "volunteer-nonlocal-override",
        user: { fullName: "Skilled Volunteer" },
        homeAddress: "Volunteer City",
        skills: [{ skillName: "Construction", proficiency: 4 }],
        availability: [
          { date: "2026-11-02", startTime: "09:00", endTime: "13:00" },
        ],
      },
    ]
  );

  assert.equal(result.proposedAssignments.length, 1);
  assert.equal(result.proposedAssignments[0].availabilityOverride, true);
});

test("local matching prefers available volunteers over higher-scoring overrides", () => {
  const result = runLocalConstraintMatching(
    [
      {
        _id: "location-preference",
        date: "2026-11-01",
        shiftStart: "09:00",
        shiftEnd: "13:00",
        requirements: [
          {
            _id: "requirement-preference",
            task: "Teaching Support",
            requiredSkill: "Teaching",
            requiredCount: 1,
            minProficiency: 3,
          },
        ],
      },
    ],
    [
      {
        _id: "volunteer-override",
        user: { fullName: "High Skill, Unavailable" },
        skills: [{ skillName: "Teaching", proficiency: 5 }],
        experienceYears: 10,
        availability: [
          { date: "2026-11-01", startTime: "14:00", endTime: "18:00" },
        ],
      },
      {
        _id: "volunteer-available",
        user: { fullName: "Available" },
        skills: [{ skillName: "Teaching", proficiency: 3 }],
        experienceYears: 0,
        availability: [
          { date: "2026-11-01", startTime: "08:00", endTime: "14:00" },
        ],
      },
    ]
  );

  assert.equal(result.proposedAssignments[0].volunteerId, "volunteer-available");
  assert.equal(result.proposedAssignments[0].availabilityOverride, false);
});
