import {
  completeRequirement,
  createManualAssignment,
  deassignVolunteer,
  getRequirementAssignmentData,
} from "../services/assignment.service.js";

const sendAssignmentError = (res, error, fallbackMessage) => {
  console.error(`${fallbackMessage}:`, error.message);
  return res.status(error.statusCode || 500).json({
    success: false,
    message: error.message || fallbackMessage,
  });
};

export const getCandidates = async (req, res) => {
  try {
    const data = await getRequirementAssignmentData({
      locationId: req.params.locationId,
      requirementId: req.params.requirementId,
      startTime: req.query.startTime,
      endTime: req.query.endTime,
    });
    return res.status(200).json({
      success: true,
      message: "Assignment candidates retrieved successfully",
      data,
    });
  } catch (error) {
    return sendAssignmentError(res, error, "Failed to retrieve assignment candidates");
  }
};

export const assignVolunteer = async (req, res) => {
  try {
    const assignment = await createManualAssignment({
      ...req.body,
      coordinatorId: req.user.id,
    });
    return res.status(201).json({
      success: true,
      message: "Volunteer assigned successfully",
      data: assignment,
    });
  } catch (error) {
    return sendAssignmentError(res, error, "Failed to assign volunteer");
  }
};

export const deassign = async (req, res) => {
  try {
    const assignment = await deassignVolunteer(req.params.assignmentId);
    return res.status(200).json({
      success: true,
      message: "Volunteer deassigned successfully",
      data: assignment,
    });
  } catch (error) {
    return sendAssignmentError(res, error, "Failed to deassign volunteer");
  }
};

export const complete = async (req, res) => {
  try {
    const data = await completeRequirement(req.params.locationId, req.params.requirementId);
    return res.status(200).json({
      success: true,
      message: "Assignment marked as completed",
      data,
    });
  } catch (error) {
    return sendAssignmentError(res, error, "Failed to complete assignment");
  }
};
