import DeploymentRun from "../models/DeploymentRun.js";
import Assignment from "../models/Assignment.js";
import SkillGap from "../models/SkillGap.js";
import Location from "../models/Location.js";
import Volunteer from "../models/Volunteer.js";
import { runConstraintMatching, evaluateHardConstraints } from "./matching.service.js";
import {
  expirePastAssignments,
  getCoordinatorProfiles,
  resolveAssignmentDurationDays,
  resolveAssignmentSchedule,
  selectCoordinator,
} from "./assignment.service.js";

const ACTIVE_ASSIGNMENT_STATUSES = ["PROPOSED", "CONFIRMED"];
const toPlainObject = (value) => (value?.toObject ? value.toObject() : value);
const assignmentCountKey = (locationId, requirementId) =>
  `${String(locationId)}:${String(requirementId)}`;

export const buildRemainingCapacityLocations = (
  locations,
  activeAssignmentCounts,
  requirementId
) =>
  locations.flatMap((location) => {
    if (["COMPLETED", "CANCELLED"].includes(location.status)) return [];

    const plainLocation = toPlainObject(location);
    const requirements = (location.requirements || [])
      .filter(
        (requirement) =>
          requirement.status !== "COMPLETED" &&
          (!requirementId || String(requirement._id) === String(requirementId))
      )
      .map((requirement) => {
        const plainRequirement = toPlainObject(requirement);
        const assignedCount =
          activeAssignmentCounts.get(
            assignmentCountKey(location._id, requirement._id)
          ) || 0;
        const requiredCount = Math.max(
          0,
          (Number(requirement.requiredCount) || 1) - assignedCount
        );
        return { ...plainRequirement, requiredCount };
      })
      .filter((requirement) => requirement.requiredCount > 0);

    return requirements.length
      ? [{ ...plainLocation, requirements }]
      : [];
  });

export const getRemainingCapacityLocations = async (locations, requirementId) => {
  await expirePastAssignments();
  const activeAssignments = await Assignment.find({
    location: { $in: locations.map((location) => location._id) },
    status: { $in: ACTIVE_ASSIGNMENT_STATUSES },
  }).select("location requirementId");
  const activeAssignmentCounts = new Map();
  for (const assignment of activeAssignments) {
    const key = assignmentCountKey(assignment.location, assignment.requirementId);
    activeAssignmentCounts.set(key, (activeAssignmentCounts.get(key) || 0) + 1);
  }

  return buildRemainingCapacityLocations(
    locations,
    activeAssignmentCounts,
    requirementId
  );
};

/**
 * Generate a proposed deployment plan across specified locations
 */
