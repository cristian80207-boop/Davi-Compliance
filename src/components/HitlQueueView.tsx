import React, { useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { CheckCircle2, ShieldAlert, XCircle } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { appendAuditLog, sha256Hex } from '../lib/complianceStore';
import type {
  ComplianceProperty,
  ComplianceRole,
  HitlEscalation,
} from '../types/compliance';

interface HitlQueueViewProps {
  tenantId: string;
  property: ComplianceProperty;
  escalations: HitlEscalation[];
  activeRole: ComplianceRole;
  actorUid: string;
}

export const HitlQueueView: React.FC<HitlQueueViewProps> = ({
  tenantId,
  property,
  escalations,
  activeRole,
  actorUid,
}) => {
  const [filter, setFilter] = useState<'PENDING' | 'ALL'>('PENDING');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [processingId, setProcessingId] = useState<string | null>(null);

  const visible =
    filter === 'PENDING'
      ? escalations.filter((e) => e.status === 'PENDING_HUMAN_SIGN_OFF')
      : escalations;

  function canResolve(esc: HitlEscalation): boolean {
    if (activeRole === 'SUPER_ADMIN' || activeRole === 'TENANT_ADMIN') return true;
    if (activeRole === 'COMPLIANCE_OFFICER') return true;
    if (activeRole === 'PROPERTY_MANAGER' && esc.targetRole === 'PROPERTY_MANAGER') return true;
    return false;
  }

  async function handleResolution(esc: HitlEscalation, decision: 'APPROVED_SIGNED' | 'REJECTED_HALTED') {
    if (!canResolve(esc)) return;
    setProcessingId(esc.escalationId);
    const noteText = (notes[esc.escalationId] || '').trim() || `Reviewed by ${activeRole} (${actorUid})`;
    const escPath = `tenants/${tenantId}/davi_ai_modules/compliance/properties/${property.propertyId}/escalations/${esc.escalationId}`;

    try {
      const nextHash = await sha256Hex({ ...esc, status: decision, resolvedBy: actorUid, noteText });
      await updateDoc(
        doc(
          db,
          'tenants',
          tenantId,
          'davi_ai_modules',
          'compliance',
          'properties',
          property.propertyId,
          'escalations',
          esc.escalationId
        ),
        {
          status: decision,
          resolvedBy: actorUid,
          resolutionNote: noteText.slice(0, 1000),
          sha256Hash: nextHash,
          updatedAt: serverTimestamp(),
        }
      );

      // Propagate human decision to underlying resource when approved
      if (decision === 'APPROVED_SIGNED') {
        if (esc.resourceType === 'TRACS_SUBMISSION') {
          await updateDoc(
            doc(
              db,
              'tenants',
              tenantId,
              'davi_ai_modules',
              'compliance',
              'properties',
              property.propertyId,
              'tracs_submissions',
              esc.resourceId
            ),
            {
              requiresHitl: false,
              signedOffBy: actorUid,
              status: 'TRANSMITTED',
              sha256Hash: nextHash,
              updatedAt: serverTimestamp(),
            }
          );
        } else if (esc.resourceType === 'STATUTORY_NOTICE') {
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
              esc.resourceId
            ),
            {
              requiresHitl: false,
              signedOffBy: actorUid,
              proofOfServiceStatus: 'POSTED_AND_MAILED',
              status: 'ISSUED_SERVED',
              sha256Hash: nextHash,
              updatedAt: serverTimestamp(),
            }
          );
        } else if (esc.resourceType === 'TENANT_FILE') {
          await updateDoc(
            doc(
              db,
              'tenants',
              tenantId,
              'davi_ai_modules',
              'compliance',
              'properties',
              property.propertyId,
              'tenant_files',
              esc.resourceId
            ),
            {
              status: 'COMPLIANT',
              sha256Hash: nextHash,
              updatedAt: serverTimestamp(),
            }
          );
        }
      }

      await appendAuditLog({
        tenantId,
        propertyId: property.propertyId,
        actorUid,
        actorRole: activeRole,
        action: `HITL_${decision}`,
        resourcePath: `/${escPath}`,
        payloadForHash: { escalationId: esc.escalationId, decision, noteText },
        escalationRequired: false,
        status: decision,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, escPath);
    } finally {
      setProcessingId(null);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div className="space-y-1">
          <p className="text-xs font-medium text-slate-500">
            Deterministic Guardrail Interlocks · {property.name}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Human-in-the-Loop (HITL) Escalation Queue
          </h1>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
          <button
            type="button"
            onClick={() => setFilter('PENDING')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              filter === 'PENDING'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Pending Sign-Off ({escalations.filter((e) => e.status === 'PENDING_HUMAN_SIGN_OFF').length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('ALL')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              filter === 'ALL'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All Escalations ({escalations.length})
          </button>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-2">
          <CheckCircle2 className="w-6 h-6 text-emerald-700 mx-auto" />
          <p className="text-sm font-medium text-slate-900">
            No pending HITL escalation holds in this view.
          </p>
          <p className="text-xs text-slate-500">
            TRACS variances &gt; $1.00, 140% NAUR triggers, student exemptions, and statutory notices appear here when halted.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {visible.map((esc) => {
            const allowed = canResolve(esc);
            const isPending = esc.status === 'PENDING_HUMAN_SIGN_OFF';
            return (
              <article
                key={esc.escalationId}
                className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                        <ShieldAlert className="w-3.5 h-3.5" />
                        {esc.triggerType.replace(/_/g, ' ')}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-slate-600">
                        {esc.resourceType} ({esc.resourceId})
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-slate-600">
                        Target: {esc.targetRole}
                      </span>
                    </div>
                    <h2 className="text-base font-semibold text-slate-900">{esc.summary}</h2>
                  </div>

                  <div className="text-right text-xs">
                    <p className="font-mono tabular-nums text-slate-600">
                      AI Confidence: {esc.confidenceScore.toFixed(1)}%
                    </p>
                    <p
                      className={`font-medium ${
                        esc.status === 'APPROVED_SIGNED'
                          ? 'text-emerald-700'
                          : esc.status === 'REJECTED_HALTED'
                            ? 'text-red-700'
                            : 'text-amber-700'
                      }`}
                    >
                      {esc.status.replace(/_/g, ' ')}
                    </p>
                  </div>
                </div>

                <p className="text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-md p-3">
                  {esc.aiReasoning}
                </p>

                <p className="text-xs font-mono text-slate-500 break-all">
                  SHA-256: {esc.sha256Hash}
                </p>

                {isPending ? (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
                    <input
                      type="text"
                      value={notes[esc.escalationId] ?? ''}
                      onChange={(e) =>
                        setNotes((prev) => ({ ...prev, [esc.escalationId]: e.target.value }))
                      }
                      disabled={!allowed}
                      placeholder="Enter operator verification note or statutory sign-off citation..."
                      className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-100"
                    />
                    {allowed ? (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={processingId === esc.escalationId}
                          onClick={() => handleResolution(esc, 'APPROVED_SIGNED')}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md disabled:opacity-50 whitespace-nowrap"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Approve & Digital Sign-Off
                        </button>
                        <button
                          type="button"
                          disabled={processingId === esc.escalationId}
                          onClick={() => handleResolution(esc, 'REJECTED_HALTED')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 bg-white border border-red-300 hover:bg-red-50 rounded-md disabled:opacity-50 whitespace-nowrap"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Halt & Reject
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-amber-700 font-medium whitespace-nowrap">
                        Sign-off locked to {esc.targetRole} or TENANT_ADMIN
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="text-xs text-slate-600">
                    Resolution Note: {esc.resolutionNote || 'Recorded'} · Signed By: {esc.resolvedBy || 'Operator'}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
