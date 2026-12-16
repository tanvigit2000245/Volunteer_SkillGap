import Location from "../models/Location.js";
import Assignment from "../models/Assignment.js";
import DeploymentRun from "../models/DeploymentRun.js";
import { expirePastAssignments } from "./assignment.service.js";

/**
 * Checks whether a location's inclusive end date and daily shift have passed.
 */
export const isDeploymentOver = (date, shiftEnd, endDate = date, now = new Date()) => {
  if (!date || !(endDate || date)) return false;
  const d = new Date(endDate || date);
  if (isNaN(d.getTime())) return false;

  const dateStr = d.toISOString().split("T")[0]; // "YYYY-MM-DD"
  const endTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(shiftEnd || "")
    ? shiftEnd
    : "17:00";
  const shiftEndTimestamp = new Date(`${dateStr}T${endTime}:00.000Z`);

  return now.getTime() >= shiftEndTimestamp.getTime();
};

const getLocationEndDate = (location) => location.endDate || location.date;

export const reopenCompletedLocations = async (now = new Date()) => {
  const startOfUtcDay = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  );
  const completedLocations = await Location.find({
    status: "COMPLETED",
    $or: [
      { endDate: { $gte: startOfUtcDay } },
      { endDate: { $in: [null] }, date: { $gte: startOfUtcDay } },
    ],
  });
  const locationsToReopen = completedLocations
    .map((location) => {
      const startDate = new Date(location.date);
      if (Number.isNaN(startDate.getTime())) return null;

      const startDateText = startDate.toISOString().split("T")[0];
      const startTime = location.shiftStart;
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(startTime || "")) return null;

      const startTimestamp = new Date(`${startDateText}T${startTime}:00.000Z`);
      if (isDeploymentOver(location.date, location.shiftEnd, getLocationEndDate(location), now)) {
        return null;
      }

      return {
        location,
        status: now.getTime() >= startTimestamp.getTime() ? "ACTIVE" : "UPCOMING",
      };
    })
    .filter(Boolean);

  await Promise.all(
    locationsToReopen.map(({ location, status }) =>
      Location.updateOne({ _id: location._id }, { $set: { status } })
    )
  );

  return locationsToReopen.length;
};

export const reopenCompletedAssignments = async (now = new Date()) => {
  const completedAssignments = await Assignment.find({
    status: "COMPLETED",
    expiresAt: { $gt: now },
  }).populate("location", "status requirements");
  const assignmentIds = completedAssignments
    .filter((assignment) => {
      const location = assignment.location;
      if (!location || location.status === "CANCELLED" || !assignment.requirementId) return false;

      const requirement = (location.requirements || []).find(
        (item) => String(item._id) === String(assignment.requirementId)
      );
      return requirement && requirement.status !== "COMPLETED";
    })
    .map((assignment) => assignment._id);

  if (assignmentIds.length > 0) {
    await Assignment.updateMany(
      {
        _id: { $in: assignmentIds },
        status: "COMPLETED",
        expiresAt: { $gt: now },
      },
      {
        $set: { status: "CONFIRMED" },
        $unset: { completedAt: "" },
      }
    );
  }

  return assignmentIds.length;
};

export const selectLocationsForDashboard = (locations, now = new Date()) => {
  const activeLocations = [];
  const cancelledLocations = [];
  const expiredLocations = [];

  for (const location of locations) {
    if (location.status === "CANCELLED") {
      cancelledLocations.push(location);
    } else if (
      location.status === "COMPLETED" ||
      isDeploymentOver(location.date, location.shiftEnd, getLocationEndDate(location), now)
    ) {
      expiredLocations.push(location);
    } else {
      activeLocations.push(location);
    }
  }

  expiredLocations.sort(
    (left, right) =>
      new Date(getLocationEndDate(right)).getTime() -
      new Date(getLocationEndDate(left)).getTime()
  );
  return [...activeLocations, ...cancelledLocations, ...expiredLocations.slice(0, 5)].sort(
    (left, right) =>
      new Date(getLocationEndDate(right)).getTime() -
      new Date(getLocationEndDate(left)).getTime()
  );
};

/**
 * Expires assignments by their configured duration and marks past locations completed.
 */
