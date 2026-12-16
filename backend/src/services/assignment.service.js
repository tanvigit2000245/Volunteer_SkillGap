import Assignment from "../models/Assignment.js";
import Auth from "../models/Auth.js";
import DeploymentRun from "../models/DeploymentRun.js";
import Location from "../models/Location.js";
import Volunteer from "../models/Volunteer.js";
import { calculateMatchScore, evaluateHardConstraints } from "./matching.service.js";

const ACTIVE_ASSIGNMENT_STATUSES = ["PROPOSED", "CONFIRMED"];
const ASSIGNMENT_POPULATE = [
  {
    path: "volunteer",
    populate: { path: "user", select: "fullName email role" },
  },
  { path: "coordinator", select: "fullName email" },
];

const createError = (message, statusCode) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const timeToMinutes = (time) => {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
};

export const resolveAssignmentTimes = (location, startTime, endTime) => {
  const start = startTime || location.shiftStart;
  const end = endTime || location.shiftEnd;
  const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

  if (!timePattern.test(start) || !timePattern.test(end) || timeToMinutes(start) >= timeToMinutes(end)) {
    throw createError("A valid start and end time are required; end time must be later.", 400);
  }
  if (
    timeToMinutes(start) < timeToMinutes(location.shiftStart) ||
    timeToMinutes(end) > timeToMinutes(location.shiftEnd)
  ) {
    throw createError("Assignment times must fall within the location shift.", 400);
  }

  return { startTime: start, endTime: end };
};

export const selectCoordinator = (requirement, coordinatorProfiles, fallbackCoordinator = null) => {
  const requiredSkill = (requirement.requiredSkill || "").trim().toLowerCase();
  const qualifiedProfiles = coordinatorProfiles
    .map((profile) => {
      const skill = (profile.skills || []).find(
        (item) => (item.skillName || item.skill || "").trim().toLowerCase() === requiredSkill
      );
      return skill ? { profile, proficiency: skill.proficiency || 1 } : null;
    })
    .filter(Boolean)
    .sort((left, right) => {
      const proficiencyDifference = right.proficiency - left.proficiency;
      if (proficiencyDifference !== 0) return proficiencyDifference;
      const experienceDifference = (right.profile.experienceYears || 0) - (left.profile.experienceYears || 0);
      if (experienceDifference !== 0) return experienceDifference;
      const leftName = left.profile.user?.fullName || "";
      const rightName = right.profile.user?.fullName || "";
      return leftName.localeCompare(rightName);
    });

  return qualifiedProfiles[0]?.profile.user || fallbackCoordinator;
};

export const calculateSkillMatchScore = (skillProficiency, minProficiency) => {
  if (!skillProficiency) return 0;
  return Math.min(100, Math.round((skillProficiency / Math.max(1, minProficiency || 1)) * 100));
};

export const isAvailabilityOnlyConflict = (failureReasons) =>
  failureReasons.length === 1 && failureReasons[0] === "AVAILABILITY_SHIFT_CONFLICT";

export const getCoordinatorProfiles = async () => {
  const coordinators = await Auth.find({ role: "coordinator" }).select("_id");
  if (coordinators.length === 0) return [];

  return Volunteer.find({ user: { $in: coordinators.map((user) => user._id) } })
    .populate("user", "fullName email role");
};

const getLocationAndRequirement = async (locationId, requirementId) => {
  const location = await Location.findById(locationId).populate("requirements.coordinator", "fullName email");
  if (!location) throw createError("Location not found.", 404);

  const requirement = location.requirements.id(requirementId);
  if (!requirement) throw createError("Assignment requirement not found.", 404);

  return { location, requirement };
};

const assignmentTimeOverlaps = (leftStart, leftEnd, rightStart, rightEnd) =>
  timeToMinutes(leftStart) < timeToMinutes(rightEnd) &&
  timeToMinutes(leftEnd) > timeToMinutes(rightStart);

