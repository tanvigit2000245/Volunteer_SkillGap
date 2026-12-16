import express from "express";
import {
  previewMatching,
  generate,
  getAllRuns,
  getRun,
  override,
  confirm,
  getLocationCandidates,
  assignVolunteer as assignVolunteerToLocation,
  assignBestCandidates,
  rejectVolunteerAssignment,
} from "../controllers/planner.controller.js";
import {
  assignVolunteer as assignVolunteerToRequirement,
  complete,
  deassign,
  getCandidates,
  getAdminRoster,
} from "../controllers/assignment.controller.js";
import { protect, restrictTo } from "../middleware/auth.middleware.js";

const router = express.Router();

// All planner endpoints require authentication
router.use(protect);

// Get skill-matched candidates for a specific location (accessible to all authenticated users)
router.get("/candidates/:locationId", getLocationCandidates);

// Assignment roster is sensitive and only available to admins.
router.get("/admin/assignment-roster", restrictTo("admin"), getAdminRoster);

// Coordinator & Admin only actions
router.use(restrictTo("admin", "coordinator"));

// Preview matching without saving
router.post("/match", previewMatching);

// Generate new deployment plan
router.post("/generate", generate);

// List and view deployment plans
router.get("/runs", getAllRuns);
router.get("/runs/:runId", getRun);

// Coordinator manual override with audit logging
router.post("/override", override);

// Confirm deployment plan
router.post("/confirm/:runId", confirm);

// Requirement-specific manual assignment management
router.get(
  "/locations/:locationId/requirements/:requirementId/candidates",
  getCandidates
);
router.post("/assignments", assignVolunteerToRequirement);
router.patch("/assignments/:assignmentId/deassign", deassign);
router.patch(
  "/locations/:locationId/requirements/:requirementId/complete",
  complete
);

// Direct volunteer assignment from Candidate Matching Pool
router.post("/assign", assignVolunteerToLocation);

// Auto-assign top candidate(s) with best matching percentage
router.post("/assign-best", assignBestCandidates);

// Reject / cancel volunteer assignment
router.post("/reject", rejectVolunteerAssignment);

export default router;