export const releaseExpiredAssignments = async (now = new Date()) => {
  const reopenedLocationsCount = await reopenCompletedLocations(now);
  const reopenedAssignmentsCount = await reopenCompletedAssignments(now);
  const releasedCount = await expirePastAssignments(now);
  const activeLocations = await Location.find({
    status: { $in: ["UPCOMING", "ACTIVE"] },
  });
  const expiredLocationIds = activeLocations
    .filter((location) =>
      isDeploymentOver(location.date, location.shiftEnd, getLocationEndDate(location), now)
    )
    .map((location) => location._id);

  if (expiredLocationIds.length > 0) {
    await Location.updateMany(
      { _id: { $in: expiredLocationIds } },
      { $set: { status: "COMPLETED" } }
    );
  }

  return {
    releasedCount,
    completedLocationsCount: expiredLocationIds.length,
    reopenedLocationsCount,
    reopenedAssignmentsCount,
  };
};

/**
 * Create a new service location with optional operational requirements
 */
export const createLocation = async (data) => {
  const locationData = { ...data, endDate: data.endDate || data.date };
  if (new Date(locationData.endDate) < new Date(locationData.date)) {
    const error = new Error("The ending date cannot be before the starting date.");
    error.statusCode = 400;
    throw error;
  }
  return Location.create(locationData);
};