const assignmentStartsAt = (locationDate, startTime) => {
  const date = new Date(locationDate);
  if (Number.isNaN(date.getTime()) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(startTime || "")) {
    return null;
  }
  return new Date(`${date.toISOString().slice(0, 10)}T${startTime}:00.000Z`);
};

export const assignmentWindowHasEnded = (locationDate, endTime, now = new Date()) => {
  const date = new Date(locationDate);
  if (Number.isNaN(date.getTime()) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(endTime || "")) {
    return false;
  }

  const endDateTime = new Date(
    `${date.toISOString().slice(0, 10)}T${endTime}:00.000Z`
  );
  return now.getTime() >= endDateTime.getTime();
};

export const resolveAssignmentDurationDays = (durationDays = 5) => {
  const parsedDuration = Number(durationDays);
  if (!Number.isInteger(parsedDuration) || parsedDuration < 1 || parsedDuration > 365) {
    throw createError("Assignment duration must be a whole number between 1 and 365 days.", 400);
  }

  return parsedDuration;
};

export const resolveAssignmentSchedule = (durationDays = 5, assignedAt = new Date()) => {
  const parsedDuration = resolveAssignmentDurationDays(durationDays);
  const start = new Date(assignedAt);
  if (Number.isNaN(start.getTime())) {
    throw createError("A valid assignment start time is required.", 400);
  }

  return {
    durationDays: parsedDuration,
    assignedAt: start,
    expiresAt: new Date(start.getTime() + parsedDuration * 24 * 60 * 60 * 1000),
  };
};

export const expirePastAssignments = async (now = new Date()) => {
  const activeAssignments = await Assignment.find({
    status: { $in: ACTIVE_ASSIGNMENT_STATUSES },
  }).populate("location", "date endDate shiftEnd");

  const expiredIds = activeAssignments
    .filter((assignment) => {
      if (assignment.expiresAt) return now.getTime() >= assignment.expiresAt.getTime();
      return assignment.location && assignmentWindowHasEnded(
        assignment.location.endDate || assignment.location.date,
        assignment.endTime || assignment.location.shiftEnd,
        now
      );
    })
    .map((assignment) => assignment._id);

  if (expiredIds.length > 0) {
    await Assignment.updateMany(
      { _id: { $in: expiredIds }, status: { $in: ACTIVE_ASSIGNMENT_STATUSES } },
      { $set: { status: "COMPLETED", completedAt: now } }
    );
  }
  return expiredIds.length;
};

const getOverlappingAssignments = async (volunteerId, location, startTime, endTime) => {
  const assignments = await Assignment.find({
    volunteer: volunteerId,
    status: { $in: ACTIVE_ASSIGNMENT_STATUSES },
  }).populate("location", "date endDate shiftStart shiftEnd");

  const targetDate = new Date(location.date).toISOString().slice(0, 10);
  const targetEndDate = new Date(location.endDate || location.date).toISOString().slice(0, 10);
  const targetStart = assignmentStartsAt(location.date, startTime);
  return assignments.filter((assignment) => {
    if (!assignment.location) return false;
    if (assignment.expiresAt && targetStart && targetStart < assignment.expiresAt) return true;

    const assignmentDate = new Date(assignment.location.date).toISOString().slice(0, 10);
    const assignmentEndDate = new Date(
      assignment.location.endDate || assignment.location.date
    ).toISOString().slice(0, 10);
    if (assignmentDate > targetEndDate || assignmentEndDate < targetDate) return false;
    const currentStart = assignment.startTime || assignment.location.shiftStart;
    const currentEnd = assignment.endTime || assignment.location.shiftEnd;
    return assignmentTimeOverlaps(startTime, endTime, currentStart, currentEnd);
  });
};

