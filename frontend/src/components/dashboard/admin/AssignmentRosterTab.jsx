import React, { useEffect, useState } from 'react';
import { CalendarDays, ClipboardList, Loader2, MapPin, Users } from 'lucide-react';
import { getAdminAssignmentRoster } from '../../../api/plannerApi';

const formatDate = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString();
};

const statusClass = (status) => {
  if (status === 'CONFIRMED') return 'bg-emerald-50 text-emerald-700';
  if (status === 'PROPOSED') return 'bg-amber-50 text-amber-700';
  if (status === 'COMPLETED') return 'bg-slate-100 text-slate-600';
  return 'bg-rose-50 text-rose-700';
};

const AssignmentRosterTab = ({ locations = [], loadingLocations = false }) => {
  const [selectedLocationId, setSelectedLocationId] = useState('');
  const [skill, setSkill] = useState('');
  const [rosterResult, setRosterResult] = useState({ key: '', data: null, error: '' });
  const locationId = locations.some(
    (location) => String(location.id) === selectedLocationId
  )
    ? selectedLocationId
    : String(locations[0]?.id || '');
  const selectedLocation = locations.find(
    (location) => String(location.id) === locationId
  );
  const skills = [...new Set(
    (selectedLocation?.requirements || [])
      .map((requirement) => requirement.requiredSkill?.trim())
      .filter(Boolean)
  )];
  const selectedSkill = skills.includes(skill) ? skill : '';
  const requestKey = `${locationId}:${selectedSkill}`;

  useEffect(() => {
    if (!locationId) return undefined;

    let active = true;
    getAdminAssignmentRoster(locationId, selectedSkill)
      .then((response) => {
        if (active) {
          setRosterResult({
            key: requestKey,
            data: response?.data || null,
            error: '',
          });
        }
      })
      .catch((requestError) => {
        if (active) {
          setRosterResult({
            key: requestKey,
            data: null,
            error: requestError?.response?.data?.message ||
              requestError.message ||
              'Could not load assigned volunteers.',
          });
        }
      })

    return () => {
      active = false;
    };
  }, [locationId, requestKey, selectedSkill]);

  const loading = Boolean(locationId && rosterResult.key !== requestKey);
  const error = rosterResult.key === requestKey ? rosterResult.error : '';
  const roster = rosterResult.key === requestKey ? rosterResult.data : null;
  const assignments = roster?.assignments || [];

  return (
    <section className="space-y-5">
      <div>
        <p className="text-sm font-semibold text-indigo-600">ADMIN VIEW</p>
        <h2 className="mt-1 text-2xl font-extrabold text-slate-900">
          Volunteer assignment roster
        </h2>
        <p className="mt-1 text-sm text-slate-500">
          Choose a location and skill to see the volunteers assigned there.
        </p>
      </div>

      <div className="grid gap-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2">
        <label className="space-y-1.5">
          <span className="text-xs font-bold uppercase tracking-wide text-slate-500">Location</span>
          <select
            aria-label="Select location"
            value={locationId}
            onChange={(event) => {
              setSelectedLocationId(event.target.value);
              setSkill('');
            }}
            disabled={loadingLocations || locations.length === 0}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium text-slate-800 focus:border-indigo-500 focus:outline-none"
          >
            <option value="">
              {loadingLocations ? 'Loading locations…' : 'Select a location'}
            </option>
            {locations.map((location) => (
              <option key={location.id} value={location.id}>
                {location.name}{location.city ? ` · ${location.city}` : ''}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1.5">
          <span className="text-xs font-bold uppercase tracking-wide text-slate-500">Required skill</span>
          <select
            aria-label="Filter by skill"
            value={selectedSkill}
            onChange={(event) => setSkill(event.target.value)}
            disabled={!locationId || skills.length === 0}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium text-slate-800 focus:border-indigo-500 focus:outline-none"
          >
            <option value="">All skills</option>
            {skills.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
      </div>

      {error && (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-medium text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-3 rounded-3xl border border-slate-200 bg-white py-14 text-sm font-medium text-slate-500">
          <Loader2 size={20} className="animate-spin text-indigo-600" />
          Loading assignment roster…
        </div>
      ) : !error && locationId ? (
        <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col gap-3 border-b border-slate-100 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="flex items-center gap-2 font-bold text-slate-900">
                <MapPin size={17} className="text-indigo-600" />
                {roster?.location?.name || selectedLocation?.name || 'Selected location'}
              </h3>
              <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                <CalendarDays size={14} />
                {formatDate(roster?.location?.date)}
                {roster?.location?.endDate &&
                  formatDate(roster.location.endDate) !== formatDate(roster.location.date) &&
                  ` – ${formatDate(roster.location.endDate)}`}
              </p>
            </div>
            <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700">
              <Users size={14} />
              {assignments.length} assigned
            </span>
          </div>

          {assignments.length === 0 ? (
            <div className="px-5 py-12 text-center">
              <ClipboardList size={30} className="mx-auto text-slate-300" />
              <p className="mt-3 text-sm font-semibold text-slate-600">
                No volunteers are assigned to {skill ? `${skill} at this location` : 'this location'} yet.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-5 py-3 font-bold">Volunteer</th>
                    <th className="px-5 py-3 font-bold">Skill / assignment</th>
                    <th className="px-5 py-3 font-bold">Shift</th>
                    <th className="px-5 py-3 font-bold">Assigned / release</th>
                    <th className="px-5 py-3 font-bold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {assignments.map((assignment) => (
                    <tr key={assignment.id} className="align-top">
                      <td className="px-5 py-4">
                        <p className="font-bold text-slate-900">{assignment.volunteer.name}</p>
                        {assignment.volunteer.email && (
                          <p className="mt-0.5 text-xs text-slate-500">{assignment.volunteer.email}</p>
                        )}
                      </td>
                      <td className="px-5 py-4">
                        <p className="font-semibold text-slate-800">{assignment.skill}</p>
                        <p className="mt-0.5 text-xs text-slate-500">{assignment.task}</p>
                      </td>
                      <td className="px-5 py-4 text-slate-700">
                        {assignment.startTime}–{assignment.endTime}
                      </td>
                      <td className="px-5 py-4 text-xs text-slate-600">
                        <p>{formatDate(assignment.assignedAt)}</p>
                        {assignment.expiresAt && (
                          <p className="mt-0.5">Release: {formatDate(assignment.expiresAt)}</p>
                        )}
                      </td>
                      <td className="px-5 py-4">
                        <span className={`rounded-full px-2.5 py-1 text-[10px] font-extrabold ${statusClass(assignment.status)}`}>
                          {assignment.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : !error && locations.length === 0 && !loadingLocations ? (
        <div className="rounded-3xl border border-slate-200 bg-white p-10 text-center text-sm font-semibold text-slate-600">
          No locations are available.
        </div>
      ) : null}
    </section>
  );
};

export default AssignmentRosterTab;
