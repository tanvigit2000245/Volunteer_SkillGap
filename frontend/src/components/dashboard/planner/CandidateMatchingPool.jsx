import React, { useEffect, useState } from 'react';
import { Clock3, Loader2, Users, UserRoundCheck } from 'lucide-react';
import { getAssignmentCandidates } from '../../../api/plannerApi';

const EMPTY_ASSIGNMENTS = [];
const DAY_IN_MS = 24 * 60 * 60 * 1000;

const formatReleaseCountdown = (expiresAt, now) => {
  const expiry = new Date(expiresAt);
  if (Number.isNaN(expiry.getTime())) return 'release date unavailable';

  const daysRemaining = Math.max(0, Math.ceil((expiry.getTime() - now) / DAY_IN_MS));
  if (daysRemaining === 0) return `free now (${expiry.toLocaleString()})`;
  return `free in ${daysRemaining} day${daysRemaining === 1 ? '' : 's'} (${expiry.toLocaleString()})`;
};

const getVolunteerBusyMessage = (volunteer, now) => {
  const reason = volunteer.failureReasons.find((item) =>
    ['ALREADY_ASSIGNED_TO_THIS_TASK', 'VOLUNTEER_COMMITTED_TO_ACTIVE_ASSIGNMENT'].includes(item)
  );
  if (!reason) return '';

  const message = reason === 'ALREADY_ASSIGNED_TO_THIS_TASK'
    ? 'Already assigned to this task'
    : 'Already engaged in another assignment';
  return volunteer.busyUntil
    ? now === null
      ? `${message}; release date ${new Date(volunteer.busyUntil).toLocaleString()}.`
      : `${message}; ${formatReleaseCountdown(volunteer.busyUntil, now)}.`
    : `${message}.`;
};