const getActiveRequirementAssignments = async (locationId, requirementId, startTime, endTime) => {
  const assignments = await Assignment.find({
    location: locationId,
    requirementId,
    status: { $in: ACTIVE_ASSIGNMENT_STATUSES },
  });
  return assignments.filter((assignment) => {
    const assignmentStart = assignment.startTime || startTime;
    const assignmentEnd = assignment.endTime || endTime;
    return assignmentTimeOverlaps(startTime, endTime, assignmentStart, assignmentEnd);
  });
};

const getVolunteerCandidates = async ({
  location,
  requirement,
  startTime,
  endTime,
  excludedIds,
  busyUntilByVolunteerId,
}) => {
  const volunteers = await Volunteer.find().populate("user", "fullName email role");
  return volunteers
    .filter((volunteer) => volunteer.user?.role === "volunteer")
    .map((volunteer) => {
      const evaluation = evaluateHardConstraints(
        volunteer,
        requirement,
        location.date,
        startTime,
        endTime,
        undefined,
        location.endDate || location.date
      );
      const failureReasons = [...evaluation.failureReasons];
      const assignmentBlocker = excludedIds.get(volunteer._id.toString());
      if (assignmentBlocker) failureReasons.push(assignmentBlocker);
      if (requirement.status === "COMPLETED") failureReasons.push("ASSIGNMENT_COMPLETED");

      const score = calculateMatchScore(
        volunteer,
        requirement,
        evaluation.skillProficiency,
        evaluation.languageFluency
      );
      const skillMatchScore = calculateSkillMatchScore(
        evaluation.skillProficiency,
        requirement.minProficiency
      );
      return {
        id: volunteer._id,
        name: volunteer.user.fullName,
        skills: volunteer.skills.map((skill) => ({
          name: skill.skillName || skill.skill,
          proficiency: skill.proficiency,
        })),
        skillProficiency: evaluation.skillProficiency,
        skillMatchScore,
        experienceYears: volunteer.experienceYears || 0,
        matchScore: skillMatchScore,
        isEligible: failureReasons.length === 0,
        canOverrideAvailability: isAvailabilityOnlyConflict(failureReasons),
        failureReasons,
        busyUntil:
          busyUntilByVolunteerId.get(volunteer._id.toString()) ||
          volunteer.busyUntil ||
          null,
        scoreBreakdown: score.scoreBreakdown,
      };
    })
    .sort((left, right) =>
      right.skillMatchScore - left.skillMatchScore ||
      Number(right.isEligible) - Number(left.isEligible) ||
      right.skillProficiency - left.skillProficiency ||
      right.experienceYears - left.experienceYears
    );
};

