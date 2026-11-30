import React from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock3,
  FileSpreadsheet,
  FileText,
  Loader2,
  MapPin,
  Users,
} from 'lucide-react';

const formatDate = (value) => {
  if (!value) return 'Date not set';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date not set' : date.toLocaleDateString();
};

/** Reports UI. The parent owns deployment runs and export API calls. */
export default function ReportsTab({
  deploymentRuns = [],
  selectedRunId = '',
  onRunChange,
  onExport,
  exportingFormat = '',
  loadingRuns = false,
}) {
  const hasRuns = deploymentRuns.length > 0;
  const selectedRun = deploymentRuns.find(
    (run) => String(run._id || run.id) === String(selectedRunId)
  ) || deploymentRuns[0];
  const isExporting = Boolean(exportingFormat);
  const summary = selectedRun?.summary || {};
  const required = Number(summary.totalRequiredHeadcount) || 0;
  const assigned = Number(summary.totalAssignedHeadcount) || 0;
  const coverage = required ? Math.min(100, Math.round((assigned / required) * 100)) : 0;
  const status = String(selectedRun?.status || 'DRAFT').toUpperCase();
  const statusStyle = status === 'CONFIRMED'
    ? 'bg-emerald-100 text-emerald-800'
    : status === 'CANCELLED'
      ? 'bg-rose-100 text-rose-800'
      : 'bg-amber-100 text-amber-800';

  const metrics = [
    { label: 'Headcount target', value: required, icon: Users, tone: 'text-indigo-700 bg-indigo-50' },
    { label: 'Planned volunteers', value: assigned, icon: CheckCircle2, tone: 'text-emerald-700 bg-emerald-50' },
    { label: 'Skill gaps', value: Number(summary.totalGaps) || 0, icon: AlertTriangle, tone: 'text-rose-700 bg-rose-50' },
    { label: 'Coverage', value: `${coverage}%`, icon: Clock3, tone: 'text-sky-700 bg-sky-50' },
  ];

  const exportButton = (format, label, icon) => {
    const Icon = icon;
    const isCurrentExport = exportingFormat === format;
    return (
      <button
        type="button"
        onClick={() => onExport?.(format, selectedRun?._id || selectedRun?.id)}
        disabled={!hasRuns || isExporting || loadingRuns}
        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-950 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-950 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isCurrentExport
          ? <Loader2 size={16} className="animate-spin" />
          : <Icon size={16} />}
        {isCurrentExport ? 'Preparing file…' : label}
      </button>
    );
  };

  return (
    <div className="space-y-5">
      <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
        <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-indigo-950 px-6 py-6 text-white sm:px-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-cyan-200 ring-1 ring-white/15">
                <FileText size={22} />
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-cyan-200">
                  Operations center
                </p>
                <h2 className="mt-1 text-xl font-extrabold tracking-tight sm:text-2xl">
                  Deployment reports
                </h2>
                <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-300 sm:text-sm">
                  Review a saved deployment run and export a polished roster or
                  print-ready field report.
                </p>
              </div>
            </div>
            {selectedRun && (
              <span className={`self-start rounded-full px-3 py-1 text-[10px] font-extrabold uppercase tracking-wide ${statusStyle}`}>
                {status}
              </span>
            )}
          </div>
        </div>

        <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(250px,0.7fr)]">
          <div>
            <label htmlFor="report-run" className="mb-2 flex items-center gap-2 text-xs font-bold text-slate-700">
              <Calendar size={14} className="text-indigo-600" />
              Deployment run
            </label>
            <select
              id="report-run"
              value={selectedRun?._id || selectedRun?.id || ''}
              onChange={(event) => onRunChange?.(event.target.value)}
              disabled={!hasRuns || isExporting || loadingRuns}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm font-semibold text-slate-800 outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100 disabled:cursor-not-allowed disabled:bg-slate-100"
            >
              {!hasRuns && <option value="">No deployment runs available</option>}
              {deploymentRuns.map((run) => {
                const id = run._id || run.id;
                return (
                  <option key={id} value={id}>
                    {run.title || 'Deployment run'} — {formatDate(run.targetDate)} ({run.status || 'DRAFT'})
                  </option>
                );
              })}
            </select>
            {loadingRuns && (
              <p className="mt-2 flex items-center gap-2 text-xs text-slate-500">
                <Loader2 size={13} className="animate-spin" /> Loading deployment history…
              </p>
            )}
            {!hasRuns && !loadingRuns && (
              <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
                Generate a deployment plan first. Saved runs will appear here for export.
              </p>
            )}
          </div>

          {selectedRun && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Selected report
              </p>
              <p className="mt-1 line-clamp-2 text-sm font-extrabold text-slate-900">
                {selectedRun.title || 'Deployment run'}
              </p>
              <div className="mt-3 flex flex-wrap gap-3 text-[11px] font-medium text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <Calendar size={13} /> {formatDate(selectedRun.targetDate)}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <MapPin size={13} /> {(selectedRun.locations || []).length} site(s)
                </span>
              </div>
            </div>
          )}
        </div>
      </section>

      {selectedRun && (
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {metrics.map(({ label, value, icon: Icon, tone }) => (
            <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className={`flex h-9 w-9 items-center justify-center rounded-xl ${tone}`}>
                <Icon size={17} />
              </div>
              <p className="mt-3 text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
              <p className="mt-0.5 text-2xl font-extrabold text-slate-900">{value}</p>
            </div>
          ))}
        </section>
      )}

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <article className="flex flex-col justify-between rounded-3xl border border-emerald-200 bg-gradient-to-br from-white to-emerald-50 p-5 shadow-sm sm:p-6">
          <div>
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-700 text-white shadow-sm">
                <FileSpreadsheet size={20} />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">Excel operations workbook</h3>
                <p className="mt-0.5 text-[11px] font-semibold text-emerald-800">.XLSX · A4 landscape print setup</p>
              </div>
            </div>
            <p className="mt-4 text-xs leading-relaxed text-slate-600">
              Includes an executive summary, volunteer roster, contact details,
              work windows, match scores, override notes, and unresolved skill gaps.
            </p>
          </div>
          <div className="mt-5">
            {exportButton('excel', 'Download Excel workbook', FileSpreadsheet)}
          </div>
        </article>

        <article className="flex flex-col justify-between rounded-3xl border border-indigo-200 bg-gradient-to-br from-white to-indigo-50 p-5 shadow-sm sm:p-6">
          <div>
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-700 text-white shadow-sm">
                <FileText size={20} />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">PDF field report</h3>
                <p className="mt-0.5 text-[11px] font-semibold text-indigo-800">.PDF · A4 portrait and print-ready</p>
              </div>
            </div>
            <p className="mt-4 text-xs leading-relaxed text-slate-600">
              A concise deployment brief with summary metrics, location rosters,
              coordinator names, skill-gap explanations, and sign-off fields.
            </p>
          </div>
          <div className="mt-5">
            {exportButton('pdf', 'Download PDF field report', FileText)}
          </div>
        </article>
      </section>
    </div>
  );
}
