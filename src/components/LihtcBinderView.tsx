import React, { useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { QRCodeSVG } from 'qrcode.react';
import { Check, ClipboardCheck, Printer, QrCode, ShieldCheck } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { appendAuditLog, toggleBinderTab } from '../lib/complianceStore';
import { checkPermission } from '../lib/rbac';
import {
  BINDER_TABS,
  type BinderTabCode,
  type ComplianceProperty,
  type ComplianceRole,
  type TenantComplianceFile,
} from '../types/compliance';

interface LihtcBinderViewProps {
  tenantId: string;
  property: ComplianceProperty;
  files: TenantComplianceFile[];
  activeRole: ComplianceRole;
  actorUid: string;
}

interface MorReport {
  deterministicScore: number;
  rating: string;
  completedTabsCount: number;
  totalTabsPossible: number;
  overIncomeCount: number;
  studentFlags: number;
  aiAudit: {
    executiveFinding: string;
    deficiencies: string[];
    remediationPriorities: string[];
  };
}

export const LihtcBinderView: React.FC<LihtcBinderViewProps> = ({
  tenantId,
  property,
  files,
  activeRole,
  actorUid,
}) => {
  const canGenerateQr = checkPermission(activeRole, 'BINDER_QR_GENERATION') === 'ALLOW';
  const canRunMockAudit = checkPermission(activeRole, 'MOR_MOCK_AUDIT') === 'ALLOW';
  const canSignOffMor = checkPermission(activeRole, 'MOR_FINAL_SIGNOFF') === 'ALLOW';

  const [selectedFileId, setSelectedFileId] = useState<string>(files[0]?.fileId ?? '');
  const [selectedTabForQr, setSelectedTabForQr] = useState<BinderTabCode>('TAB_III');
  const [togglingTab, setTogglingTab] = useState<string | null>(null);
  const [runningAudit, setRunningAudit] = useState(false);
  const [morReport, setMorReport] = useState<MorReport | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);

  const activeFile = files.find((f) => f.fileId === selectedFileId) ?? files[0];

  const qrPayload = activeFile
    ? JSON.stringify({
        sys: 'ROLLERO_DAVI_COMPLIANCE',
        tenantId,
        propertyId: property.propertyId,
        fileId: activeFile.fileId,
        unit: activeFile.unitNumber,
        tab: selectedTabForQr,
        sha256: activeFile.sha256Hash,
        path: `/tenants/${tenantId}/davi_ai_modules/compliance/properties/${property.propertyId}/tenant_files/${activeFile.fileId}`,
      })
    : '';

  async function handleToggleTab(file: TenantComplianceFile, tabCode: BinderTabCode) {
    if (!canGenerateQr) return;
    setTogglingTab(`${file.fileId}_${tabCode}`);
    try {
      await toggleBinderTab({
        tenantId,
        propertyId: property.propertyId,
        file,
        tabCode,
        actorUid,
        actorRole: activeRole,
      });
    } finally {
      setTogglingTab(null);
    }
  }

  async function handleRunMorAudit() {
    if (!canRunMockAudit) return;
    setRunningAudit(true);
    setAuditError(null);
    try {
      const res = await fetch('/api/compliance/mor/mock-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          propertyName: property.name,
          setAsideElection: property.setAsideElection,
          files,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'MOR mock audit failed.');

      const propPath = `tenants/${tenantId}/davi_ai_modules/compliance/properties/${property.propertyId}`;
      try {
        await updateDoc(
          doc(
            db,
            'tenants',
            tenantId,
            'davi_ai_modules',
            'compliance',
            'properties',
            property.propertyId
          ),
          {
            morReadinessScore: data.deterministicScore,
            binderSyncStatus: data.deterministicScore >= 90 ? 'SYNCED' : 'NEEDS_PRINT',
            updatedAt: serverTimestamp(),
          }
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, propPath);
      }

      await appendAuditLog({
        tenantId,
        propertyId: property.propertyId,
        actorUid,
        actorRole: 'AI_SUB_AGENT',
        action: 'MOR_MOCK_AUDIT_EXECUTED',
        resourcePath: `/${propPath}`,
        payloadForHash: data,
        escalationRequired: false,
        status: `SCORE_${data.deterministicScore}`,
      });

      setMorReport(data);
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'MOR mock audit failed.');
    } finally {
      setRunningAudit(false);
    }
  }

  async function handleExportHfaPackage() {
    if (!canSignOffMor) return;
    const propPath = `tenants/${tenantId}/davi_ai_modules/compliance/properties/${property.propertyId}`;
    const exportObj = {
      exportedAt: new Date().toISOString(),
      tenantId,
      property,
      files,
      morReport,
      signedOffByUid: actorUid,
      signedOffRole: activeRole,
    };
    const blob = new Blob([JSON.stringify(exportObj, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `HFA_MOR_Package_${property.propertyId}.json`;
    a.click();
    URL.revokeObjectURL(url);

    await appendAuditLog({
      tenantId,
      propertyId: property.propertyId,
      actorUid,
      actorRole: activeRole,
      action: 'MOR_OFFICIAL_HFA_PACKAGE_EXPORTED',
      resourcePath: `/${propPath}`,
      payloadForHash: exportObj,
      escalationRequired: false,
      status: 'SIGNED_EXPORTED',
    });
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-6 no-print">
        <div className="space-y-1">
          <p className="text-xs font-medium text-slate-500">
            IRS §42 LIHTC & CHFA Dual-Mode Physical 3-Ring Binder Sync · {property.name}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            8-Tab Binder Parity & MOR Audit Preparation
          </h1>
        </div>
        <div className="flex items-center gap-3">
          {canRunMockAudit && (
            <button
              type="button"
              disabled={runningAudit}
              onClick={handleRunMorAudit}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <ClipboardCheck className="w-4 h-4" />
              {runningAudit ? 'Auditing Files...' : 'Run MOR Mock Audit'}
            </button>
          )}
          {canSignOffMor ? (
            <button
              type="button"
              onClick={handleExportHfaPackage}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Sign & Export HFA Package
            </button>
          ) : (
            <span className="text-xs text-slate-500 whitespace-nowrap">
              HFA Final Sign-Off requires TENANT_ADMIN
            </span>
          )}
        </div>
      </div>

      {auditError && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-sm text-red-800 no-print">
          {auditError}
        </div>
      )}

      {morReport && (
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 no-print">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              <h2 className="text-base font-semibold text-slate-900">
                LIHTC & MOR Mock Audit Report — {morReport.rating.replace(/_/g, ' ')}
              </h2>
            </div>
            <span className="text-sm font-mono tabular-nums font-semibold text-slate-900">
              Score: {morReport.deterministicScore}/100 · {morReport.completedTabsCount}/{morReport.totalTabsPossible} Tabs
            </span>
          </div>
          <p className="text-sm text-slate-700">{morReport.aiAudit.executiveFinding}</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <p className="text-xs font-semibold text-slate-500 mb-2">Identified Deficiencies</p>
              <ul className="space-y-1 text-sm text-slate-700 list-disc pl-5">
                {morReport.aiAudit.deficiencies.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-500 mb-2">Remediation Priorities</p>
              <ul className="space-y-1 text-sm text-slate-700 list-disc pl-5">
                {morReport.aiAudit.remediationPriorities.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}

      {/* Unit Selector & 8-Tab Interactive Checklist + Printable Dynamic QR Cover Sheet */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden no-print">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Standard 8-Tab File Structure (Tabs I–VIII)
              </h2>
              <p className="text-xs text-slate-500">
                Synchronize physical 3-ring compliance binder tabs with SHA-256 hashed Firestore records.
              </p>
            </div>
            <select
              value={activeFile?.fileId ?? ''}
              onChange={(e) => setSelectedFileId(e.target.value)}
              className="px-3 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
            >
              {files.map((f) => (
                <option key={f.fileId} value={f.fileId}>
                  Unit {f.unitNumber} — {f.headOfHousehold} ({f.completedTabs.length}/8)
                </option>
              ))}
            </select>
          </div>

          {!activeFile ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No household files available in this property.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {BINDER_TABS.map((tab) => {
                const isDone = activeFile.completedTabs.includes(tab.code);
                const isBusy = togglingTab === `${activeFile.fileId}_${tab.code}`;
                return (
                  <div
                    key={tab.code}
                    className="px-5 py-3.5 flex items-start justify-between gap-4 hover:bg-slate-50"
                  >
                    <div className="space-y-0.5">
                      <p className="text-sm font-medium text-slate-900">
                        Tab {tab.roman}: {tab.title}
                      </p>
                      <p className="text-xs text-slate-500">{tab.requiredDocs}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setSelectedTabForQr(tab.code)}
                        className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                          selectedTabForQr === tab.code
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        Target QR
                      </button>
                      <button
                        type="button"
                        disabled={!canGenerateQr || isBusy}
                        onClick={() => handleToggleTab(activeFile, tab.code)}
                        className={`inline-flex items-center gap-1 px-3 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap disabled:opacity-50 ${
                          isDone
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                            : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {isDone && <Check className="w-3.5 h-3.5" />}
                        {isBusy ? 'Syncing...' : isDone ? 'Verified' : 'Mark Filed'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Printable Dynamic QR Cover Sheet */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-6 space-y-5 print-only-sheet">
          <div className="flex items-center justify-between border-b border-slate-200 pb-4">
            <div className="flex items-center gap-2">
              <QrCode className="w-4 h-4 text-slate-700" />
              <h2 className="text-base font-semibold text-slate-900">
                Dynamic 3-Ring Binder QR Cover Sheet
              </h2>
            </div>
            {canGenerateQr && (
              <button
                type="button"
                onClick={() => window.print()}
                className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Sheet
              </button>
            )}
          </div>

          {activeFile ? (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row items-center gap-5 bg-slate-50 border border-slate-200 rounded-lg p-5">
                <div className="bg-white p-3 border border-slate-200 rounded-md shrink-0">
                  <QRCodeSVG value={qrPayload} size={144} level="M" />
                </div>
                <div className="space-y-1.5 text-sm min-w-0">
                  <p className="font-semibold text-slate-900">
                    {property.name} · Unit {activeFile.unitNumber}
                  </p>
                  <p className="text-slate-700">{activeFile.headOfHousehold}</p>
                  <p className="text-xs font-mono text-slate-600">
                    Active Divider: {BINDER_TABS.find((t) => t.code === selectedTabForQr)?.title}
                  </p>
                  <p className="text-xs font-mono text-slate-500">
                    Parity: {activeFile.completedTabs.length} / 8 Tabs Verified
                  </p>
                </div>
              </div>

              <div className="space-y-2 text-xs">
                <div>
                  <p className="font-medium text-slate-500">Firestore Canonical Record Path</p>
                  <p className="font-mono text-slate-800 break-all bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 mt-1">
                    /tenants/{tenantId}/davi_ai_modules/compliance/properties/{property.propertyId}/tenant_files/{activeFile.fileId}
                  </p>
                </div>
                <div>
                  <p className="font-medium text-slate-500">Immutable SHA-256 Digest (x-goog-meta-sha256)</p>
                  <p className="font-mono text-slate-800 break-all bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 mt-1">
                    {activeFile.sha256Hash}
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-500">Select a unit file to render its QR cover sheet.</p>
          )}
        </section>
      </div>
    </div>
  );
};