export const getRequirementAssignmentData = async ({
  locationId,
  requirementId,
  startTime,
  endTime,
}) => {
  await expirePastAssignments();
  const { location, requirement } = await getLocationAndRequirement(locationId, requirementId);
  const activeAssignments = await Assignment.find({
    location: location._id,
    requirementId: requirement._id,
    status: { $in: ACTIVE_ASSIGNMENT_STATUSES },
  });
  const hasActiveAssignments = activeAssignments.length > 0;
  const times = hasActiveAssignments && requirement.startTime && requirement.endTime
    ? resolveAssignmentTimes(location, requirement.startTime, requirement.endTime)
    : resolveAssignmentTimes(
        location,
        startTime || requirement.startTime,
        endTime || requirement.endTime
      );
  const assignments = await Assignment.find({
    location: location._id,
    requirementId: requirement._id,
    status: { $in: ACTIVE_ASSIGNMENT_STATUSES },
  })
    .populate(ASSIGNMENT_POPULATE)
    .sort({ createdAt: 1 });
  const excludedIds = new Map(
    assignments.map((assignment) => [
      assignment.volunteer?._id?.toString(),
      "ALREADY_ASSIGNED_TO_THIS_TASK",
    ])
  );
  const busyUntilByVolunteerId = new Map(
    assignments
      .filter((assignment) => assignment.expiresAt)
      .map((assignment) => [
        assignment.volunteer?._id?.toString(),
        assignment.expiresAt,
      ])
  );

  const otherAssignments = await Assignment.find({
    status: { $in: ACTIVE_ASSIGNMENT_STATUSES },
  }).populate("location", "date endDate shiftStart shiftEnd");
  const targetDate = new Date(location.date).toISOString().slice(0, 10);
  const targetEndDate = new Date(location.endDate || location.date).toISOString().slice(0, 10);
  const targetStart = assignmentStartsAt(location.date, times.startTime);
  for (const assignment of otherAssignments) {
    if (!assignment.location) continue;
    const sameRequirement =
      assignment.location._id.toString() === location._id.toString() &&
      assignment.requirementId?.toString() === requirement._id.toString();
    const holdsVolunteerUntilExpiry =
      assignment.expiresAt && targetStart && targetStart < assignment.expiresAt;
    const assignmentDate = new Date(assignment.location.date).toISOString().slice(0, 10);
    const assignmentEndDate = new Date(
      assignment.location.endDate || assignment.location.date
    ).toISOString().slice(0, 10);
    const overlapsDateRange = assignmentDate <= targetEndDate && assignmentEndDate >= targetDate;
    const conflictsWithWorkWindow = overlapsDateRange && assignmentTimeOverlaps(
        times.startTime,
        times.endTime,
        assignment.startTime || assignment.location.shiftStart,
        assignment.endTime || assignment.location.shiftEnd
      );
    if (sameRequirement || holdsVolunteerUntilExpiry || conflictsWithWorkWindow) {
      const volunteerId = assignment.volunteer.toString();
      excludedIds.set(
        volunteerId,
        sameRequirement
          ? "ALREADY_ASSIGNED_TO_THIS_TASK"
          : "VOLUNTEER_COMMITTED_TO_ACTIVE_ASSIGNMENT"
      );
      if (
        assignment.expiresAt &&
        (!busyUntilByVolunteerId.has(volunteerId) ||
          assignment.expiresAt > busyUntilByVolunteerId.get(volunteerId))
      ) {
        busyUntilByVolunteerId.set(volunteerId, assignment.expiresAt);
      }
    }
  }

  const volunteers = await getVolunteerCandidates({
    location,
    requirement,
    ...times,
    excludedIds,
    busyUntilByVolunteerId,
  });

  const overlappingAssignments = await getActiveRequirementAssignments(
    location._id,
    requirement._id,
    times.startTime,
    times.endTime
  );
  return {
    volunteers,
    assignments,
    coordinator: requirement.coordinator || null,
    requirementStatus: requirement.status,
    requiredCount: requirement.requiredCount,
    assignedCount: overlappingAssignments.length,
    startTime: times.startTime,
    endTime: times.endTime,
  };
};

export const getAdminAssignmentRoster = async (locationId, skillName = "") => {
  const location = await Location.findById(locationId);
  if (!location) throw createError("Location not found.", 404);

  const requirements = location.requirements || [];
  const requirementById = new Map(
    requirements.map((requirement) => [requirement._id.toString(), requirement])
  );
  const skills = [...new Set(
    requirements
      .map((requirement) => requirement.requiredSkill?.trim())
      .filter(Boolean)
  )];
  const normalizedSkill = skillName.trim().toLowerCase();
  if (normalizedSkill && !skills.some((skill) => skill.toLowerCase() === normalizedSkill)) {
    throw createError("Skill is not defined for this location.", 400);
  }

  const assignments = await Assignment.find({ location: location._id })
    .populate(ASSIGNMENT_POPULATE)
    .sort({ createdAt: -1 });

  const roster = assignments.flatMap((assignment) => {
    const requirement =
      requirementById.get(assignment.requirementId?.toString()) ||
      requirements.find((item) => item.task === assignment.task);
    const requiredSkill = requirement?.requiredSkill || "";
    if (normalizedSkill && requiredSkill.toLowerCase() !== normalizedSkill) return [];

    return [{
      id: assignment._id,
      volunteer: {
        id: assignment.volunteer?._id || null,
        name: assignment.volunteer?.user?.fullName || "Volunteer profile unavailable",
        email: assignment.volunteer?.user?.email || "",
        skills: (assignment.volunteer?.skills || []).map((item) => ({
          name: item.skillName || item.skill,
          proficiency: item.proficiency,
        })),
      },
      skill: requiredSkill || "Unspecified",
      task: assignment.task || requirement?.task || "Assignment",
      status: assignment.status,
      startTime: assignment.startTime || requirement?.startTime || location.shiftStart,
      endTime: assignment.endTime || requirement?.endTime || location.shiftEnd,
      durationDays: assignment.durationDays,
      assignedAt: assignment.assignedAt || assignment.createdAt,
      expiresAt: assignment.expiresAt,
      completedAt: assignment.completedAt,
    }];
  });

  return {
    location: {
      id: location._id,
      name: location.name,
      city: location.city || location.address || "",
      date: location.date,
      endDate: location.endDate || location.date,
    },
    skills,
    assignments: roster,
  };
};

