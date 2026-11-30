import test from "node:test";
import assert from "node:assert/strict";
import { withActiveAssignmentCounts } from "../src/services/location.service.js";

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
