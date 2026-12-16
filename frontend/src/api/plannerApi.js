
import api from "./axiosInstance";

export const previewMatching = async (locationIds, requirementId) => {
  const response = await api.post("/planner/match", { locationIds, requirementId });
  return response.data;
};

export const generateDeploymentPlan = async (planData) => {
  const response = await api.post("/planner/generate", planData);
  return response.data;
};

export const getDeploymentRuns = async () => {
  const response = await api.get("/planner/runs");
  return response.data;
};

export const getDeploymentPlan = async (runId) => {
  const response = await api.get(`/planner/runs/${runId}`);
  return response.data;
};

export const overrideAssignment = async (data) => {
  const response = await api.post("/planner/override", data);
  return response.data;
};

export const confirmDeployment = async (runId) => {
  const response = await api.post(`/planner/confirm/${runId}`);
  return response.data;
};

export const getAssignmentCandidates = async (
  locationId,
  requirementId,
  startTime,
  endTime
) => {
  const response = await api.get(
    `/planner/locations/${locationId}/requirements/${requirementId}/candidates`,
    { params: { startTime, endTime } }
  );
  return response.data;
};

export const getAdminAssignmentRoster = async (locationId, skill) => {
  const response = await api.get("/planner/admin/assignment-roster", {
    params: { locationId, skill: skill || undefined },
  });
  return response.data;
};

export const assignVolunteerToRequirement = async (assignmentData) => {
  const response = await api.post("/planner/assignments", assignmentData);
  return response.data;
};

export const deassignVolunteer = async (assignmentId) => {
  const response = await api.patch(`/planner/assignments/${assignmentId}/deassign`);
  return response.data;
};

export const completeAssignmentRequirement = async (locationId, requirementId) => {
  const response = await api.patch(
    `/planner/locations/${locationId}/requirements/${requirementId}/complete`
  );
  return response.data;
};

export const getLocationCandidates = async (locationId) => {
  const response = await api.get(`/planner/candidates/${locationId}`);
  return response.data;
};

export const assignVolunteer = async (data) => {
  const response = await api.post("/planner/assign", data);
  return response.data;
};

export const assignBestCandidates = async (locationId) => {
  const response = await api.post("/planner/assign-best", { locationId });
  return response.data;
};

export const rejectVolunteerAssignment = async (data) => {
  const response = await api.post("/planner/reject", data);
  return response.data;
};