export const generateDeploymentPlan = async ({
  locationIds,
  requirementId,
  targetDate,
  userId,
  title,
  durationDays = 5,
  confirmImmediately = false,
}) => {
  if (!locationIds || !Array.isArray(locationIds) || locationIds.length === 0) {
    const error = new Error("At least one location ID is required to generate a deployment plan");
    error.statusCode = 400;
    throw error;
  }
  const assignmentDurationDays = resolveAssignmentDurationDays(durationDays);

  // Load locations and their requirements
  const locations = await Location.find({ _id: { $in: locationIds } });
  if (locations.length === 0) {
    const error = new Error("None of the specified locations were found");
    error.statusCode = 404;
    throw error;
  }

  if (requirementId) {
    if (locations.length !== 1) {
      const error = new Error("A requirement-specific plan must target exactly one location.");
      error.statusCode = 400;
      throw error;
    }
    const location = locations[0];
    if (["COMPLETED", "CANCELLED"].includes(location.status)) {
      const error = new Error("Cannot generate a plan for a completed or cancelled location.");
      error.statusCode = 409;
      throw error;
    }
    const requirement = location.requirements.id(requirementId);
    if (!requirement) {
      const error = new Error("Assignment requirement not found.");
      error.statusCode = 404;
      throw error;
    }
    if (requirement.status === "COMPLETED") {
      const error = new Error("This assignment has already been completed.");
      error.statusCode = 409;
      throw error;
    }
  }

  const matchingLocations = await getRemainingCapacityLocations(
    locations,
    requirementId
  );
  if (matchingLocations.length === 0) {
    const error = new Error(
      requirementId
        ? "This assignment is already fully staffed."
        : "All selected assignment requirements are already fully staffed."
    );
    error.statusCode = 409;
    throw error;
  }

  // Match only unfilled slots so volunteers assigned manually are preserved.
  const matchingResult = await runConstraintMatching(matchingLocations);
  const confirmedAt = confirmImmediately ? new Date() : null;

  const coordinatorProfiles = await getCoordinatorProfiles();
  const assignmentDocs = matchingResult.proposedAssignments.map((assignment) => {
    const location = locations.find((item) => item._id.toString() === assignment.locationId.toString());
    const requirement = location?.requirements.id(assignment.requirementId);
    if (!location || !requirement) {
      const error = new Error("Generated assignment references a missing location requirement.");
      error.statusCode = 500;
      throw error;
    }

    const coordinator = selectCoordinator(
      requirement,
      coordinatorProfiles,
      requirement.coordinator || userId
    );
    if (!coordinator) {
      const error = new Error(
        "A coordinator must be selected before generating assignments."
      );
      error.statusCode = 409;
      throw error;
    }
    const coordinatorId = coordinator._id || coordinator;
    requirement.coordinator = coordinatorId;
    requirement.startTime = requirement.startTime || location.shiftStart;
    requirement.endTime = requirement.endTime || location.shiftEnd;
    return {
      volunteer: assignment.volunteerId,
      location: assignment.locationId,
      requirementId: assignment.requirementId,
      coordinator: coordinatorId,
      task: assignment.task,
      startTime: requirement.startTime,
      endTime: requirement.endTime,
      durationDays: assignmentDurationDays,
      status: confirmImmediately ? "CONFIRMED" : "PROPOSED",
      ...(confirmImmediately
        ? resolveAssignmentSchedule(assignmentDurationDays, confirmedAt)
        : {}),
      matchScore: assignment.matchScore,
      scoreBreakdown: assignment.scoreBreakdown,
      isManualOverride: false,
      warnings: assignment.availabilityOverride
        ? ["Optimizer assigned this volunteer despite an availability conflict."]
        : [],
    };
  });

  const updatedLocationIds = new Set(assignmentDocs.map((assignment) => assignment.location.toString()));
  await Promise.all(
    locations
      .filter((location) => updatedLocationIds.has(location._id.toString()))
      .map((location) => location.save())
  );

  // Calculate total required headcount across all location requirements
  let totalRequiredHeadcount = 0;
  for (const loc of matchingLocations) {
    for (const req of loc.requirements) {
      if (req.status === "COMPLETED") continue;
      totalRequiredHeadcount += req.requiredCount || 1;
    }
  }

  // Create DeploymentRun document
  const run = await DeploymentRun.create({
    title: title || `Deployment Plan - ${new Date(targetDate || Date.now()).toISOString().split("T")[0]}`,
    targetDate: targetDate || locations[0].date,
    locations: matchingLocations.map((location) => location._id),
    status: confirmImmediately ? "CONFIRMED" : "PROPOSED",
    createdBy: userId,
    ...(confirmImmediately
      ? { confirmedBy: userId, confirmedAt }
      : {}),
    summary: {
      totalRequiredHeadcount,
      totalAssignedHeadcount: matchingResult.proposedAssignments.length,
      totalGaps: matchingResult.detectedSkillGaps.length,
      totalOverrides: 0,
      solver: matchingResult.stats?.engineUsed || "LOCAL_GREEDY_HEURISTIC",
      computationTimeMs: matchingResult.stats?.computationTimeMs || 0,
    },
  });

  // Persist proposed assignments with their work window and skill-matched coordinator
  if (assignmentDocs.length > 0) {
    await Assignment.insertMany(assignmentDocs.map((assignment) => ({ ...assignment, run: run._id })));
  }

  // Prepare and bulk-insert detected skill gaps
  if (matchingResult.detectedSkillGaps.length > 0) {
    const gapDocs = matchingResult.detectedSkillGaps.map((g) => ({
      run: run._id,
      location: g.locationId,
      requirementId: g.requirementId,
      task: g.task,
      requiredSkill: g.requiredSkill,
      requiredLanguage: g.requiredLanguage,
      required: g.required,
      assigned: g.assigned,
      shortage: g.shortage,
      explanation: g.explanation,
    }));
    await SkillGap.insertMany(gapDocs);
  }

  return getDeploymentPlanById(run._id);
};

/**
 * Fetch complete deployment plan with assignments and gaps
 */
export const getDeploymentPlanById = async (runId) => {
  const run = await DeploymentRun.findById(runId)
    .populate("locations")
    .populate("createdBy", "fullName email role")
    .populate("confirmedBy", "fullName email role");

  if (!run) {
    const error = new Error("Deployment run not found");
    error.statusCode = 404;
    throw error;
  }

  const [assignments, skillGaps] = await Promise.all([
    Assignment.find({ run: runId })
      .populate({
        path: "volunteer",
        populate: { path: "user", select: "fullName email role" },
      })
      .populate("location", "name address date shiftStart shiftEnd")
      .populate("coordinator", "fullName email")
      .populate("overriddenBy", "fullName email"),
    SkillGap.find({ run: runId }).populate("location", "name date shiftStart shiftEnd"),
  ]);

  return {
    run,
    assignments,
    skillGaps,
  };
};