export const withActiveAssignmentCounts = (locations, assignments) => {
  const counts = new Map();
  for (const assignment of assignments) {
    if (!assignment.location || !assignment.requirementId) continue;
    const key = `${assignment.location.toString()}:${assignment.requirementId.toString()}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }

  return locations.map((location) => {
    const data = typeof location.toObject === "function" ? location.toObject() : location;
    return {
      ...data,
      requirements: (data.requirements || []).map((requirement) => {
        const key = `${location._id || location.id}:${requirement._id}`;
        return {
          ...requirement,
          activeAssignedCount: counts.get(key) || 0,
        };
      }),
    };
  });
};

/**
 * Get all locations with filtering and date sorting
 */
export const getAllLocations = async (query = {}) => {
  // Automatically release volunteers and update past locations
  await releaseExpiredAssignments();

  const { status, city, date, page = 1, limit = 20 } = query;

  const filter = {};

  if (status) {
    filter.status = status;
  }

  if (city) {
    filter.city = { $regex: new RegExp(city, "i") };
  }

  if (date) {
    const targetDate = new Date(date);
    const nextDate = new Date(date);
    nextDate.setUTCDate(nextDate.getUTCDate() + 1);
    filter.date = { $lt: nextDate };
    filter.$and = [
      {
        $or: [
          { endDate: { $gte: targetDate } },
          { endDate: { $in: [null] }, date: { $gte: targetDate } },
        ],
      },
    ];
  }

  let selectedLocations;
  if (!status) {
    const [activeLocations, cancelledLocations, expiredLocations, legacyExpiredLocations] = await Promise.all([
      Location.find({
        ...filter,
        status: { $in: ["UPCOMING", "ACTIVE"] },
      }).sort({ date: -1, createdAt: -1 }),
      Location.find({ ...filter, status: "CANCELLED" }).sort({ date: -1, createdAt: -1 }),
      Location.find({
        ...filter,
        status: "COMPLETED",
        endDate: { $exists: true, $ne: null },
      })
        .sort({ endDate: -1, date: -1, createdAt: -1 })
        .limit(5),
      Location.find({ ...filter, status: "COMPLETED", endDate: { $in: [null] } })
        .sort({ date: -1, createdAt: -1 })
        .limit(5),
    ]);
    selectedLocations = selectLocationsForDashboard([
      ...activeLocations,
      ...cancelledLocations,
      ...expiredLocations,
      ...legacyExpiredLocations,
    ]);
  } else {
    const matchingLocations = await Location.find(filter).sort({ date: -1, createdAt: -1 });
    selectedLocations = selectLocationsForDashboard(matchingLocations);
  }
  const total = selectedLocations.length;
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const hasPagination = query.page !== undefined || query.limit !== undefined;
  const locations = hasPagination
    ? selectedLocations.slice((pageNum - 1) * limitNum, pageNum * limitNum)
    : selectedLocations;
  const assignments = locations.length > 0
    ? await Assignment.find({
        location: { $in: locations.map((location) => location._id) },
        status: { $in: ["PROPOSED", "CONFIRMED"] },
      }).select("location requirementId").lean()
    : [];

  // Enrich each location with real database assignment metrics
  const locIds = locations.map((l) => l._id);
  const activeAssignments = await Assignment.find({
    location: { $in: locIds },
    status: { $in: ["PROPOSED", "CONFIRMED"] },
  });

  const countByLoc = new Map();
  for (const a of activeAssignments) {
    const lid = a.location.toString();
    countByLoc.set(lid, (countByLoc.get(lid) || 0) + 1);
  }

  const enrichedLocations = locations.map((loc) => {
    const locObj = loc.toObject ? loc.toObject() : loc;
    const assignedCount = countByLoc.get(loc._id.toString()) || 0;
    const totalRequired = (loc.requirements || []).reduce((s, r) => s + (r.requiredCount || 1), 0) || 1;
    const coverage = assignedCount > 0 ? Math.min(100, Math.round((assignedCount / totalRequired) * 100)) : 0;
    return {
      ...locObj,
      assignedCount,
      totalRequired,
      coverage,
      isSiteFull: assignedCount >= totalRequired,
    };
  });

  return {
    locations: withActiveAssignmentCounts(enrichedLocations, assignments),
    pagination: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: hasPagination ? Math.ceil(total / limitNum) : 1,
    },
  };
};

/**
 * Get a specific location by ID
 */
export const getLocationById = async (id) => {
  return Location.findById(id);
};

/**
 * Update location details
 */
export const updateLocation = async (id, data) => {
  const currentLocation = await Location.findById(id);
  if (!currentLocation) return null;

  const startDate = data.date || currentLocation.date;
  const endDate = data.endDate || currentLocation.endDate || startDate;
  if (new Date(endDate) < new Date(startDate)) {
    const error = new Error("The ending date cannot be before the starting date.");
    error.statusCode = 400;
    throw error;
  }

  return Location.findByIdAndUpdate(id, { $set: data }, { new: true, runValidators: true });
};

/**
 * Delete a location
 */
export const deleteLocation = async (id) => {
  const location = await Location.findById(id);
  if (!location) return null;

  const locationAssignments = await Assignment.find({ location: id })
    .select("run")
    .lean();
  const activeAssignmentFilter = {
    location: id,
    status: { $in: ["PROPOSED", "CONFIRMED"] },
  };
  await Assignment.updateMany(activeAssignmentFilter, {
    $set: { status: "CANCELLED" },
  });

  const runIds = new Set(
    locationAssignments
      .map((assignment) => assignment.run?.toString())
      .filter(Boolean)
  );
  for (const runId of runIds) {
    const activeAssignmentCount = await Assignment.countDocuments({
      run: runId,
      status: { $in: ["PROPOSED", "CONFIRMED"] },
    });
    await DeploymentRun.updateOne(
      { _id: runId },
      { $set: { "summary.totalAssignedHeadcount": activeAssignmentCount } }
    );
  }

  return Location.findByIdAndDelete(id);
};

/**
 * Add a new operational requirement to an existing location
 */
export const addRequirement = async (locationId, requirementData) => {
  const location = await Location.findById(locationId);
  if (!location) {
    const error = new Error("Location not found");
    error.statusCode = 404;
    throw error;
  }

  location.requirements.push(requirementData);
  await location.save();
  return location;
};

/**
 * Update a requirement in a location
 */
export const updateRequirement = async (locationId, requirementId, updateData) => {
  const location = await Location.findById(locationId);
  if (!location) {
    const error = new Error("Location not found");
    error.statusCode = 404;
    throw error;
  }

  const reqDoc = location.requirements.id(requirementId);
  if (!reqDoc) {
    const error = new Error("Requirement not found in this location");
    error.statusCode = 404;
    throw error;
  }

  const updates = { ...updateData };
  if (updates.requiredCount !== undefined) {
    if (!Number.isInteger(updates.requiredCount) || updates.requiredCount < 1) {
      const error = new Error("requiredCount must be a whole number greater than zero.");
      error.statusCode = 400;
      throw error;
    }
    if (reqDoc.status === "COMPLETED") {
      const error = new Error("Completed assignments cannot be changed.");
      error.statusCode = 409;
      throw error;
    }

    await expirePastAssignments();
    const activeAssignments = await Assignment.find({
      location: locationId,
      requirementId,
      status: { $in: ["PROPOSED", "CONFIRMED"] },
    }).select("expiresAt");
    if (updates.requiredCount < activeAssignments.length) {
      const error = new Error("Required volunteer count cannot be lower than the active assignments.");
      error.statusCode = 409;
      throw error;
    }
  }

  Object.assign(reqDoc, updates);
  await location.save();
  return location;
};

/**
 * Remove a requirement from a location
 */
export const removeRequirement = async (locationId, requirementId) => {
  const location = await Location.findById(locationId);
  if (!location) {
    const error = new Error("Location not found");
    error.statusCode = 404;
    throw error;
  }

  location.requirements.pull({ _id: requirementId });
  await location.save();
  return location;
};