export const createManualAssignment = async ({
  locationId,
  requirementId,
  volunteerId,
  startTime,
  endTime,
  durationDays = 5,
  allowAvailabilityOverride = false,
  coordinatorId: assigningUserId,
}) => {
  await expirePastAssignments();
  const { location, requirement } = await getLocationAndRequirement(locationId, requirementId);
  if (location.status === "COMPLETED" || location.status === "CANCELLED") {
    throw createError("Cannot assign volunteers to a completed or cancelled location.", 409);
  }
  if (requirement.status === "COMPLETED") {
    throw createError("This assignment has already been completed.", 409);
  }

  const times = resolveAssignmentTimes(location, startTime, endTime);
  const assignmentSchedule = resolveAssignmentSchedule(durationDays);
  const volunteer = await Volunteer.findById(volunteerId).populate("user", "fullName role");
  if (!volunteer || volunteer.user?.role !== "volunteer") {
    throw createError("Volunteer profile not found.", 404);
  }

  const evaluation = evaluateHardConstraints(
    volunteer,
    requirement,
    location.date,
    times.startTime,
    times.endTime,
    undefined,
    location.endDate || location.date
  );
  const availabilityOverride =
    allowAvailabilityOverride &&
    isAvailabilityOnlyConflict(evaluation.failureReasons);
  if (!evaluation.eligible && !availabilityOverride) {
    throw createError(
      `Volunteer is not eligible: ${evaluation.failureReasons.join(", ")}.`,
      409
    );
  }

  const conflicts = await getOverlappingAssignments(
    volunteer._id,
    location,
    times.startTime,
    times.endTime
  );
  if (conflicts.length > 0) {
    throw createError("Volunteer is already committed to another active assignment.", 409);
  }

  const activeRequirementAssignments = await Assignment.find({
    location: location._id,
    requirementId: requirement._id,
    status: { $in: ACTIVE_ASSIGNMENT_STATUSES },
  });
  const currentAssignments = activeRequirementAssignments.filter((assignment) =>
    assignmentTimeOverlaps(
      times.startTime,
      times.endTime,
      assignment.startTime || times.startTime,
      assignment.endTime || times.endTime
    )
  );
  if (currentAssignments.length >= requirement.requiredCount) {
    throw createError("This assignment already has all required volunteers.", 409);
  }

  if (
    requirement.startTime &&
    requirement.endTime &&
    (requirement.startTime !== times.startTime || requirement.endTime !== times.endTime) &&
    activeRequirementAssignments.length > 0
  ) {
    throw createError("Assignment times cannot change while volunteers are assigned.", 409);
  }

  let coordinator = requirement.coordinator?._id || requirement.coordinator;
  if (!coordinator) {
    const selectedCoordinator = selectCoordinator(
      requirement,
      await getCoordinatorProfiles(),
      assigningUserId
    );
    if (!selectedCoordinator) {
      throw createError(
        "A coordinator must be selected before assigning volunteers.",
        409
      );
    }
    coordinator = selectedCoordinator._id || selectedCoordinator;
    requirement.coordinator = coordinator;
  }
  requirement.startTime = times.startTime;
  requirement.endTime = times.endTime;
  await location.save();

  let run = await DeploymentRun.findOne({
    locations: location._id,
    manualRequirementId: requirement._id,
    isManual: true,
    status: { $in: ["PROPOSED", "CONFIRMED"] },
  }).sort({ createdAt: -1 });
  let assignment = run
    ? await Assignment.findOne({ run: run._id, volunteer: volunteer._id })
    : null;
  if (assignment && assignment.status === "COMPLETED") {
    run = null;
    assignment = null;
  }
  if (!run) {
    run = await DeploymentRun.create({
      title: `Manual Assignment - ${location.name} - ${requirement.task}`,
      targetDate: location.date,
      locations: [location._id],
      isManual: true,
      manualRequirementId: requirement._id,
      status: "PROPOSED",
      createdBy: assigningUserId,
      summary: {
        totalRequiredHeadcount: requirement.requiredCount,
        totalAssignedHeadcount: 0,
      },
    });
  }

  const assignmentData = {
    run: run._id,
    volunteer: volunteer._id,
    location: location._id,
    requirementId: requirement._id,
    coordinator,
    task: requirement.task,
    startTime: times.startTime,
    endTime: times.endTime,
    ...assignmentSchedule,
    status: "CONFIRMED",
    matchScore: calculateMatchScore(
      volunteer,
      requirement,
      evaluation.skillProficiency,
      evaluation.languageFluency
    ).matchScore,
    isManualOverride: false,
    warnings: availabilityOverride
      ? ["Coordinator assigned volunteer despite an availability conflict."]
      : [],
  };

  if (assignment && assignment.status !== "CANCELLED") {
    throw createError("Volunteer already has an assignment in this task.", 409);
  }
  if (assignment) {
    Object.assign(assignment, assignmentData);
    await assignment.save();
  } else {
    assignment = await Assignment.create(assignmentData);
  }

  run.summary.totalAssignedHeadcount += 1;
  await run.save();
  return assignment.populate(ASSIGNMENT_POPULATE);
};

