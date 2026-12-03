import React, { useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { CheckCircle2, FileText, Lock, Scale } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { appendAuditLog, sha256Hex } from '../lib/complianceStore';
import { checkPermission } from '../lib/rbac';
import type {
  ComplianceProperty,
  ComplianceRole,
  StatutoryNotice,
  TenantComplianceFile,
} from '../types/compliance';

interface StatutoryNoticesViewProps {
  tenantId: string;
  ownerUid: string;
  property: ComplianceProperty;
  files: TenantComplianceFile[];
  notices: StatutoryNotice[];
  activeRole: ComplianceRole;
  actorUid: string;
}

export const StatutoryNoticesView: React.FC<StatutoryNoticesViewProps> = ({
  tenantId,
  ownerUid,
  property,
  files,
  notices,
  activeRole,
  actorUid,
}) => {
  const canDraft = checkPermission(activeRole, 'STATUTORY_NOTICE_DRAFT') === 'ALLOW';
  const execPerm = checkPermission(activeRole, 'STATUTORY_NOTICE_EXECUTION');
  const canExecuteFinal = execPerm === 'ALLOW';

  const [noticeType, setNoticeType] = useState<StatutoryNotice['noticeType']>('CO_10_DAY_RESIDENTIAL_DEMAND');
  const [unitNumber, setUnitNumber] = useState(files[0]?.unitNumber ?? '104B');
  const [residentName, setResidentName] = useState(files[0]?.headOfHousehold ?? 'Elena Martinez');
  const [amountDue, setAmountDue] = useState('');
  const [reasonContext, setReasonContext] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [issuingId, setIssuingId] = useState<string | null>(null);

  async function handleDraftNotice(e: React.FormEvent) {
    e.preventDefault();
    if (!canDraft) return;
    setDrafting(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/compliance/notices/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId,
          propertyId: property.propertyId,
          propertyName: property.name,
          noticeType,
          unitNumber,
          residentName,
          amountDue: amountDue ? Number(amountDue) : undefined,
          reasonContext,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to draft statutory notice.');

      const noticeId = `notice_${Date.now().toString().slice(-6)}`;
      const noticePath = `tenants/${tenantId}/davi_ai_modules/compliance/properties/${property.propertyId}/statutory_notices/${noticeId}`;

      await setDoc(
        doc(
          db,
          'tenants',
          tenantId,
          'davi_ai_modules',
          'compliance',
          'properties',
          property.propertyId,
          'statutory_notices',
          noticeId
        ),
        {
          noticeId,
          propertyId: property.propertyId,
          noticeType,
          unitNumber: unitNumber.trim(),
          residentName: residentName.trim(),
          curePeriodDays: data.curePeriodDays,
          statutoryBasis: data.statutoryBasis,
          draftBody: data.draftBody.slice(0, 10000),
          proofOfServiceStatus: 'NOT_SERVED',
          requiresHitl: true,
          sha256Hash: data.sha256Hash,
          status: 'PENDING_HUMAN_SIGN_OFF',
          ownerUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }
      );

      // Deterministic Statutory Notice Lock creates HITL escalation
      const escId = `esc_${noticeId}`;
      const escPayload = {
        escalationId: escId,
        propertyId: property.propertyId,
        triggerType: 'ADVERSE_ACTION_LEGAL' as const,
        targetRole: 'COMPLIANCE_OFFICER' as const,
        resourceType: 'STATUTORY_NOTICE' as const,
        resourceId: noticeId,
        summary: `${noticeType.replace(/_/g, ' ')} for Unit ${unitNumber} (${residentName}) requires HITL sign-off.`,
        aiReasoning: `Drafted under ${data.statutoryBasis} (${data.curePeriodDays}-day cure period). Autonomous legal service is blocked by Governance §3.3.`,
        confidenceScore: Number(data.confidenceScore ?? 96),
        status: 'PENDING_HUMAN_SIGN_OFF' as const,
        ownerUid,
      };
      await setDoc(
        doc(
          db,
          'tenants',
          tenantId,
          'davi_ai_modules',
          'compliance',
          'properties',
          property.propertyId,
          'escalations',
          escId
        ),
        {
          ...escPayload,
          sha256Hash: await sha256Hex(escPayload),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }
      );

      await appendAuditLog({
        tenantId,
        propertyId: property.propertyId,
        actorUid,
        actorRole: 'AI_SUB_AGENT',
        action: 'STATUTORY_NOTICE_DRAFTED',
        resourcePath: `/${noticePath}`,
        payloadForHash: data,
        escalationRequired: true,
        status: 'PENDING_HUMAN_SIGN_OFF',
      });

      setReasonContext('');
      setAmountDue('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to draft statutory notice.');
    } finally {
      setDrafting(false);
    }
  }

  async function handleExecuteAndServe(
    notice: StatutoryNotice,
    proof: 'POSTED_AND_MAILED' | 'PERSONAL_SERVICE_VERIFIED'
  ) {
    if (!canExecuteFinal) return;
    setIssuingId(notice.noticeId);
    const noticePath = `tenants/${tenantId}/davi_ai_modules/compliance/properties/${property.propertyId}/statutory_notices/${notice.noticeId}`;
    try {
      const sha256Hash = await sha256Hex({ ...notice, proofOfServiceStatus: proof, signedOffBy: actorUid });
      await updateDoc(
        doc(
          db,
          'tenants',
          tenantId,
          'davi_ai_modules',
          'compliance',
          'properties',
          property.propertyId,
          'statutory_notices',
          notice.noticeId
        ),
        {
          proofOfServiceStatus: proof,
          requiresHitl: false,
          signedOffBy: actorUid,
          sha256Hash,
          status: 'ISSUED_SERVED',
          updatedAt: serverTimestamp(),
        }
      );

      await appendAuditLog({
        tenantId,
        propertyId: property.propertyId,
        actorUid,
        actorRole: activeRole,
        action: 'STATUTORY_NOTICE_ISSUED_SERVED',
        resourcePath: `/${noticePath}`,
        payloadForHash: { noticeId: notice.noticeId, proof },
        escalationRequired: false,
        status: 'ISSUED_SERVED',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, noticePath);
    } finally {
      setIssuingId(null);
    }
  }

  return (
    <div className="space-y-8">
      <div className="border-b border-slate-200 pb-6 space-y-1">
        <p className="text-xs font-medium text-slate-500">
          Colorado Revised Statutes (C.R.S.) & HUD 4350.3 · {property.name}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Statutory Notice Automation & Proof-of-Service Ledger
        </h1>
      </div>

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-sm text-red-800">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Draft Form */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
            <Scale className="w-4 h-4 text-slate-700" />
            <h2 className="text-base font-semibold text-slate-900">
              Generate Statutory Notice Draft
            </h2>
          </div>

          {!canDraft ? (
            <p className="text-sm text-slate-600">
              Your active role ({activeRole}) has read-only or restricted access to statutory notice drafting.
            </p>
          ) : (
            <form onSubmit={handleDraftNotice} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Jurisdictional Notice Template
                </label>
                <select
                  value={noticeType}
                  onChange={(e) => setNoticeType(e.target.value as StatutoryNotice['noticeType'])}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="CO_10_DAY_RESIDENTIAL_DEMAND">
                    Colorado 10-Day Residential Demand (C.R.S. § 13-40-104)
                  </option>
                  <option value="CO_3_DAY_COMMERCIAL_EXEMPT">
                    Colorado 3-Day Exempt / Substantial Violation
                  </option>
                  <option value="RECERT_NON_COMPLIANCE">
                    HUD 120 / 90 / 60-Day Recertification Non-Compliance
                  </option>
                  <option value="ADVERSE_ACTION_NOTICE">Adverse Action / Eligibility Notice</option>
                  <option value="RENT_ADJUSTMENT_NOTICE">Statutory Rent Adjustment Notice</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Unit</label>
                  <input
                    type="text"
                    required
                    value={unitNumber}
                    onChange={(e) => setUnitNumber(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Resident Name</label>
                  <input
                    type="text"
                    required
                    value={residentName}
                    onChange={(e) => setResidentName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Balance / Rent Delta (Optional $)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={amountDue}
                  onChange={(e) => setAmountDue(e.target.value)}
                  placeholder="Leave blank if documentation cure only"
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Compliance Basis / Cure Details
                </label>
                <textarea
                  rows={3}
                  value={reasonContext}
                  onChange={(e) => setReasonContext(e.target.value)}
                  placeholder="Specify missing Tab II VOE, overdue annual recertification packet, or lease cure requirement..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-md p-3 text-xs text-slate-600 flex items-start gap-2">
                <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  Deterministic Notice Lock: Drafts cannot be served autonomously and require human digital sign-off.
                </span>
              </div>

              <button
                type="submit"
                disabled={drafting}
                className="w-full px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md disabled:opacity-50"
              >
                {drafting ? 'Generating Statutory Draft...' : 'Draft Notice via Legal Sub-Agent'}
              </button>
            </form>
          )}
        </section>

        {/* Notice Queue */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-slate-700" />
              <h2 className="text-base font-semibold text-slate-900">
                Generated Notices & Proof-of-Service Status
              </h2>
            </div>
            <span className="text-xs font-mono text-slate-500">{notices.length} records</span>
          </div>

          {notices.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No statutory notices drafted for this property yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {notices.map((notice) => (
                <div key={notice.noticeId} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        Unit {notice.unitNumber} · {notice.residentName} ·{' '}
                        {notice.noticeType.replace(/_/g, ' ')}
                      </p>
                      <p className="text-xs text-slate-500">
                        {notice.statutoryBasis} · {notice.curePeriodDays}-day cure window
                      </p>
                    </div>
                    {notice.status === 'ISSUED_SERVED' ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Issued ({notice.proofOfServiceStatus.replace(/_/g, ' ')})
                      </span>
                    ) : (
                      <span className="text-xs font-medium text-amber-700">
                        Pending HITL Sign-Off
                      </span>
                    )}
                  </div>

                  <pre className="text-xs font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded-md p-3 whitespace-pre-wrap max-h-44 overflow-y-auto">
                    {notice.draftBody}
                  </pre>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs font-mono text-slate-500 truncate max-w-xs">
                      SHA-256: {notice.sha256Hash}
                    </span>

                    {notice.status !== 'ISSUED_SERVED' && (
                      <div className="flex items-center gap-2">
                        {canExecuteFinal ? (
                          <>
                            <button
                              type="button"
                              disabled={issuingId === notice.noticeId}
                              onClick={() => handleExecuteAndServe(notice, 'POSTED_AND_MAILED')}
                              className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md disabled:opacity-50 whitespace-nowrap"
                            >
                              Sign & Serve (Posted + Mailed)
                            </button>
                            <button
                              type="button"
                              disabled={issuingId === notice.noticeId}
                              onClick={() => handleExecuteAndServe(notice, 'PERSONAL_SERVICE_VERIFIED')}
                              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md disabled:opacity-50 whitespace-nowrap"
                            >
                              Personal Service
                            </button>
                          </>
                        ) : (
                          <span className="text-xs text-amber-700 font-medium">
                            Escalated: Final execution requires COMPLIANCE_OFFICER or TENANT_ADMIN
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
