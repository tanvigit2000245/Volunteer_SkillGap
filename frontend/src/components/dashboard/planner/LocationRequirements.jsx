
import React from 'react';
import { Loader2, MapPin, AlertTriangle, CheckCircle2 } from 'lucide-react';
import CircularRing from '../overview/CircularRing';

const getLocationProgress = (requirements) => {
  const totalVolunteers = requirements.reduce(
    (total, requirement) => total + Math.max(1, Number(requirement.requiredCount) || 1),
    0
  );
  if (totalVolunteers === 0) return 0;

  const completedOrAssigned = requirements.reduce((total, requirement) => {
    const requiredCount = Math.max(1, Number(requirement.requiredCount) || 1);
    const progressCount = requirement.status === 'COMPLETED'
      ? requiredCount
      : Math.min(requiredCount, Number(requirement.activeAssignedCount) || 0);
    return total + progressCount;
  }, 0);

  return Math.round((completedOrAssigned / totalVolunteers) * 100);
};

const LocationRequirements = ({
  locations,
  loadingLocations,
  isCoordinator,
  setIsLocationModalOpen,
  selectedLocationId,
  selectedRequirementId,
  handleSelectLocation,
  handleSelectRequirement,
}) => {
  const activeLocations = locations.filter(
    (location) =>
      !['COMPLETED', 'CANCELLED'].includes(location.status) &&
      location.requirements.some((requirement) => requirement.status !== 'COMPLETED')
  );

  return (
    <div className="lg:col-span-5 space-y-4">
      <div className="flex items-center justify-between px-1">
        <h2 className="text-base sm:text-lg font-bold text-[#0f172a]">
          Locations & Assignments
        </h2>

        <div className="px-3 py-1 rounded-full bg-white text-[11px] font-bold text-slate-500 shadow-sm border border-slate-200">
          {activeLocations.length} ACTIVE SITES
        </div>
      </div>

      {loadingLocations ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 size={32} className="text-indigo-400 animate-spin" />
          <span className="ml-3 text-sm text-slate-400 font-medium">
            Loading locations from database…
          </span>
        </div>
      ) : activeLocations.length === 0 ? (
        <div className="bg-white rounded-3xl p-8 text-center shadow-sm border border-slate-100">
          <MapPin size={36} className="text-slate-300 mx-auto mb-3" />

          <p className="text-slate-500 font-semibold text-sm">
            {locations.length === 0 ? 'No locations in database.' : 'No active assignments.'}
          </p>

          {isCoordinator && locations.length === 0 && (
            <button
              onClick={() => setIsLocationModalOpen(true)}
              className="mt-4 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold"
            >
              Add First Location
            </button>
          )}
        </div>
      ) : (
        <>
          <p className="px-1 text-[11px] text-slate-500">
            Select an assignment, then use Auto-assign best matches to fill its open volunteer slots.
          </p>
          {activeLocations.map((loc) => {
            const isSelectedLocation = loc.id === selectedLocationId;
            const locationProgress = getLocationProgress(loc.requirements || []);
            const activeRequirements = (loc.requirements || []).filter(
              (requirement) => requirement.status !== 'COMPLETED'
            );
            return (
              <div
                key={loc.id}
                className={`bg-white rounded-3xl p-5 sm:p-6 shadow-sm border-2 transition-all ${
                  isSelectedLocation
                    ? 'border-indigo-500 ring-2 ring-indigo-100'
                    : loc.hasAlert ? 'border-rose-300' : 'border-slate-200'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSelectLocation(loc)}
                  aria-pressed={isSelectedLocation}
                  className="w-full text-left"
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <h3 className="text-lg font-bold text-[#0f172a]">{loc.name}</h3>
                      <div className="text-xs text-slate-400 font-semibold mt-0.5">
                        {loc.city && `${loc.city} · `}
                        <span className="font-mono">{loc.siteCode}</span>
                        <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px]">
                          {loc.status}
                        </span>
                      </div>
                    </div>
                    <CircularRing coverage={locationProgress} />
                  </div>
                </button>

                {loc.hasAlert ? (
                  <div className="mt-4 p-3.5 rounded-2xl bg-[#fff5f5] border border-rose-200/80">
                    <div className="text-xs font-bold text-rose-600 flex items-center gap-1.5">
                      <AlertTriangle size={13} />
                      <span>Skill-Gap Alert</span>
                    </div>
                    <p className="text-xs text-rose-800 leading-relaxed mt-1 font-medium">
                      {loc.alertMessage || 'Shortage detected.'}
                    </p>
                  </div>
                ) : (
                  <div className="mt-4 p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200">
                    <div className="text-xs font-bold text-emerald-700 flex items-center gap-1.5">
                      <CheckCircle2 size={13} />
                      <span>{locationProgress}% Assignment progress</span>
                    </div>
                  </div>
                )}

                <div className="mt-4 flex flex-wrap gap-2">
                  {loc.tags.map((tag, index) => (
                    <span key={index} className={`px-3 py-1 rounded-full text-xs font-bold border ${tag.color}`}>
                      {tag.label}
                    </span>
                  ))}
                </div>

                <div className="mt-4 space-y-2">
                  {activeRequirements.length === 0 ? (
                    <p className="text-xs text-slate-400">No active assignments at this location.</p>
                  ) : (
                    activeRequirements.map((requirement) => {
                      const isSelectedRequirement =
                        isSelectedLocation && String(requirement._id) === String(selectedRequirementId);
                      return (
                        <button
                          key={requirement._id}
                          type="button"
                          onClick={() => handleSelectRequirement(loc, requirement)}
                          aria-pressed={isSelectedRequirement}
                          className={`w-full rounded-2xl border px-3 py-2.5 text-left transition-colors ${
                            isSelectedRequirement
                              ? 'border-indigo-300 bg-indigo-50'
                              : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                          }`}
                        >
                          <span className="block text-xs font-bold text-slate-800">{requirement.task}</span>
                          <span className="block mt-0.5 text-[11px] text-slate-500">
                            {requirement.requiredSkill} · Need {requirement.requiredCount}
                          </span>
                          <span className="mt-2 block text-[10px] font-medium text-slate-500">
                            {Math.min(
                              Number(requirement.activeAssignedCount) || 0,
                              Math.max(1, Number(requirement.requiredCount) || 1)
                            )}/{Math.max(1, Number(requirement.requiredCount) || 1)} volunteers assigned
                          </span>
                          <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-slate-200">
                            <span
                              className="block h-full rounded-full bg-indigo-500 transition-all"
                              style={{
                                width: `${Math.min(
                                  100,
                                  Math.round(
                                    ((Number(requirement.activeAssignedCount) || 0) /
                                      Math.max(1, Number(requirement.requiredCount) || 1)) *
                                      100
                                  )
                                )}%`,
                              }}
                            />
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </>
      )}
    </div>
  );
};

export default LocationRequirements;