const CandidateMatchingPool = ({
  locations,
  selectedLocationId,
  selectedRequirementId,
  assignmentStartTime,
  assignmentEndTime,
  setAssignmentStartTime,
  setAssignmentEndTime,
  handleAssignCandidate,
  handleDeassignVolunteer,
  handleCompleteRequirement,
  handleAutoFillSkillGap,
  handleUpdateRequiredCount,
  handleUpdateAssignmentProgress,
  isGeneratingPlan,
  isCoordinator,
}) => {
  const [poolResult, setPoolResult] = useState({ key: '', data: null, error: '' });
  const [pendingAction, setPendingAction] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [currentTime, setCurrentTime] = useState(null);
  const [durationDays, setDurationDays] = useState(5);
  const [requiredCountDraftState, setRequiredCountDraftState] = useState({ key: '', value: '' });
  const [savingRequiredCount, setSavingRequiredCount] = useState(false);

  const selectedLocation = locations.find((location) => location.id === selectedLocationId);
  const selectedRequirement = selectedLocation?.requirements.find(
    (requirement) => String(requirement._id) === String(selectedRequirementId)
  );
  const requiredCountKey = `${selectedLocationId}:${selectedRequirementId}:${selectedRequirement?.requiredCount || 1}`;
  const requiredCountDraft = requiredCountDraftState.key === requiredCountKey
    ? requiredCountDraftState.value
    : String(selectedRequirement?.requiredCount || 1);
  const startTime = assignmentStartTime || selectedLocation?.shiftStart || '09:00';
  const endTime = assignmentEndTime || selectedLocation?.shiftEnd || '17:00';
  const requestKey = [
    selectedLocationId,
    selectedRequirementId,
    startTime,
    endTime,
    refreshKey,
  ].join(':');
  const assignmentData = poolResult.key === requestKey ? poolResult.data : null;
  const assignedVolunteers = assignmentData?.assignments || EMPTY_ASSIGNMENTS;
  const poolError = poolResult.key === requestKey ? poolResult.error : '';
  const loadingPool = isCoordinator && Boolean(selectedLocationId && selectedRequirementId) &&
    poolResult.key !== requestKey;
  const isCompleted =
    selectedRequirement?.status === 'COMPLETED' ||
    assignmentData?.requirementStatus === 'COMPLETED';
  const isAtCapacity =
    assignmentData && assignmentData.assignedCount >= assignmentData.requiredCount;
  const hasActiveAssignments = assignedVolunteers.some((item) =>
    ['PROPOSED', 'CONFIRMED'].includes(item.status)
  );

  useEffect(() => {
    const initializeTimer = window.setTimeout(() => setCurrentTime(Date.now()), 0);
    const timer = window.setInterval(() => setCurrentTime(Date.now()), 60_000);
    return () => {
      window.clearTimeout(initializeTimer);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!selectedLocationId || !selectedRequirementId) {
      return undefined;
    }
    if (!isCoordinator) {
      return undefined;
    }

    let active = true;
    getAssignmentCandidates(
      selectedLocationId,
      selectedRequirementId,
      startTime,
      endTime
    )
      .then((response) => {
        if (active) {
          setPoolResult({ key: requestKey, data: response.data, error: '' });
          setAssignmentStartTime(response.data.startTime);
          setAssignmentEndTime(response.data.endTime);
          handleUpdateAssignmentProgress(
            selectedLocationId,
            selectedRequirementId,
            response.data.assignedCount
          );
        }
      })
      .catch((error) => {
        if (active) {
          setPoolResult({
            key: requestKey,
            data: null,
            error: error?.response?.data?.message || error.message || 'Failed to load eligible volunteers.',
          });
        }
      });

    return () => {
      active = false;
    };
  }, [
    selectedLocationId,
    selectedRequirementId,
    startTime,
    endTime,
    requestKey,
    refreshKey,
    isCoordinator,
    setAssignmentStartTime,
    setAssignmentEndTime,
    handleUpdateAssignmentProgress,
  ]);

  useEffect(() => {
    const nextExpiry = assignedVolunteers
      .map((assignment) => {
        if (assignment.expiresAt) return new Date(assignment.expiresAt).getTime();
        const date = new Date(selectedLocation?.rawData?.date);
        const endTime = assignment.endTime || selectedLocation?.shiftEnd;
        if (Number.isNaN(date.getTime()) || !endTime) return Number.NaN;
        const locationDate = date.toISOString().slice(0, 10);
        return new Date(`${locationDate}T${endTime}:00.000Z`).getTime();
      })
      .filter((expiry) => Number.isFinite(expiry))
      .sort((left, right) => left - right)[0];
    if (!nextExpiry) return undefined;

    const timeout = window.setTimeout(
      () => setRefreshKey((current) => current + 1),
      Math.max(0, Math.min(nextExpiry - Date.now() + 250, 2147483647))
    );
    return () => window.clearTimeout(timeout);
  }, [assignedVolunteers, selectedLocation]);

  const assignVolunteer = async (volunteerId, allowAvailabilityOverride = false) => {
    setPendingAction(volunteerId);
    const assigned = await handleAssignCandidate(
      volunteerId,
      selectedLocationId,
      Number(durationDays),
      allowAvailabilityOverride
    );
    setPendingAction('');
    if (assigned) setRefreshKey((current) => current + 1);
  };

  const deassignVolunteer = async (assignmentId) => {
    setPendingAction(assignmentId);
    const deassigned = await handleDeassignVolunteer(assignmentId);
    setPendingAction('');
    if (deassigned) setRefreshKey((current) => current + 1);
  };

  const completeAssignment = async () => {
    setPendingAction('complete');
    const completed = await handleCompleteRequirement(selectedLocationId, selectedRequirementId);
    setPendingAction('');
    if (completed) setRefreshKey((current) => current + 1);
  };

  const saveRequiredCount = async () => {
    const requiredCount = Number(requiredCountDraft);
    if (!Number.isInteger(requiredCount) || requiredCount < 1) return;

    setSavingRequiredCount(true);
    const updated = await handleUpdateRequiredCount(
      selectedLocationId,
      selectedRequirementId,
      requiredCount
    );
    setSavingRequiredCount(false);
    if (updated) {
      setRequiredCountDraftState({
        key: requiredCountKey,
        value: String(requiredCount),
      });
      setRefreshKey((current) => current + 1);
    }
  };

  if (!selectedLocation || !selectedRequirement) {
    return (
      <div className="lg:col-span-7 bg-white rounded-3xl p-8 text-center shadow-sm border border-slate-100">
        <Users size={36} className="text-slate-300 mx-auto mb-3" />
        <p className="text-slate-600 font-semibold">Select a location and assignment to view eligible volunteers.</p>
      </div>
    );
  }
  if (!isCoordinator) {
    return (
      <div className="lg:col-span-7 bg-white rounded-3xl p-8 text-center shadow-sm border border-slate-100">
        <p className="text-slate-600 font-semibold">Assignment management is available to coordinators.</p>
      </div>
    );
  }

  const volunteers = assignmentData?.volunteers || [];
  const coordinatorName =
    assignmentData?.coordinator?.fullName || 'Selected when the first volunteer is assigned';

  return (
    <div className="lg:col-span-7 space-y-4">
      <div className="bg-white rounded-3xl p-5 shadow-sm border border-slate-100">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              {selectedRequirement.task}
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              {selectedLocation.name} · Required skill: <strong>{selectedRequirement.requiredSkill}</strong>
            </p>
          </div>
          {isCompleted ? (
            <span className="px-3 py-1 rounded-full bg-slate-100 text-slate-600 text-xs font-bold">COMPLETED</span>
          ) : isCoordinator ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleAutoFillSkillGap}
                disabled={
                  loadingPool ||
                  pendingAction !== '' ||
                  isGeneratingPlan ||
                  isAtCapacity
                }
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isGeneratingPlan
                  ? <><Loader2 size={14} className="animate-spin" /> Assigning…</>
                  : <><Users size={14} /> Auto-assign best matches</>}
              </button>
              <button
                type="button"
                onClick={completeAssignment}
                disabled={pendingAction !== '' || isGeneratingPlan}
                className="px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 text-xs font-bold hover:bg-emerald-100 disabled:opacity-50"
              >
                Mark assignment complete
              </button>
            </div>
          ) : null}
        </div>

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="text-xs font-semibold text-slate-600">
            Work starts
            <span className="mt-1 flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2">
              <Clock3 size={14} className="text-slate-400" />
              <input
                type="time"
                min={selectedLocation.shiftStart}
                max={selectedLocation.shiftEnd}
                value={startTime}
                onChange={(event) => setAssignmentStartTime(event.target.value)}
                disabled={!isCoordinator || isCompleted || hasActiveAssignments}
                className="w-full outline-none font-medium text-slate-800"
              />
            </span>
          </label>
          <label className="text-xs font-semibold text-slate-600">
            Work ends
            <span className="mt-1 flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2">
              <Clock3 size={14} className="text-slate-400" />
              <input
                type="time"
                min={selectedLocation.shiftStart}
                max={selectedLocation.shiftEnd}
                value={endTime}
                onChange={(event) => setAssignmentEndTime(event.target.value)}
                disabled={!isCoordinator || isCompleted || hasActiveAssignments}
                className="w-full outline-none font-medium text-slate-800"
              />
            </span>
          </label>
          <label className="text-xs font-semibold text-slate-600">
            Assignment duration (days)
            <input
              type="number"
              min="1"
              max="365"
              step="1"
              value={durationDays}
              onChange={(event) => setDurationDays(event.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-medium text-slate-800"
              aria-describedby="assignment-duration-help"
            />
            <span id="assignment-duration-help" className="mt-1 block text-[10px] font-normal text-slate-400">
              Countdown starts when this volunteer is assigned.
            </span>
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-xs font-semibold text-slate-600">
            Volunteers needed
            <input
              type="number"
              min="1"
              step="1"
              value={requiredCountDraft}
              onChange={(event) => setRequiredCountDraftState({
                key: requiredCountKey,
                value: event.target.value,
              })}
              disabled={isCompleted || savingRequiredCount}
              className="mt-1 block w-28 rounded-xl border border-slate-200 px-3 py-2 font-medium text-slate-800 disabled:bg-slate-100"
            />
          </label>
          <button
            type="button"
            onClick={saveRequiredCount}
            disabled={
              isCompleted ||
              savingRequiredCount ||
              !Number.isInteger(Number(requiredCountDraft)) ||
              Number(requiredCountDraft) < 1 ||
              Number(requiredCountDraft) === Number(assignmentData?.requiredCount || selectedRequirement.requiredCount)
            }
            className="rounded-xl border border-indigo-200 px-3 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
          >
            {savingRequiredCount ? 'Saving…' : 'Save volunteer target'}
          </button>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>Coordinator: <strong className="text-slate-700">{coordinatorName}</strong></span>
          <span>
            Volunteers: <strong className="text-slate-700">
              {assignmentData?.assignedCount || 0}/{assignmentData?.requiredCount || selectedRequirement.requiredCount}
            </strong>
          </span>
        </div>
        {poolError && <p role="alert" className="mt-3 text-xs text-rose-600">{poolError}</p>}
      </div>

      <section className="bg-white rounded-3xl p-5 shadow-sm border border-slate-100">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
            <UserRoundCheck size={16} className="text-indigo-600" />
            Assigned Volunteers
          </h3>
          {loadingPool && <Loader2 size={16} className="animate-spin text-indigo-500" />}
        </div>

        {assignedVolunteers.length === 0 ? (
          <p className="text-xs text-slate-400">No volunteers assigned to this task yet.</p>
        ) : (
          <div className="space-y-2">
            {assignedVolunteers.map((assignment) => {
              const volunteerName = assignment.volunteer?.user?.fullName || 'Volunteer';
              const assignmentCoordinator =
                assignment.coordinator?.fullName || coordinatorName;
              const isActive = ['PROPOSED', 'CONFIRMED'].includes(assignment.status);

              return (
                <div key={assignment._id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-2xl bg-slate-50 border border-slate-100 p-3">
                  <div>
                    <p className="text-sm font-bold text-slate-800">{volunteerName}</p>
                    <p className="text-[11px] text-slate-500">
                      {assignment.startTime || startTime}–{assignment.endTime || endTime}
                      {' · '}Coordinator: {assignmentCoordinator}
                      {' · '}{assignment.durationDays} days
                      {' · '}{isActive ? 'ENGAGED' : assignment.status}
                      {isActive && assignment.expiresAt &&
                        ` · ${formatReleaseCountdown(assignment.expiresAt, currentTime)}`}
                    </p>
                    {assignment.warnings?.length > 0 && (
                      <p className="mt-1 text-[11px] font-medium text-amber-700">
                        {assignment.warnings.join(' ')}
                      </p>
                    )}
                  </div>
                  {isCoordinator && isActive && !isCompleted && (
                    <button
                      type="button"
                      onClick={() => deassignVolunteer(assignment._id)}
                      disabled={pendingAction !== ''}
                      className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 text-[11px] font-bold hover:bg-rose-50 disabled:opacity-50"
                    >
                      {pendingAction === assignment._id ? 'Updating…' : 'Deassign'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-base font-bold text-slate-900">
            Volunteers ranked by skill match ({volunteers.length})
          </h3>
          {!isCompleted && isAtCapacity && <span className="text-[11px] font-bold text-emerald-700">Assignment fully staffed</span>}
        </div>

        {loadingPool ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 size={26} className="animate-spin text-indigo-500" />
            <span className="ml-3 text-sm text-slate-400">Checking skills and availability…</span>
          </div>
        ) : volunteers.length === 0 ? (
          <div className="bg-white rounded-3xl p-7 text-center shadow-sm border border-slate-100">
            <Users size={32} className="text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-600">
              {isCompleted ? 'This assignment is complete.' : 'No volunteer profiles are available.'}
            </p>
          </div>
        ) : (
          volunteers.map((volunteer) => (
            <article key={volunteer.id} className="bg-white rounded-3xl p-4 shadow-sm border border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="font-bold text-slate-900">{volunteer.name}</h4>
                  <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 text-[10px] font-extrabold">
                    {volunteer.skillMatchScore}% SKILL MATCH
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  {volunteer.experienceYears} years experience · Skill proficiency {volunteer.skillProficiency}/5
                </p>
                {!volunteer.isEligible && (
                  <p className="mt-1 text-[11px] font-medium text-amber-700">
                    {getVolunteerBusyMessage(volunteer, currentTime) ||
                      (volunteer.canOverrideAvailability
                        ? 'Availability does not cover this shift; coordinator override is available.'
                        : `Cannot assign: ${volunteer.failureReasons.map((reason) => reason.toLowerCase().replace(/_/g, ' ')).join(' · ')}`)}
                  </p>
                )}
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {volunteer.skills.map((skill) => (
                    <span key={skill.name} className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px]">
                      {skill.name} · {skill.proficiency}/5
                    </span>
                  ))}
                </div>
              </div>
              {isCoordinator && !isCompleted && (
                <button
                  type="button"
                  onClick={() => assignVolunteer(volunteer.id, volunteer.canOverrideAvailability)}
                  disabled={
                    pendingAction !== '' ||
                    !Number.isInteger(Number(durationDays)) ||
                    Number(durationDays) < 1 ||
                    Number(durationDays) > 365 ||
                    isAtCapacity ||
                    !(volunteer.isEligible || volunteer.canOverrideAvailability)
                  }
                  className="px-5 py-2.5 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {pendingAction === volunteer.id
                    ? 'Assigning…'
                    : isAtCapacity
                      ? 'Assignment fully staffed'
                      : !(volunteer.isEligible || volunteer.canOverrideAvailability)
                        ? 'Not eligible'
                    : volunteer.canOverrideAvailability
                      ? 'Assign despite availability'
                      : 'Assign volunteer'}
                </button>
              )}
            </article>
          ))
        )}
      </section>
    </div>
  );
};

export default CandidateMatchingPool;
