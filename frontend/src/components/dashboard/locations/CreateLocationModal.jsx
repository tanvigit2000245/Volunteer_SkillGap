
import React, { useState } from 'react';
import { Plus, X } from 'lucide-react';

const CreateLocationModal = ({
  isOpen,
  onClose,
  newLocationForm,
  setNewLocationForm,
  minDate,
  handleCreateLocation,
  availableSkills,
  loadingSkills,
  onAddCustomSkill,
}) => {
  const [selectedSkill, setSelectedSkill] = useState('');
  const [customSkill, setCustomSkill] = useState('');
  const [savingCustomSkill, setSavingCustomSkill] = useState(false);
  const [skillError, setSkillError] = useState('');

  if (!isOpen) return null;

  const customSkillOption = '__custom__';
  const skillsList = newLocationForm.requiredSkillsList || [];

  const handleChange = (field, value) => {
    setNewLocationForm((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const addSkill = async () => {
    const isCustomSkill = selectedSkill === customSkillOption;
    let skill = isCustomSkill ? customSkill.trim() : selectedSkill.trim();
    if (!skill) {
      setSkillError('Select a skill or enter a custom skill first.');
      return;
    }

    setSkillError('');
    if (isCustomSkill) {
      setSavingCustomSkill(true);
      try {
        skill = await onAddCustomSkill(skill);
      } catch (error) {
        setSkillError(error?.response?.data?.message || error.message || 'Failed to add custom skill.');
        setSavingCustomSkill(false);
        return;
      }
      setSavingCustomSkill(false);
    }

    setNewLocationForm((prev) => {
      const currentSkills = prev.requiredSkillsList || [];
      const nextSkills = currentSkills.some((item) => item.toLowerCase() === skill.toLowerCase())
        ? currentSkills
        : [...currentSkills, skill];
      return { ...prev, requiredSkillsList: nextSkills, requiredSkills: '' };
    });
    setSelectedSkill('');
    setCustomSkill('');
  };

  const removeSkill = (skillToRemove) => {
    setNewLocationForm((prev) => ({
      ...prev,
      requiredSkillsList: (prev.requiredSkillsList || []).filter((skill) => skill !== skillToRemove),
    }));
  };

  const handleSkillKeyDown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      addSkill();
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl border border-slate-100">

        {/* Modal Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <h3 className="font-bold text-slate-900 text-base">
            Add New Service Location
          </h3>

          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
          >
            <X size={18} />
          </button>
        </div>

        {/* Location Form */}
        <form
          onSubmit={handleCreateLocation}
          className="space-y-4 mt-4 text-xs font-semibold"
        >

          {/* Site Name */}
          <div>
            <label className="text-slate-600 block mb-1">
              Site / Shelter Name *
            </label>

            <input
              type="text"
              required
              placeholder="e.g. Metro Disaster Relief Hub"
              value={newLocationForm.name}
              onChange={(e) => handleChange('name', e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-500 font-medium"
            />
          </div>

          {/* Address */}
          <div>
            <label className="text-slate-600 block mb-1">
              Address
            </label>

            <input
              type="text"
              placeholder="Street address"
              value={newLocationForm.address}
              onChange={(e) => handleChange('address', e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-500 font-medium"
            />
          </div>

          {/* City */}
          <div>
            <label className="text-slate-600 block mb-1">
              City
            </label>

            <input
              type="text"
              placeholder="City name"
              value={newLocationForm.city}
              onChange={(e) => handleChange('city', e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-500 font-medium"
            />
          </div>

          {/* Date range and shift timing */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="text-slate-600 block mb-1">Starting Date *</label>
              <input
                type="date"
                required
                min={minDate || undefined}
                value={newLocationForm.startDate || ''}
                onChange={(event) => handleChange('startDate', event.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-500 font-medium"
              />
            </div>
            <div>
              <label className="text-slate-600 block mb-1">Ending Date *</label>
              <input
                type="date"
                required
                min={newLocationForm.startDate || undefined}
                value={newLocationForm.endDate || ''}
                onChange={(event) => handleChange('endDate', event.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-500 font-medium"
              />
            </div>
            <div>
              <label className="text-slate-600 block mb-1">Shift Start *</label>
              <input
                type="time"
                required
                value={newLocationForm.shiftStart || '09:00'}
                onChange={(event) => handleChange('shiftStart', event.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-500 font-medium"
              />
            </div>
            <div>
              <label className="text-slate-600 block mb-1">Shift End *</label>
              <input
                type="time"
                required
                value={newLocationForm.shiftEnd || '17:00'}
                onChange={(event) => handleChange('shiftEnd', event.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-500 font-medium"
              />
            </div>
          </div>

          {/* Required Skills */}
          <div>
            <label className="text-slate-600 block mb-1">
              Required Skills * <span className="text-slate-400 font-normal">(Add one or more)</span>
            </label>

            {skillsList.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {skillsList.map((skill) => (
                  <span
                    key={skill}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-bold"
                  >
                    <span>{skill}</span>
                    <button
                      type="button"
                      onClick={() => removeSkill(skill)}
                      className="text-indigo-400 hover:text-rose-600"
                      aria-label={`Remove ${skill}`}
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="flex gap-2">
              <select
                value={selectedSkill}
                onChange={(event) => {
                  setSelectedSkill(event.target.value);
                  setSkillError('');
                }}
                onKeyDown={handleSkillKeyDown}
                disabled={loadingSkills || savingCustomSkill}
                className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-500 font-medium"
              >
                <option value="">{loadingSkills ? 'Loading skills…' : 'Select a skill'}</option>
                {availableSkills.map((skill) => <option key={skill} value={skill}>{skill}</option>)}
                <option value={customSkillOption}>Add a custom skill…</option>
              </select>
              <button
                type="button"
                onClick={addSkill}
                disabled={loadingSkills || savingCustomSkill}
                className="px-3.5 py-2.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 text-indigo-700 border border-indigo-200 font-bold flex items-center gap-1 shrink-0"
              >
                {savingCustomSkill ? 'Saving…' : <><Plus size={14} /><span>Add</span></>}
              </button>
            </div>
            {selectedSkill === customSkillOption && (
              <input
                type="text"
                maxLength={80}
                placeholder="Enter a custom skill"
                value={customSkill}
                onChange={(event) => {
                  setCustomSkill(event.target.value);
                  setSkillError('');
                }}
                onKeyDown={handleSkillKeyDown}
                disabled={savingCustomSkill}
                className="w-full mt-2 px-3.5 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-500 font-medium"
              />
            )}
            {skillError && <p role="alert" className="mt-1 text-rose-600 font-medium">{skillError}</p>}
          </div>

          {/* Volunteers and Priority */}
          <div className="grid grid-cols-2 gap-3">

            <div>
              <label className="text-slate-600 block mb-1">
                Needed Volunteers
              </label>

              <input
                type="number"
                min="1"
                value={newLocationForm.requiredVolunteers}
                onChange={(e) =>
                  handleChange('requiredVolunteers', Number(e.target.value))
                }
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-500 font-medium"
              />
            </div>

            <div>
              <label className="text-slate-600 block mb-1">
                Priority Tier
              </label>

              <select
                value={newLocationForm.tier}
                onChange={(e) => handleChange('tier', e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-indigo-500 font-medium"
              >
                <option value="Tier 1">Tier 1 (Normal)</option>
                <option value="Tier 2">Tier 2 (Elevated)</option>
                <option value="Tier 3">Tier 3 (Critical)</option>
              </select>
            </div>

          </div>

          {/* Footer Buttons */}
          <div className="pt-3 flex items-center justify-end gap-2">

            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-slate-500 hover:bg-slate-100"
            >
              Cancel
            </button>

            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-[#4338ca] hover:bg-[#3730a3] text-white font-bold shadow-md shadow-indigo-600/20"
            >
              Register Location
            </button>

          </div>

        </form>
      </div>
    </div>
  );
};

export default CreateLocationModal;
