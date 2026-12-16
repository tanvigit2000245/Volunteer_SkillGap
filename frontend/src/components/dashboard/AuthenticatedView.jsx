import React, { useState, useEffect, useContext, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import PlannerTab from './planner/PlannerTab.jsx';
import LocationsTab from './locations/LocationsTab.jsx';
import VolunteersTab from './volunteers/VolunteersTab.jsx';
import ReportsTab from './reports/ReportsTab.jsx';
import AdminTab from './admin/AdminTab.jsx';
import AssignmentRosterTab from './admin/AssignmentRosterTab.jsx';
import VolunteerProfileTab from './volunteers/VolunteerProfileTab.jsx';
import DashboardLayout from './layout/DashboardLayout.jsx';
import MetricsCards from './overview/MetricsCards.jsx';
import OptimizationResults from './planner/OptimizationResults.jsx';
import CreateLocationModal from './locations/CreateLocationModal.jsx';
import { AuthContext } from '../../context/authContextInstance.js';
import { getAllLocations, createLocation, updateRequirement } from '../../api/locationApi';
import { getAllVolunteers, getMyProfile, updateMyProfile, createVolunteerProfile } from '../../api/volunteerApi';
import {
  assignVolunteerToRequirement,
  completeAssignmentRequirement,
  deassignVolunteer,
  previewMatching,
  generateDeploymentPlan,
  getDeploymentRuns,
} from '../../api/plannerApi';
import { exportExcel, exportPDF } from '../../api/reportApi';
import { getAllUsers, updateUserRole } from '../../api/authApi';
import { createSkill, getAllSkills } from '../../api/skillApi';




// ─── Helper: build tag pills from location DB data ────────────────────────────
function buildTags(loc) {
  const tags = [];
  const hasCritical = loc.requirements?.some((r) => r.isSafetyCritical);
  const tier = hasCritical ? 3 : loc.requirements?.length > 1 ? 2 : 1;
  tags.push({
    label: `Level: Tier ${tier}`,
    color: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  });
  const langReq = loc.requirements?.find((r) => r.requiredLanguage)?.requiredLanguage;
  if (langReq) {
    tags.push({ label: `${langReq} Required`, color: 'bg-emerald-50 text-emerald-700 border-emerald-200' });
  } else {
    tags.push({ label: 'No Lang. Req.', color: 'bg-slate-50 text-slate-600 border-slate-200' });
  }
  if (loc.requirements?.some((r) => r.minMobilityLevel === 'High' || r.minMobilityLevel === 'FULL')) {
    tags.push({ label: 'High Mobility', color: 'bg-amber-50 text-amber-700 border-amber-200' });
  }
  return tags;
}

// ─── Helper: map raw DB location → UI location object ────────────────────────
function mapDbLocation(l, coveragePct = 0, hasAlert = false, alertMessage = '') {
  const initials = (l.name || '')
    .split(' ')
    .map((w) => w[0])
    .join('')
    .slice(0, 3)
    .toUpperCase();
  return {
    id: l._id || l.id,
    siteCode: l.siteCode || `${initials}-${String(l._id || '').slice(-3).toUpperCase()}`,
    name: l.name,
    city: l.city || l.address || '',
    startDate: l.date,
    endDate: l.endDate || l.date,
    shiftStart: l.shiftStart,
    shiftEnd: l.shiftEnd,
    coverage: coveragePct,
    hasAlert,
    alertMessage,
    tags: buildTags(l),
    requirements: l.requirements || [],
    status: l.status || 'UPCOMING',
    rawData: l,
  };
}

const getLocationDateValue = (rawDate) => {
  const dateText = typeof rawDate === 'string' ? rawDate : '';
  if (/^\d{4}-\d{2}-\d{2}(?:T00:00:00(?:\.000)?Z)?$/.test(dateText)) {
    return dateText.slice(0, 10);
  }

  const date = new Date(rawDate);
  if (Number.isNaN(date.getTime())) return '';
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
};

const getTodayDateInputValue = () => {
  const date = new Date();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
};

const INITIAL_LOCATION_DATE = getTodayDateInputValue();

const getShiftCategory = (location) => {
  const match = /^([01]\d|2[0-3]):[0-5]\d$/.exec(location.shiftStart || '');
  if (!match) return '';
  const startHour = Number(match[1]);
  if (startHour >= 18 || startHour < 6) return 'Night Emergency';
  return startHour < 12 ? 'Morning Shift' : 'Afternoon Shift';
};

const filterLocationsForView = (locations, filters) =>
  locations.filter((location) => {
    const rawStartDate = location.rawData?.date || location.startDate || location.date;
    const rawEndDate = location.rawData?.endDate || location.endDate || rawStartDate;
    const startDate = getLocationDateValue(rawStartDate);
    const endDate = getLocationDateValue(rawEndDate);
    if (filters.date && (filters.date < startDate || filters.date > endDate)) {
      return false;
    }
    if (filters.region !== 'All Regions' && location.city !== filters.region) return false;
    if (filters.shift !== 'All Shifts' && getShiftCategory(location) !== filters.shift) return false;
    return true;
  });

const calculateStaffingCoverage = (locations) => {
  const requirements = locations.flatMap((location) => location.requirements || []);
  const requiredSlots = requirements.reduce(
    (total, requirement) => total + Math.max(1, Number(requirement.requiredCount) || 1),
    0
  );
  if (requiredSlots === 0) return 0;

  const staffedSlots = requirements.reduce((total, requirement) => {
    const requiredCount = Math.max(1, Number(requirement.requiredCount) || 1);
    const staffedCount = requirement.status === 'COMPLETED'
      ? requiredCount
      : Math.min(requiredCount, Number(requirement.activeAssignedCount) || 0);
    return total + staffedCount;
  }, 0);
  return Math.round((staffedSlots / requiredSlots) * 100);
};

// ─── Helper: map raw DB volunteer → UI candidate object ───────────────────────
function mapDbVolunteer(vol, idx) {
  const volName = vol.user?.fullName || `Volunteer ${idx + 1}`;
  const volSkills = (vol.skills || []).map((s) =>
    (s.skill || s.skillName || '').toUpperCase()
  ).filter(Boolean);
  const volLangs = (vol.languages || []).map((l) => l.language || '').filter(Boolean);
  const exp = vol.experienceYears || 0;
  const allTags = [...volSkills, ...volLangs].slice(0, 4);
  const score = Math.min(99, Math.max(60, 70 + (vol.skills?.length || 0) * 5 + exp));
  const scoreColor =
    score >= 95 ? 'bg-[#10b981] text-white' :
      score >= 88 ? 'bg-[#06b6d4] text-white' :
        score >= 80 ? 'bg-[#3b82f6] text-white' :
          'bg-[#f59e0b] text-white';
  return {
    id: vol._id,
    name: volName,
    title: `${volSkills[0] || 'Trained Volunteer'} • ${exp}y Exp`,
    matchScore: score,
    scoreColor,
    initials: volName.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase(),
    skills: allTags.length > 0 ? allTags : ['VOLUNTEER'],
    status: 'available',
    assignedTo: null,
    type: idx < Math.ceil((vol.skills?.length || 1) / 2) ? 'eligible' : 'suitable',
    rawData: vol,
  };
}

// ═══════════════════════════════════════════════════════════════════════════════
export default function AuthenticatedView() {
  const { user, logout } = useContext(AuthContext);
  const navigate = useNavigate();

  // ── Tab state ──────────────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState('planner');

  // ── Filter bar ────────────────────────────────────────────────────────────
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedRegion, setSelectedRegion] = useState('All Regions');
  const [selectedShift, setSelectedShift] = useState('All Shifts');
  const [appliedFilters, setAppliedFilters] = useState(() => ({
    date: '',
    region: 'All Regions',
    shift: 'All Shifts',
  }));
  const [candidateFilter, setCandidateFilter] = useState('eligible');

  // ── Metrics ───────────────────────────────────────────────────────────────
  const [metrics, setMetrics] = useState({
    totalVolunteers: 0,
    activeSkillGaps: 0,
  });

  // ── Data ──────────────────────────────────────────────────────────────────
  const [locations, setLocations] = useState([]);
  const locationsRef = useRef(locations);
  const [selectedLocationId, setSelectedLocationId] = useState('');
  const [selectedRequirementId, setSelectedRequirementId] = useState('');
  const [assignmentStartTime, setAssignmentStartTime] = useState('');
  const [assignmentEndTime, setAssignmentEndTime] = useState('');
  const [candidates, setCandidates] = useState([]);
  const [usersList, setUsersList] = useState([]);
  const [deploymentRuns, setDeploymentRuns] = useState([]);
  const [selectedReportRunId, setSelectedReportRunId] = useState('');
  const [exportingFormat, setExportingFormat] = useState('');
  const [loadingReportRuns, setLoadingReportRuns] = useState(false);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [loadingLocations, setLoadingLocations] = useState(true);
  const [loadingCandidates, setLoadingCandidates] = useState(true);
  const [isGeneratingPlan, setIsGeneratingPlan] = useState(false);
  const [assignmentDataVersion, setAssignmentDataVersion] = useState(0);
  const autoAssigningRequirementRef = useRef('');

  // ── Volunteer profile ─────────────────────────────────────────────────────
  const [volunteerProfile, setVolunteerProfile] = useState({
    skills: [],
    languages: [],
    mobilityLevel: 'Medium',
    experienceYears: 0,
  });
  const [newSkillInput, setNewSkillInput] = useState({ skill: '', proficiency: 3 });
  const [savingSkills, setSavingSkills] = useState(false);

  // ── Optimization engine ───────────────────────────────────────────────────
  const [optimizationResult, setOptimizationResult] = useState(null);
  const [showRecommendations, setShowRecommendations] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);

  // ── UI helpers ─────────────────────────────────────────────────────────────
  const [toast, setToast] = useState(null);
  const showToast = useCallback((message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3500);
  }, []);

  const [isLocationModalOpen, setIsLocationModalOpen] = useState(false);
  const [newLocationForm, setNewLocationForm] = useState({
    name: '',
    address: '',
    city: '',
    startDate: INITIAL_LOCATION_DATE,
    endDate: INITIAL_LOCATION_DATE,
    shiftStart: '09:00',
    shiftEnd: '17:00',
    requiredSkills: '',
    requiredSkillsList: [],
    requiredVolunteers: 4,
    tier: 'Tier 2',
  });
  const [minimumLocationDate, setMinimumLocationDate] = useState('');
  const [availableSkills, setAvailableSkills] = useState([]);
  const [loadingSkills, setLoadingSkills] = useState(false);

  // ── Role helpers ──────────────────────────────────────────────────────────
  const isAdmin = user?.role === 'admin';
  const isCoordinator = user?.role === 'coordinator' || isAdmin;
  const isVolunteer = user?.role === 'volunteer';

  const handleOpenLocationModal = async () => {
    const today = getTodayDateInputValue();
    setMinimumLocationDate(today);
    setNewLocationForm((current) => ({
      ...current,
      startDate: current.startDate < today ? today : current.startDate,
      endDate: current.endDate < today ? today : current.endDate,
    }));
    setIsLocationModalOpen(true);
    setLoadingSkills(true);
    try {
      const response = await getAllSkills();
      setAvailableSkills(response?.data || []);
    } catch (err) {
      showToast(`Failed to load skills: ${err?.response?.data?.message || err.message}`, 'error');
    } finally {
      setLoadingSkills(false);
    }
  };

  useEffect(() => {
    const updateMinimumDate = () => setMinimumLocationDate(getTodayDateInputValue());
    const initialUpdate = window.setTimeout(updateMinimumDate, 0);
    const dailyUpdate = window.setInterval(updateMinimumDate, 60_000);
    return () => {
      window.clearTimeout(initialUpdate);
      window.clearInterval(dailyUpdate);
    };
  }, []);

  const handleAddCustomSkill = async (name) => {
    const response = await createSkill(name);
    const skillName = response?.data?.name || name;
    setAvailableSkills((currentSkills) =>
      currentSkills.some((skill) => skill.toLowerCase() === skillName.toLowerCase())
        ? currentSkills
        : [...currentSkills, skillName].sort((a, b) => a.localeCompare(b))
    );
    return skillName;
  };

  // ── Main data-fetch effect ─────────────────────────────────────────────────
  useEffect(() => {
    let isMounted = true;

    const load = async () => {
      // 1 ── Locations
      try {
        setLoadingLocations(true);
        const locRes = await getAllLocations();
        const dbLocations = locRes?.data || [];
        if (isMounted) {
          const mapped = dbLocations.map((l) => mapDbLocation(l, 0, false, ''));
          setLocations(mapped);
          const firstLocation = mapped.find(
            (location) =>
              !['COMPLETED', 'CANCELLED'].includes(location.status) &&
              location.requirements.some((requirement) => requirement.status !== 'COMPLETED')
          );
          const firstRequirement = firstLocation?.requirements.find(
            (requirement) => requirement.status !== 'COMPLETED'
          );
          if (firstLocation) {
            setSelectedLocationId((current) => current || firstLocation.id);
            setSelectedRequirementId((current) => current || firstRequirement?._id || '');
            setAssignmentStartTime((current) => current || firstRequirement?.startTime || firstLocation.shiftStart || '09:00');
            setAssignmentEndTime((current) => current || firstRequirement?.endTime || firstLocation.shiftEnd || '17:00');
          }
        }
      } catch (err) {
        console.error('Failed to load locations:', err);
      } finally {
        if (isMounted) setLoadingLocations(false);
      }

      // 2 ── Volunteers
      if (isAdmin || isCoordinator) {
        try {
          setLoadingCandidates(true);
          const volRes = await getAllVolunteers();
          const dbVols = volRes?.data || [];
          if (isMounted) {
            const mapped = dbVols.map((v, i) => mapDbVolunteer(v, i));

            setCandidates(mapped);

            setMetrics((prev) => ({
              ...prev,
              totalVolunteers: dbVols.length,
            }));
          }
        } catch (err) {
          console.error('Failed to load volunteers:', err);
        } finally {
          if (isMounted) setLoadingCandidates(false);
        }
      } else {
        setLoadingCandidates(false);
      }

      // 3 ── Admin: users
      if (isAdmin) {
        try {
          setLoadingUsers(true);
          const usersRes = await getAllUsers();
          if (isMounted && usersRes?.data) setUsersList(usersRes.data);
        } catch (err) {
          console.error('Failed to load users:', err);
        } finally {
          if (isMounted) setLoadingUsers(false);
        }
      }

      // 4 ── Coordinator: deployment plans
      if (isCoordinator) {
        try {
          if (isMounted) setLoadingReportRuns(true);
          const runsRes = await getDeploymentRuns();
          if (isMounted && runsRes?.data) {
            setDeploymentRuns(runsRes.data);
            setSelectedReportRunId((current) => current || (runsRes.data[0]?._id || runsRes.data[0]?.id || ''));
          }
        } catch (err) {
          console.error('Failed to load deployment runs:', err);
        } finally {
          if (isMounted) setLoadingReportRuns(false);
        }
      }

      // 5 ── Volunteer: own profile
      if (isVolunteer) {
        try {
          const profRes = await getMyProfile();
          if (isMounted && profRes?.data) {
            setVolunteerProfile({
              skills: profRes.data.skills || [],
              languages: profRes.data.languages || [],
              mobilityLevel: profRes.data.mobilityLevel || 'Medium',
              experienceYears: profRes.data.experienceYears || 0,
            });
          }
        } catch { /* Ignore optional profile fetch failures. */ }
      }
    };

    load();

    return () => { isMounted = false; };
  }, [isAdmin, isCoordinator, isVolunteer]);

  useEffect(() => {
    locationsRef.current = locations;
  }, [locations]);

  // Analyze the selected assignment only; unrelated tasks should not appear in its plan.
  useEffect(() => {
    if (!isCoordinator) return undefined;

    let active = true;
    const selectedLocation = locationsRef.current.find(
      (location) => String(location.id) === String(selectedLocationId)
    );
    const locationIsVisible =
      selectedLocation &&
      filterLocationsForView([selectedLocation], appliedFilters).length > 0;
    const selectedRequirement = locationIsVisible
      ? selectedLocation.requirements.find(
          (requirement) => String(requirement._id) === String(selectedRequirementId)
        )
      : null;
    const requiredCount = Math.max(
      1,
      Number(selectedRequirement?.requiredCount) || 1
    );
    const assignedCount = Number(selectedRequirement?.activeAssignedCount) || 0;

    if (
      !selectedLocation ||
      !selectedRequirement ||
      selectedRequirement.status === 'COMPLETED' ||
      assignedCount >= requiredCount
    ) {
      setOptimizationResult(null);
      setShowRecommendations(false);
      setMetrics((prev) => ({ ...prev, activeSkillGaps: 0 }));
      setIsUpdating(false);
      return () => {
        active = false;
      };
    }

    setIsUpdating(true);
    previewMatching([selectedLocation.id], selectedRequirement._id)
      .then((res) => {
        const data = res?.data;
        if (!active || !data) return;
        setOptimizationResult(data);
        setMetrics((prev) => ({
          ...prev,
          activeSkillGaps: data.stats?.totalGaps ?? data.detectedSkillGaps?.length ?? 0,
        }));
        setShowRecommendations(true);
      })
      .catch((error) => {
        if (active) {
          console.error('Failed to refresh dashboard analysis:', error);
          showToast(`Could not update dashboard analysis: ${error?.response?.data?.message || error.message}`, 'error');
        }
      })
      .finally(() => {
        if (active) setIsUpdating(false);
      });

    return () => {
      active = false;
    };
  }, [
    locations,
    isCoordinator,
    appliedFilters,
    selectedLocationId,
    selectedRequirementId,
    showToast,
  ]);

  // ── Admin: Toggle coordinator ──────────────────────────────────────────────
  const handleToggleCoordinator = async (targetUser) => {
    const newRole = targetUser.role === 'coordinator' ? 'volunteer' : 'coordinator';
    try {
      await updateUserRole(targetUser._id, newRole);
      setUsersList((prev) => prev.map((u) => (u._id === targetUser._id ? { ...u, role: newRole } : u)));
      showToast(
        newRole === 'coordinator'
          ? `Promoted ${targetUser.fullName} to Coordinator!`
          : `Removed Coordinator role from ${targetUser.fullName}.`
      );
    } catch (e) {
      showToast(`Error updating role: ${e?.response?.data?.message || e.message}`, 'error');
    }
  };

  // ── Volunteer: skill management ───────────────────────────────────────────
  const handleAddSkill = () => {
    if (!newSkillInput.skill.trim()) return;
    setVolunteerProfile((prev) => ({
      ...prev,
      skills: [...prev.skills, { skill: newSkillInput.skill.trim(), proficiency: Number(newSkillInput.proficiency) }],
    }));
    setNewSkillInput({ skill: '', proficiency: 3 });
  };

  const handleRemoveSkill = (index) => {
    setVolunteerProfile((prev) => ({ ...prev, skills: prev.skills.filter((_, i) => i !== index) }));
  };

  const handleSaveVolunteerProfile = async () => {
    setSavingSkills(true);
    try {
      await updateMyProfile(volunteerProfile);
      showToast('Skills and profile saved to backend!');
    } catch {
      try {
        await createVolunteerProfile(volunteerProfile);
        showToast('Volunteer profile created!');
      } catch (err2) {
        showToast(`Save failed: ${err2?.response?.data?.message || err2.message}`, 'error');
      }
    } finally {
      setSavingSkills(false);
    }
  };

  // ── Apply dashboard filters and refresh analysis ───────────────────────────
  const handleUpdateView = () => {
    const filters = {
      date: selectedDate,
      region: selectedRegion,
      shift: selectedShift,
    };
    const filteredLocations = filterLocationsForView(locations, filters);
    const selectedLocationIsVisible = filteredLocations.some(
      (location) => String(location.id) === String(selectedLocationId)
    );

    setAppliedFilters(filters);
    setShowRecommendations(false);
    if (!selectedLocationIsVisible) {
      const firstLocation = filteredLocations[0];
      const firstRequirement = firstLocation?.requirements.find(
        (requirement) => requirement.status !== 'COMPLETED'
      );
      setSelectedLocationId(firstLocation?.id || '');
      setSelectedRequirementId(firstRequirement?._id || '');
      setAssignmentStartTime(firstRequirement?.startTime || firstLocation?.shiftStart || '');
      setAssignmentEndTime(firstRequirement?.endTime || firstLocation?.shiftEnd || '');
    }

    if (filteredLocations.length === 0) {
      showToast('No locations match the selected date, region, and shift.', 'error');
    }
  };

  // ── Manual assign candidate ────────────────────────────────────────────────
  const handleAssignCandidate = (candidateId, locationId, durationDays, allowAvailabilityOverride) => {
    return assignVolunteerToRequirement({
      volunteerId: candidateId,
      locationId,
      requirementId: selectedRequirementId,
      startTime: assignmentStartTime,
      endTime: assignmentEndTime,
      durationDays,
      allowAvailabilityOverride,
    })
      .then(() => {
        showToast('Volunteer assigned successfully.');
        return true;
      })
      .catch((error) => {
        showToast(`Failed to assign volunteer: ${error?.response?.data?.message || error.message}`, 'error');
        return false;
      });
  };

  const handleDeassignVolunteer = async (assignmentId) => {
    try {
      await deassignVolunteer(assignmentId);
      showToast('Volunteer deassigned.');
      return true;
    } catch (error) {
      showToast(`Failed to deassign volunteer: ${error?.response?.data?.message || error.message}`, 'error');
      return false;
    }
  };

  const handleCompleteRequirement = async (locationId, requirementId) => {
    try {
      await completeAssignmentRequirement(locationId, requirementId);
      setOptimizationResult(null);
      setShowRecommendations(false);
      const location = locations.find((item) => item.id === locationId);
      const nextRequirement = location && !['COMPLETED', 'CANCELLED'].includes(location.status)
        ? location.requirements.find(
            (requirement) =>
              String(requirement._id) !== String(requirementId) &&
              requirement.status !== 'COMPLETED'
          )
        : null;
      setLocations((currentLocations) =>
        currentLocations.map((location) =>
          location.id === locationId
            ? {
                ...location,
                requirements: location.requirements.map((requirement) =>
                  String(requirement._id) === String(requirementId)
                    ? { ...requirement, status: 'COMPLETED' }
                    : requirement
                ),
              }
            : location
        )
      );
      setSelectedRequirementId(nextRequirement?._id || '');
      setAssignmentStartTime(nextRequirement?.startTime || location?.shiftStart || '');
      setAssignmentEndTime(nextRequirement?.endTime || location?.shiftEnd || '');
      showToast('Assignment marked as completed.');
      return true;
    } catch (error) {
      showToast(`Failed to complete assignment: ${error?.response?.data?.message || error.message}`, 'error');
      return false;
    }
  };

  const handleUpdateRequiredCount = async (locationId, requirementId, requiredCount) => {
    try {
      await updateRequirement(locationId, requirementId, { requiredCount });
      setLocations((currentLocations) =>
        currentLocations.map((location) =>
          location.id === locationId
            ? {
                ...location,
                requirements: location.requirements.map((requirement) =>
                  String(requirement._id) === String(requirementId)
                    ? { ...requirement, requiredCount }
                    : requirement
                ),
              }
            : location
        )
      );
      setOptimizationResult(null);
      setShowRecommendations(false);
      showToast(`Volunteer target updated to ${requiredCount}.`);
      return true;
    } catch (error) {
      showToast(`Failed to update volunteer target: ${error?.response?.data?.message || error.message}`, 'error');
      return false;
    }
  };

  const handleUpdateAssignmentProgress = useCallback(
    (locationId, requirementId, assignedCount) => {
      const count = Math.max(0, Number(assignedCount) || 0);
      setLocations((currentLocations) =>
        currentLocations.map((location) => {
          if (location.id !== locationId) return location;
          const requirement = location.requirements.find(
            (item) => String(item._id) === String(requirementId)
          );
          if (requirement?.activeAssignedCount === count) return location;
          return {
            ...location,
            requirements: location.requirements.map((item) =>
              String(item._id) === String(requirementId)
                ? { ...item, activeAssignedCount: count }
                : item
            ),
          };
        })
      );
    },
    []
  );

  const handleSelectLocation = (location) => {
    const requirement = location.requirements.find((item) => item.status !== 'COMPLETED');
    setOptimizationResult(null);
    setShowRecommendations(false);
    setSelectedLocationId(location.id);
    setSelectedRequirementId(requirement?._id || '');
    setAssignmentStartTime(requirement?.startTime || location.shiftStart || '09:00');
    setAssignmentEndTime(requirement?.endTime || location.shiftEnd || '17:00');
  };

  const handleSelectRequirement = (location, requirement) => {
    setOptimizationResult(null);
    setShowRecommendations(false);
    setSelectedLocationId(location.id);
    setSelectedRequirementId(requirement._id);
    setAssignmentStartTime(requirement.startTime || location.shiftStart || '09:00');
    setAssignmentEndTime(requirement.endTime || location.shiftEnd || '17:00');
  };

  async function autoAssignRequirement(selectedLocation, selectedRequirement) {
    if (!isCoordinator || !selectedLocation || !selectedRequirement) return;
    if (selectedRequirement.status === 'COMPLETED') return;

    const requiredCount = Math.max(1, Number(selectedRequirement.requiredCount) || 1);
    const assignedCount = Number(selectedRequirement.activeAssignedCount) || 0;
    if (assignedCount >= requiredCount) return;

    const assignmentKey = `${selectedLocation.id}:${selectedRequirement._id}`;
    if (autoAssigningRequirementRef.current) {
      if (autoAssigningRequirementRef.current === assignmentKey) return;
      showToast('An assignment is already being generated. Please wait and select again.', 'error');
      return;
    }

    autoAssigningRequirementRef.current = assignmentKey;
    setIsGeneratingPlan(true);
    try {
      const res = await generateDeploymentPlan({
        locationIds: [selectedLocation.id],
        requirementId: selectedRequirement._id,
        confirmImmediately: true,
        title: `Deployment Plan - ${selectedLocation.name} - ${selectedRequirement.task}`,
        targetDate: selectedLocation.rawData?.date || selectedLocation.date,
      });
      const result = res?.data;
      const run = result?.run || result;
      if (run?._id) {
        setDeploymentRuns((prev) => [run, ...prev.filter((item) => item._id !== run._id)]);
      }

      const gaps = result?.skillGaps || [];
      const assigned = result?.assignments?.length || 0;
      const selectedGap = gaps.find(
        (gap) => String(gap.requirementId?._id || gap.requirementId) === String(selectedRequirement._id)
      );
      const gapExplanation = selectedGap?.explanation?.description;
      showToast(
        assigned
          ? `Automatically assigned ${assigned} best-match volunteer${assigned === 1 ? '' : 's'} to ${selectedRequirement.task}.`
          : `No eligible volunteers could be assigned to ${selectedRequirement.task}.${gapExplanation ? ` ${gapExplanation}` : ''}`,
        assigned ? 'success' : 'error'
      );

      try {
        const locationsResponse = await getAllLocations();
        setLocations((locationsResponse?.data || []).map((location) => {
          const mappedLocation = mapDbLocation(location);
          const locationGaps = gaps.filter(
            (gap) => String(gap.location?._id || gap.location) === String(mappedLocation.id)
          );
          return {
            ...mappedLocation,
            hasAlert: locationGaps.length > 0,
            alertMessage: locationGaps
              .map((gap) => `${gap.requiredSkill}: ${gap.explanation?.description || `Short ${gap.shortage} volunteer(s).`}`)
              .join(' '),
          };
        }));
        setMetrics((prev) => ({ ...prev, activeSkillGaps: gaps.length }));
        setAssignmentDataVersion((version) => version + 1);
      } catch (refreshError) {
        showToast(
          `Assignment was processed, but the dashboard could not refresh: ${refreshError?.response?.data?.message || refreshError.message}`,
          'error'
        );
      }
    } catch (e) {
      showToast(`Automatic assignment failed: ${e?.response?.data?.message || e.message}`, 'error');
    } finally {
      autoAssigningRequirementRef.current = '';
      setIsGeneratingPlan(false);
    }
  };

  // ── Auto-resolve the selected assignment's skill gap ──────────────────────
  const handleAutoFillSkillGap = async () => {
    const selectedLocation = locations.find(
      (location) => String(location.id) === String(selectedLocationId)
    );
    const selectedRequirement = selectedLocation?.requirements.find(
      (requirement) => String(requirement._id) === String(selectedRequirementId)
    );
    if (!selectedLocation || !selectedRequirement) {
      showToast('Select an active assignment before generating a deployment plan.', 'error');
      return;
    }
    await autoAssignRequirement(selectedLocation, selectedRequirement);
  };

  // ── Create location ────────────────────────────────────────────────────────
  const handleCreateLocation = async (e) => {
    e.preventDefault();
    if (!newLocationForm.name) return;

    const skillsToSubmit = [...(newLocationForm.requiredSkillsList || [])];
    for (const part of (newLocationForm.requiredSkills || '').split(',')) {
      const skill = part.trim();
      if (skill && !skillsToSubmit.some((existing) => existing.toLowerCase() === skill.toLowerCase())) {
        skillsToSubmit.push(skill);
      }
    }
    if (skillsToSubmit.length === 0) {
      showToast('Please add at least one required skill.', 'error');
      return;
    }
    if (
      !newLocationForm.startDate ||
      !newLocationForm.endDate ||
      newLocationForm.endDate < newLocationForm.startDate
    ) {
      showToast('Choose an ending date on or after the starting date.', 'error');
      return;
    }
    if (newLocationForm.startDate < getTodayDateInputValue()) {
      showToast('The starting date cannot be in the past.', 'error');
      return;
    }

    const totalVolunteers = Math.max(1, Number(newLocationForm.requiredVolunteers) || 1);
    const baseCount = Math.floor(totalVolunteers / skillsToSubmit.length);
    const remainder = totalVolunteers % skillsToSubmit.length;
    const requirements = skillsToSubmit.map((skill, index) => ({
      task: `${skill} Support`,
      requiredSkill: skill,
      requiredCount: Math.max(1, baseCount + (index < remainder ? 1 : 0)),
      isSafetyCritical: newLocationForm.tier === 'Tier 3',
      minProficiency: 3,
    }));

    try {
      const created = await createLocation({
        name: newLocationForm.name,
        address: newLocationForm.address || newLocationForm.city || 'Community Center',
        city: newLocationForm.city || 'Unknown City',
        date: newLocationForm.startDate,
        endDate: newLocationForm.endDate,
        shiftStart: newLocationForm.shiftStart,
        shiftEnd: newLocationForm.shiftEnd,
        requirements,
      });
      const newLoc = mapDbLocation(
        created?.data || {
          _id: Date.now().toString(),
          ...newLocationForm,
          date: newLocationForm.startDate,
          requirements,
        },
        0,
        true,
        `Need ${totalVolunteers} volunteer(s) with ${skillsToSubmit.join(', ')}.`
      );
      setLocations((prev) => [newLoc, ...prev]);
      setIsLocationModalOpen(false);
      setNewLocationForm({
        name: '',
        address: '',
        city: '',
        startDate: getTodayDateInputValue(),
        endDate: getTodayDateInputValue(),
        shiftStart: '09:00',
        shiftEnd: '17:00',
        requiredSkills: '',
        requiredSkillsList: [],
        requiredVolunteers: 4,
        tier: 'Tier 2',
      });
      showToast(`Location "${newLoc.name}" added with ${skillsToSubmit.length} skill(s)!`);
    } catch (err) {
      showToast(`Failed to create location: ${err?.response?.data?.message || err.message}`, 'error');
    }
  };

  const handleExport = async (format) => {
    if (!selectedReportRunId) { showToast('Please select a saved deployment run first.', 'error'); return; }
    setExportingFormat(format);
    try {
      const blob = format === 'excel' ? await exportExcel(selectedReportRunId) : await exportPDF(selectedReportRunId);
      const fileUrl = window.URL.createObjectURL(blob instanceof Blob ? blob : new Blob([blob]));
      const link = document.createElement('a');
      link.href = fileUrl;
      link.download = `deployment-report-${selectedReportRunId}.${format === 'excel' ? 'xlsx' : 'pdf'}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(fileUrl);
      showToast(`${format.toUpperCase()} report downloaded successfully.`);
    } catch (err) {
      showToast(`Report export failed: ${err?.response?.data?.message || err.message}`, 'error');
    } finally { setExportingFormat(''); }
  };

  if (!user) return null;

  const viewLocations = filterLocationsForView(locations, appliedFilters);
  const viewMetrics = {
    ...metrics,
    staffingCoverage: calculateStaffingCoverage(viewLocations),
  };
  const regionOptions = [...new Set(
    locations.map((location) => location.city).filter(Boolean)
  )].sort((left, right) => left.localeCompare(right));
  const selectedAnalysisLocation = viewLocations.find(
    (location) => String(location.id) === String(selectedLocationId)
  );
  const selectedAnalysisRequirement = selectedAnalysisLocation?.requirements.find(
    (requirement) => String(requirement._id) === String(selectedRequirementId)
  );
  const visibleLocationIds = new Set(viewLocations.map((location) => String(location.id)));
  const pendingPlans = deploymentRuns.filter((run) =>
    (run.run?.status || run.status) === 'PROPOSED' &&
    (run.locations || []).some((location) => {
      const locationId = typeof location === 'object'
        ? location._id || location.id
        : location;
      return visibleLocationIds.has(String(locationId));
    })
  ).length;

  const dashboardProps = {
    candidateFilter, candidates, deploymentRuns, handleAddSkill, handleAssignCandidate,
    handleAutoFillSkillGap, handleCompleteRequirement, handleDeassignVolunteer, handleRemoveSkill,
    handleUpdateRequiredCount,
    handleUpdateAssignmentProgress,
    handleSaveVolunteerProfile, handleSelectLocation, handleSelectRequirement, handleToggleCoordinator, isCoordinator,
    isGeneratingPlan, loadingCandidates, loadingLocations, loadingUsers, locations: viewLocations, newSkillInput, savingSkills,
    assignmentDataVersion,
    setActiveTab, setCandidateFilter, setIsLocationModalOpen: handleOpenLocationModal, setNewSkillInput, showToast,
    selectedLocationId, selectedRequirementId, assignmentStartTime, assignmentEndTime,
    setAssignmentStartTime, setAssignmentEndTime, usersList, volunteerProfile, isAdmin, isVolunteer
  };
  const sidebarProps = { activeTab, setActiveTab, isAdmin, isCoordinator, isVolunteer, user, logout, navigate };
  const headerProps = {
    activeTab,
    user,
    isAdmin,
    isCoordinator,
    selectedDate,
    setSelectedDate,
    selectedRegion,
    setSelectedRegion,
    regionOptions,
    selectedShift,
    setSelectedShift,
    handleUpdateView,
    isUpdating,
  };

  return (
    <DashboardLayout sidebarProps={sidebarProps} headerProps={headerProps} toast={toast}>
      {activeTab !== 'assignments' && (
        <>
          <MetricsCards metrics={viewMetrics} pendingPlans={pendingPlans} />
          <OptimizationResults
            showRecommendations={showRecommendations}
            optimizationResult={optimizationResult}
            candidates={candidates}
            handleAutoFillSkillGap={handleAutoFillSkillGap}
            selectedAssignmentTitle={selectedAnalysisRequirement?.task}
            canGeneratePlan={Boolean(
              selectedAnalysisLocation &&
              selectedAnalysisRequirement &&
              selectedAnalysisRequirement.status !== 'COMPLETED'
            )}
            isGeneratingPlan={isGeneratingPlan}
          />
        </>
      )}
      {activeTab === 'planner' && <PlannerTab {...dashboardProps} />}
      {activeTab === 'assignments' && isAdmin && (
        <AssignmentRosterTab locations={locations} loadingLocations={loadingLocations} />
      )}
      {activeTab === 'admin' && <AdminTab {...dashboardProps} />}
      {activeTab === 'my_portal' && <VolunteerProfileTab {...dashboardProps} />}
      {activeTab === 'locations' && <LocationsTab {...dashboardProps} />}
      {activeTab === 'volunteers' && <VolunteersTab {...dashboardProps} />}
      {activeTab === 'reports' && <ReportsTab deploymentRuns={deploymentRuns} selectedRunId={selectedReportRunId} onRunChange={setSelectedReportRunId} onExport={handleExport} exportingFormat={exportingFormat} loadingRuns={loadingReportRuns} />}
      <CreateLocationModal
        isOpen={isLocationModalOpen}
        onClose={() => setIsLocationModalOpen(false)}
        newLocationForm={newLocationForm}
        setNewLocationForm={setNewLocationForm}
        minDate={minimumLocationDate}
        handleCreateLocation={handleCreateLocation}
        availableSkills={availableSkills}
        loadingSkills={loadingSkills}
        onAddCustomSkill={handleAddCustomSkill}
      />
    </DashboardLayout>
  );
}
