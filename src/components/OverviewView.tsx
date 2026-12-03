import React, { useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { Building2, CheckCircle2, FileWarning, Plus, ShieldAlert } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { appendAuditLog } from '../lib/complianceStore';
import { checkPermission } from '../lib/rbac';
import type {
  ComplianceProperty,
  ComplianceRole,
  HitlEscalation,
  StatutoryNotice,
  TenantComplianceFile,
  TenantOrganization,
  TracsSubmission,
} from '../types/compliance';

interface OverviewViewProps {
  tenantOrg: TenantOrganization;
  properties: ComplianceProperty[];
  selectedPropertyId: string;
  onSelectProperty: (propertyId: string) => void;
  files: TenantComplianceFile[];
  tracsSubmissions: TracsSubmission[];
  notices: StatutoryNotice[];
  escalations: HitlEscalation[];
  activeRole: ComplianceRole;
  actorUid: string;
  onNavigate: (
    section: 'overview' | 'hud_tracs' | 'lihtc_binder' | 'notices' | 'hitl_queue' | 'rbac_audit'
  ) => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  tenantOrg,
  properties,
  selectedPropertyId,
  onSelectProperty,
  files,
  tracsSubmissions,
  notices,
  escalations,
  activeRole,
  actorUid,
  onNavigate,
}) => {
  const [showAddProperty, setShowAddProperty] = useState(false);
  const [propName, setPropName] = useState('');
  const [propCity, setPropCity] = useState('Denver');
  const [propState, setPropState] = useState('CO');
  const [propUnits, setPropUnits] = useState('48');
  const [propElection, setPropElection] = useState<'20_50' | '40_60' | 'AVERAGE_INCOME'>('40_60');
  const [savingProp, setSavingProp] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const canConfigTenant = checkPermission(activeRole, 'TENANT_AMI_CONFIG') === 'ALLOW';
  const pendingEscalations = escalations.filter((e) => e.status === 'PENDING_HUMAN_SIGN_OFF');
  const avgBinderPct = files.length
    ? Math.round(
        files.reduce((acc, f) => acc + (f.completedTabs.length / 8) * 100, 0) / files.length
      )
    : 0;
  const upcomingRecerts = files.filter((f) => f.recertMilestoneDays <= 120);
  const blockedTracs = tracsSubmissions.filter((t) => t.status === 'BLOCKED_HITL');
  const pendingNotices = notices.filter((n) => n.status === 'PENDING_HUMAN_SIGN_OFF');

  const selectedProperty = properties.find((p) => p.propertyId === selectedPropertyId) ?? properties[0];

  async function handleCreateProperty(e: React.FormEvent) {
    e.preventDefault();
    if (!canConfigTenant) return;
    setFormError(null);
    const trimmedName = propName.trim();
    if (trimmedName.length < 2) {
      setFormError('Property name must be at least 2 characters.');
      return;
    }
    const unitsNum = Math.max(1, Math.min(5000, Number.parseInt(propUnits, 10) || 24));
    const propertyId = `prop_${propCity.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10)}_${Date.now()
      .toString()
      .slice(-4)}`;
    const path = `tenants/${tenantOrg.tenantId}/davi_ai_modules/compliance/properties/${propertyId}`;

    setSavingProp(true);
    try {
      await setDoc(
        doc(
          db,
          'tenants',
          tenantOrg.tenantId,
          'davi_ai_modules',
          'compliance',
          'properties',
          propertyId
        ),
        {
          propertyId,
          tenantId: tenantOrg.tenantId,
          name: trimmedName,
          city: propCity.trim() || 'Denver',
          state: propState.trim() || 'CO',
          totalUnits: unitsNum,
          setAsideElection: propElection,
          amiLimitYear: tenantOrg.amiScheduleYear,
          morReadinessScore: 100,
          binderSyncStatus: 'NEEDS_PRINT',
          ownerUid: tenantOrg.ownerUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }
      );

      await appendAuditLog({
        tenantId: tenantOrg.tenantId,
        propertyId,
        actorUid,
        actorRole: activeRole,
        action: 'PROPERTY_PARTITION_CREATED',
        resourcePath: `/${path}`,
        payloadForHash: { propertyId, name: trimmedName, totalUnits: unitsNum },
        escalationRequired: false,
        status: 'COMMITTED_VERIFIED',
      });

      setPropName('');
      setShowAddProperty(false);
      onSelectProperty(propertyId);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    } finally {
      setSavingProp(false);
    }
  }

  return (
    <div className="space-y-8">
      {/* Header Summary Strip */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div className="space-y-1">
          <p className="text-xs font-medium text-slate-500">
            {tenantOrg.name} · Partition {tenantOrg.tenantId} · AMI Schedule {tenantOrg.amiScheduleYear}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Portfolio Compliance & Documentation Readiness
          </h1>
        </div>
        <div className="flex items-center gap-3">
          {canConfigTenant && (
            <button
              type="button"
              onClick={() => setShowAddProperty((v) => !v)}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Add Property
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('hitl_queue')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            Review Escalations ({pendingEscalations.length})
          </button>
        </div>
      </div>

      {showAddProperty && (
        <form
          onSubmit={handleCreateProperty}
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">
              Provision New Compliance Property Partition
            </h2>
            <button
              type="button"
              onClick={() => setShowAddProperty(false)}
              className="text-xs font-medium text-slate-500 hover:text-slate-900"
            >
              Cancel
            </button>
          </div>
          {formError && <p className="text-sm text-red-700">{formError}</p>}
          <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Property Name</label>
              <input
                type="text"
                required
                value={propName}
                onChange={(e) => setPropName(e.target.value)}
                placeholder="e.g., Colfax Vista Senior Residences"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
              <input
                type="text"
                required
                value={propCity}
                onChange={(e) => setPropCity(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Total Units</label>
              <input
                type="number"
                min={1}
                max={5000}
                required
                value={propUnits}
                onChange={(e) => setPropUnits(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">LIHTC Set-Aside</label>
              <select
                value={propElection}
                onChange={(e) =>
                  setPropElection(e.target.value as '20_50' | '40_60' | 'AVERAGE_INCOME')
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                <option value="40_60">40/60 Test</option>
                <option value="20_50">20/50 Test</option>
                <option value="AVERAGE_INCOME">Average Income Test</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingProp}
              className="px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md disabled:opacity-50"
            >
              {savingProp ? 'Provisioning...' : 'Create Property Partition'}
            </button>
          </div>
        </form>
      )}

      {/* 4-Column Flat KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">MOR Readiness Score</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {selectedProperty ? `${selectedProperty.morReadinessScore}%` : '—'}
          </p>
          <p className="text-xs text-slate-600">
            {selectedProperty?.name ?? 'Select property'} · {selectedProperty?.setAsideElection.replace('_', '/')}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">8-Tab Binder Completeness</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {avgBinderPct}%
          </p>
          <p className="text-xs text-slate-600">
            {files.length} active household files · Tabs I–VIII
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">120 / 90 / 60-Day Pipeline</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {upcomingRecerts.length}
          </p>
          <p className="text-xs text-amber-700 font-medium">
            {files.filter((f) => f.recertMilestoneDays <= 60).length} at 60-day critical window
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">HITL Guardrail Holds</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {pendingEscalations.length}
          </p>
          <p className="text-xs text-red-700 font-medium">
            {blockedTracs.length} TRACS blocked · {pendingNotices.length} notice holds
          </p>
        </div>
      </div>

      {/* Property Switcher Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Regulated Properties in Tenant Partition
            </h2>
            <p className="text-xs text-slate-500">
              Select a property to inspect household 50059 filings, 8-tab binder parity, and HITL tasks.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {properties.length} properties · {tenantOrg.activeUnits} active units
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-5">Property</th>
                <th className="py-2.5 px-4">Location</th>
                <th className="py-2.5 px-4 text-right">Units</th>
                <th className="py-2.5 px-4">LIHTC Election</th>
                <th className="py-2.5 px-4 text-right">MOR Score</th>
                <th className="py-2.5 px-4">Binder Parity</th>
                <th className="py-2.5 px-5 text-right">Scope</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {properties.map((prop) => {
                const isSelected = prop.propertyId === selectedProperty?.propertyId;
                return (
                  <tr
                    key={prop.propertyId}
                    className={`transition-colors ${
                      isSelected ? 'bg-emerald-50/50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-3 px-5 font-medium text-slate-900">
                      <div className="flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-slate-400 shrink-0" />
                        <span>{prop.name}</span>
                      </div>
                      <span className="text-xs font-mono text-slate-500">{prop.propertyId}</span>
                    </td>
                    <td className="py-3 px-4 text-slate-600">
                      {prop.city}, {prop.state}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                      {prop.totalUnits}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700">
                      {prop.setAsideElection.replace('_', '/')} ({prop.amiLimitYear})
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                      {prop.morReadinessScore}%
                    </td>
                    <td className="py-3 px-4">
                      {prop.binderSyncStatus === 'SYNCED' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Synced
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
                          <FileWarning className="w-3.5 h-3.5" />
                          Needs QR Print
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-5 text-right">
                      <button
                        type="button"
                        onClick={() => onSelectProperty(prop.propertyId)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          isSelected
                            ? 'bg-emerald-700 text-white'
                            : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {isSelected ? 'Active Property' : 'Inspect Property'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Two-Column Actionable Summary: Recertification Milestones & Governance Guardrails */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">
              Active Recertification Pipeline
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('hud_tracs')}
              className="text-xs font-medium text-emerald-700 hover:text-emerald-800 whitespace-nowrap"
            >
              Open 50059 & TRACS
            </button>
          </div>
          {files.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No household files recorded for this property yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {files.map((file) => (
                <div key={file.fileId} className="px-5 py-3.5 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 truncate">
                      Unit {file.unitNumber} · {file.headOfHousehold}
                    </p>
                    <p className="text-xs text-slate-500">
                      {file.certificationType} · Due {file.dueDate} · {file.completedTabs.length}/8 Tabs
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p
                      className={`text-xs font-mono tabular-nums font-medium ${
                        file.recertMilestoneDays <= 60
                          ? 'text-red-700'
                          : file.recertMilestoneDays <= 90
                            ? 'text-amber-700'
                            : 'text-slate-700'
                      }`}
                    >
                      {file.recertMilestoneDays}d remaining
                    </p>
                    <p className="text-xs text-slate-500">{file.status.replace(/_/g, ' ')}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">
              Human-in-the-Loop Escalation Alerts
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('hitl_queue')}
              className="text-xs font-medium text-emerald-700 hover:text-emerald-800 whitespace-nowrap"
            >
              Open HITL Queue
            </button>
          </div>
          {pendingEscalations.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              All deterministic compliance guardrails are clear for this property.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {pendingEscalations.map((esc) => (
                <div key={esc.escalationId} className="px-5 py-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      {esc.triggerType.replace(/_/g, ' ')}
                    </span>
                    <span className="text-xs font-mono text-slate-500">
                      Target: {esc.targetRole}
                    </span>
                  </div>
                  <p className="text-sm text-slate-900">{esc.summary}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