/**
 * List all deployment runs
 */
export const listDeploymentPlans = async () => {
  return DeploymentRun.find()
    .populate("locations", "name date city")
    .populate("createdBy", "fullName email")
    .sort({ createdAt: -1 });
};

/**
 * Coordinator manual override: reassigns volunteer with logged audit trail
 */
export const manualOverrideAssignment = async ({
  runId,
  assignmentId,
  newVolunteerId,
  coordinatorId,
  overrideReason,
  overriddenConstraint,
}) => {
  await expirePastAssignments();
  if (!assignmentId || !newVolunteerId || !overrideReason) {
    const error = new Error("assignmentId, newVolunteerId, and overrideReason are required");
    error.statusCode = 400;
    throw error;
  }

  const assignment = await Assignment.findOne({ _id: assignmentId, run: runId });
  if (!assignment) {
    const error = new Error("Assignment not found for this deployment run");
    error.statusCode = 404;
    throw error;
  }
  if (assignment.status === "COMPLETED") {
    const error = new Error("Completed assignments cannot be changed.");
    error.statusCode = 409;
    throw error;
  }

  // Fetch location and specific requirement to verify non-overridable rules
  const location = await Location.findById(assignment.location);
  const requirement = location?.requirements?.id(assignment.requirementId);
  if (requirement?.status === "COMPLETED") {
    const error = new Error("Completed assignments cannot be changed.");
    error.statusCode = 409;
    throw error;
  }

  // Check safety-critical non-overridable rule
  if (requirement?.isSafetyCritical) {
    const error = new Error(
      `Non-Overridable Constraint: Task '${assignment.task}' is marked as safety-critical and cannot be manually overridden.`
    );
    error.statusCode = 403;
    throw error;
  }

  const newVolunteer = await Volunteer.findById(newVolunteerId).populate("user", "fullName email");
  if (!newVolunteer) {
    const error = new Error("Replacement volunteer profile not found");
    error.statusCode = 404;
    throw error;
  }

  // Check if replacement volunteer has constraint warnings
  const evalResult = requirement
    ? evaluateHardConstraints(
        newVolunteer,
        requirement,
        location.date,
        requirement.startTime || location.shiftStart,
        requirement.endTime || location.shiftEnd,
        undefined,
        location.endDate || location.date
      )
    : { eligible: true, failureReasons: [] };

  const warnings = evalResult.failureReasons.map(
    (reason) => `Manual override bypassed constraint: ${reason}`
  );

  // Apply override and log coordinator audit trail
  assignment.volunteer = newVolunteerId;
  assignment.coordinator = requirement?.coordinator || assignment.coordinator;
  assignment.startTime = requirement?.startTime || location?.shiftStart || assignment.startTime;
  assignment.endTime = requirement?.endTime || location?.shiftEnd || assignment.endTime;
  assignment.isManualOverride = true;
  assignment.overriddenBy = coordinatorId;
  assignment.overrideReason = overrideReason;
  assignment.overriddenConstraint =
    overriddenConstraint || (evalResult.failureReasons.join(", ") || "COORDINATOR_DISCRETION");
  assignment.overriddenAt = new Date();
  assignment.warnings = warnings;

  await assignment.save();

  // Increment override count in DeploymentRun summary
  await DeploymentRun.findByIdAndUpdate(runId, {
    $inc: { "summary.totalOverrides": 1 },
  });

  return assignment.populate([
    { path: "volunteer", populate: { path: "user", select: "fullName email" } },
    { path: "overriddenBy", select: "fullName email" },
  ]);
};

/**
 * Confirm a proposed deployment plan
 */
export const confirmDeploymentPlan = async (runId, coordinatorId) => {
  await expirePastAssignments();
  const run = await DeploymentRun.findById(runId);
  if (!run) {
    const error = new Error("Deployment run not found");
    error.statusCode = 404;
    throw error;
  }

  run.status = "CONFIRMED";
  run.confirmedBy = coordinatorId;
  run.confirmedAt = new Date();
  await run.save();

  const proposedAssignments = await Assignment.find({ run: runId, status: "PROPOSED" });
  const assignedAt = new Date();
  await Promise.all(
    proposedAssignments.map(async (assignment) => {
      Object.assign(
        assignment,
        resolveAssignmentSchedule(assignment.durationDays, assignedAt),
        { status: "CONFIRMED" }
      );
      await assignment.save();
    })
  );

  return run;
};
