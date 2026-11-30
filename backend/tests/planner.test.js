import test from "node:test";
import assert from "node:assert/strict";
import { buildRemainingCapacityLocations } from "../src/services/planner.service.js";

test("buildRemainingCapacityLocations scopes a requirement and subtracts active assignments", () => {
  const locations = [
    {
      _id: "location-1",
      status: "ACTIVE",
      requirements: [
        { _id: "requirement-1", status: "OPEN", requiredCount: 3 },
        { _id: "requirement-2", status: "OPEN", requiredCount: 2 },
      ],
    },
  ];

  const matchingLocations = buildRemainingCapacityLocations(
    locations,
    new Map([["location-1:requirement-1", 1]]),
    "requirement-1"
  );

  assert.equal(matchingLocations.length, 1);
  assert.equal(matchingLocations[0].requirements.length, 1);
  assert.equal(matchingLocations[0].requirements[0]._id, "requirement-1");
  assert.equal(matchingLocations[0].requirements[0].requiredCount, 2);
});

test("buildRemainingCapacityLocations excludes fully staffed and completed requirements", () => {
  const locations = [
    {
      _id: "location-1",
      status: "ACTIVE",
      requirements: [
        { _id: "full", status: "OPEN", requiredCount: 2 },
        { _id: "completed", status: "COMPLETED", requiredCount: 1 },
      ],
    },
  ];

  const matchingLocations = buildRemainingCapacityLocations(
    locations,
    new Map([["location-1:full", 2]]),
    undefined
  );

  assert.deepEqual(matchingLocations, []);
});