export const deassignVolunteer = async (assignmentId) => {
  await expirePastAssignments();
  const assignment = await Assignment.findById(assignmentId);
  if (!assignment) throw createError("Assignment not found.", 404);
  if (assignment.status === "COMPLETED") {
    throw createError("Completed assignments cannot be changed.", 409);
  }
  if (!ACTIVE_ASSIGNMENT_STATUSES.includes(assignment.status)) {
    throw createError("Volunteer is not currently assigned to this task.", 409);
  }

  const { requirement } = await getLocationAndRequirement(assignment.location, assignment.requirementId);
  if (requirement.status === "COMPLETED") {
    throw createError("Completed assignments cannot be changed.", 409);
  }

  assignment.status = "CANCELLED";
  await assignment.save();
  await DeploymentRun.findByIdAndUpdate(assignment.run, {
    $inc: { "summary.totalAssignedHeadcount": -1 },
  });
  return assignment.populate(ASSIGNMENT_POPULATE);
};

export const completeRequirement = async (locationId, requirementId) => {
  const { location, requirement } = await getLocationAndRequirement(locationId, requirementId);
  if (requirement.status === "COMPLETED") {
    throw createError("This assignment is already completed.", 409);
  }

  const completedAt = new Date();
  requirement.status = "COMPLETED";
  await location.save();
  const result = await Assignment.updateMany(
    {
      location: location._id,
      requirementId: requirement._id,
      status: { $in: ACTIVE_ASSIGNMENT_STATUSES },
    },
    { $set: { status: "COMPLETED", completedAt } }
  );
  return {
    locationId,
    requirementId,
    status: requirement.status,
    completedAt,
    completedAssignmentCount: result.modifiedCount,
  };
};
