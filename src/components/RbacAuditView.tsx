import React, { useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Download, Lock, Shield, UserPlus } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { appendAuditLog } from '../lib/complianceStore';
import { checkPermission, RBAC_MATRIX, ROLE_LABELS } from '../lib/rbac';
import type {
  AuditLogRecord,
  ComplianceProperty,
  ComplianceRole,
  TenantMember,
  TenantOrganization,
} from '../types/compliance';

interface RbacAuditViewProps {
  tenantOrg: TenantOrganization;
  properties: ComplianceProperty[];
  members: TenantMember[];
  auditLogs: AuditLogRecord[];
  activeRole: ComplianceRole;
  actorUid: string;
}

export const RbacAuditView: React.FC<RbacAuditViewProps> = ({
  tenantOrg,
  properties,
  members,
  auditLogs,
  activeRole,
  actorUid,
}) => {
  const canConfigTenant = checkPermission(activeRole, 'TENANT_AMI_CONFIG') === 'ALLOW';
  const canProvisionUsers = checkPermission(activeRole, 'USER_ROLE_PROVISIONING') === 'ALLOW';
  const canLockout = checkPermission(activeRole, 'GLOBAL_EMERGENCY_LOCKOUT') === 'ALLOW';

  const [amiYear, setAmiYear] = useState(String(tenantOrg.amiScheduleYear));
  const [election, setElection] = useState(tenantOrg.lihtcElection);
  const [savingOrg, setSavingOrg] = useState(false);

  const [newMemberEmail, setNewMemberEmail] = useState('');
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberRole, setNewMemberRole] = useState<ComplianceRole>('COMPLIANCE_OFFICER');
  const [savingMember, setSavingMember] = useState(false);

  const [logSearch, setLogSearch] = useState('');

  const filteredLogs = auditLogs.filter((log) => {
    const q = logSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      log.action.toLowerCase().includes(q) ||
      log.resourcePath.toLowerCase().includes(q) ||
      log.sha256Hash.toLowerCase().includes(q) ||
      log.actorRole.toLowerCase().includes(q)
    );
  });

  async function handleSaveTenantConfig(e: React.FormEvent) {
    e.preventDefault();
    if (!canConfigTenant) return;
    setSavingOrg(true);
    const path = `tenants/${tenantOrg.tenantId}`;
    try {
      const parsedYear = Math.max(2020, Math.min(2035, Number.parseInt(amiYear, 10) || 2026));
      await updateDoc(doc(db, 'tenants', tenantOrg.tenantId), {
        amiScheduleYear: parsedYear,
        lihtcElection: election,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog({
        tenantId: tenantOrg.tenantId,
        propertyId: properties[0]?.propertyId ?? 'prop_denver_01',
        actorUid,
        actorRole: activeRole,
        action: 'TENANT_COMPLIANCE_CONFIG_UPDATED',
        resourcePath: `/${path}`,
        payloadForHash: { amiScheduleYear: parsedYear, lihtcElection: election },
        escalationRequired: false,
        status: 'COMMITTED_VERIFIED',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    } finally {
      setSavingOrg(false);
    }
  }

  async function handleToggleLockout() {
    if (!canLockout) return;
    const nextLock = !tenantOrg.emergencyLockout;
    const path = `tenants/${tenantOrg.tenantId}`;
    try {
      await updateDoc(doc(db, 'tenants', tenantOrg.tenantId), {
        emergencyLockout: nextLock,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog({
        tenantId: tenantOrg.tenantId,
        propertyId: properties[0]?.propertyId ?? 'prop_denver_01',
        actorUid,
        actorRole: activeRole,
        action: nextLock ? 'EMERGENCY_LOCKOUT_ENABLED' : 'EMERGENCY_LOCKOUT_CLEARED',
        resourcePath: `/${path}`,
        payloadForHash: { emergencyLockout: nextLock },
        escalationRequired: nextLock,
        status: nextLock ? 'LOCKED_OUT' : 'OPERATIONAL',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    if (!canProvisionUsers) return;
    setSavingMember(true);
    const uid = `usr_${newMemberEmail.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14)}_${Date.now()
      .toString()
      .slice(-4)}`;
    const path = `tenants/${tenantOrg.tenantId}/members/${uid}`;
    try {
      await setDoc(doc(db, 'tenants', tenantOrg.tenantId, 'members', uid), {
        uid,
        tenantId: tenantOrg.tenantId,
        email: newMemberEmail.trim(),
        displayName: newMemberName.trim(),
        role: newMemberRole,
        accessibleProperties: properties.map((p) => p.propertyId),
        status: 'ACTIVE',
        ownerUid: tenantOrg.ownerUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog({
        tenantId: tenantOrg.tenantId,
        propertyId: properties[0]?.propertyId ?? 'prop_denver_01',
        actorUid,
        actorRole: activeRole,
        action: 'MEMBER_ROLE_PROVISIONED',
        resourcePath: `/${path}`,
        payloadForHash: { uid, email: newMemberEmail, role: newMemberRole },
        escalationRequired: false,
        status: 'ACTIVE',
      });
      setNewMemberEmail('');
      setNewMemberName('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    } finally {
      setSavingMember(false);
    }
  }

  function handleExportAuditLogs() {
    const blob = new Blob([JSON.stringify(filteredLogs, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `audit_logs_${tenantOrg.tenantId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div className="space-y-1">
          <p className="text-xs font-medium text-slate-500">
            Zero-Trust Tenant Isolation · {tenantOrg.tenantId}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            RBAC Governance, Tenant Settings & Immutable Audit Ledger
          </h1>
        </div>
        {canLockout && (
          <button
            type="button"
            onClick={handleToggleLockout}
            className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tenantOrg.emergencyLockout
                ? 'bg-red-700 text-white hover:bg-red-800'
                : 'bg-white border border-red-300 text-red-700 hover:bg-red-50'
            }`}
          >
            <Lock className="w-4 h-4" />
            {tenantOrg.emergencyLockout ? 'Clear Emergency Lockout' : 'Trigger Emergency Lockout'}
          </button>
        )}
      </div>

      {/* Tenant Settings & Member Provisioning */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h2 className="text-base font-semibold text-slate-900">
            Tenant Compliance Config & AMI Schedule
          </h2>
          <form onSubmit={handleSaveTenantConfig} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">HUD AMI Table Year</label>
                <input
                  type="number"
                  min={2020}
                  max={2035}
                  disabled={!canConfigTenant}
                  value={amiYear}
                  onChange={(e) => setAmiYear(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">LIHTC Set-Aside Election</label>
                <select
                  disabled={!canConfigTenant}
                  value={election}
                  onChange={(e) => setElection(e.target.value as '20_50' | '40_60' | 'AVERAGE_INCOME')}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-100"
                >
                  <option value="20_50">20/50 Minimum Set-Aside</option>
                  <option value="40_60">40/60 Minimum Set-Aside</option>
                  <option value="AVERAGE_INCOME">Average Income Test (20%–80%)</option>
                </select>
              </div>
            </div>
            <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md p-3">
              Packaging Tier: {tenantOrg.packagingTier === 'FULL_ECOSYSTEM' ? 'Full Ecosystem ($2.50–$3.25 PUPM)' : 'Standalone Add-On ($0.75 PUPM)'} · Active Units: {tenantOrg.activeUnits}
            </div>
            {canConfigTenant && (
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingOrg}
                  className="px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md disabled:opacity-50"
                >
                  {savingOrg ? 'Saving...' : 'Save Tenant Config'}
                </button>
              </div>
            )}
          </form>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">
              Authorized Tenant Operators ({members.length})
            </h2>
          </div>

          <div className="divide-y divide-slate-200 border border-slate-200 rounded-md max-h-48 overflow-y-auto">
            {members.map((m) => (
              <div key={m.uid} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-slate-900 truncate">{m.displayName}</p>
                  <p className="text-xs text-slate-500 truncate">{m.email}</p>
                </div>
                <span className="text-xs font-mono text-slate-700 shrink-0">{m.role}</span>
              </div>
            ))}
          </div>

          {canProvisionUsers && (
            <form onSubmit={handleAddMember} className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2">
              <input
                type="text"
                required
                value={newMemberName}
                onChange={(e) => setNewMemberName(e.target.value)}
                placeholder="Operator name"
                className="px-3 py-1.5 text-sm border border-slate-300 rounded-md"
              />
              <input
                type="email"
                required
                value={newMemberEmail}
                onChange={(e) => setNewMemberEmail(e.target.value)}
                placeholder="operator@domain.com"
                className="px-3 py-1.5 text-sm border border-slate-300 rounded-md"
              />
              <div className="flex gap-2">
                <select
                  value={newMemberRole}
                  onChange={(e) => setNewMemberRole(e.target.value as ComplianceRole)}
                  className="flex-1 px-2 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="TENANT_ADMIN">TENANT_ADMIN</option>
                  <option value="COMPLIANCE_OFFICER">COMPLIANCE_OFFICER</option>
                  <option value="PROPERTY_MANAGER">PROPERTY_MANAGER</option>
                  <option value="AUDIT_OBSERVER">AUDIT_OBSERVER</option>
                </select>
                <button
                  type="submit"
                  disabled={savingMember}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md shrink-0"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Add
                </button>
              </div>
            </form>
          )}
        </section>
      </div>

      {/* RBAC Matrix */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
          <Shield className="w-4 h-4 text-slate-700" />
          <h2 className="text-base font-semibold text-slate-900">
            Role-Based Access Control (RBAC) Permission Matrix
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-5">Capability / Action</th>
                {(Object.keys(ROLE_LABELS) as ComplianceRole[]).map((role) => (
                  <th
                    key={role}
                    className={`py-2.5 px-3 font-mono ${
                      role === activeRole ? 'bg-emerald-50 text-emerald-900' : ''
                    }`}
                  >
                    {role}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {RBAC_MATRIX.map((row) => (
                <tr key={row.key} className="hover:bg-slate-50">
                  <td className="py-2.5 px-5 font-medium text-slate-800">{row.label}</td>
                  {(Object.keys(ROLE_LABELS) as ComplianceRole[]).map((role) => {
                    const perm = row.permissions[role];
                    return (
                      <td
                        key={role}
                        className={`py-2.5 px-3 font-mono font-medium ${
                          role === activeRole ? 'bg-emerald-50/40' : ''
                        } ${
                          perm === 'ALLOW'
                            ? 'text-emerald-700'
                            : perm === 'ESCALATE'
                              ? 'text-amber-700'
                              : perm === 'READ_ONLY'
                                ? 'text-slate-600'
                                : 'text-slate-400'
                        }`}
                      >
                        {perm}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Append-Only Immutable Audit Log Engine */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Immutable Append-Only Audit Log (audit_logs)
            </h2>
            <p className="text-xs text-slate-500">
              Updates and deletes are cryptographically blocked at Firestore Security Rules.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="search"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              placeholder="Filter action, role, or SHA-256..."
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-md w-56"
            />
            <button
              type="button"
              onClick={handleExportAuditLogs}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export JSON
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-medium">
                <th className="py-2.5 px-5">Timestamp</th>
                <th className="py-2.5 px-4">Actor Role</th>
                <th className="py-2.5 px-4">Action</th>
                <th className="py-2.5 px-4">Resource Path</th>
                <th className="py-2.5 px-4">SHA-256 Digest</th>
                <th className="py-2.5 px-5 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredLogs.map((log) => (
                <tr key={log.logId} className="hover:bg-slate-50">
                  <td className="py-2.5 px-5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                    {log.timestamp.replace('T', ' ').slice(0, 19)}Z
                  </td>
                  <td className="py-2.5 px-4 font-mono text-slate-800 whitespace-nowrap">
                    {log.actorRole}
                  </td>
                  <td className="py-2.5 px-4 font-medium text-slate-900">{log.action}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-600 max-w-xs truncate">
                    {log.resourcePath}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-slate-500 max-w-[140px] truncate">
                    {log.sha256Hash}
                  </td>
                  <td className="py-2.5 px-5 text-right font-mono text-slate-700 whitespace-nowrap">
                    {log.status}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
