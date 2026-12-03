import React, { useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { AlertTriangle, CheckCircle2, FileCode2, Play, Plus, ShieldCheck } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { appendAuditLog, sha256Hex } from '../lib/complianceStore';
import { checkPermission } from '../lib/rbac';
import type {
  BinderTabCode,
  ComplianceProperty,
  ComplianceRole,
  TenantComplianceFile,
  TracsSubmission,
} from '../types/compliance';

interface HudTracsViewProps {
  tenantId: string;
  ownerUid: string;
  property: ComplianceProperty;
  files: TenantComplianceFile[];
  tracsSubmissions: TracsSubmission[];
  activeRole: ComplianceRole;
  actorUid: string;
}

interface AiEvalState {
  fileId: string;
  summary: string;
  regulatoryCitations: string[];
  actionItems: string[];
  confidenceScore: number;
  recommendedStatus: string;
  requiresHitl: boolean;
}

export const HudTracsView: React.FC<HudTracsViewProps> = ({
  tenantId,
  ownerUid,
  property,
  files,
  tracsSubmissions,
  activeRole,
  actorUid,
}) => {
  const canProcess50059 = checkPermission(activeRole, 'HUD_50059_PROCESSING') === 'ALLOW';
  const canRead50059 = checkPermission(activeRole, 'HUD_50059_PROCESSING') !== 'DENY';
  const canRunTracs = checkPermission(activeRole, 'TRACS_MAT_TRANSMISSION') === 'ALLOW';

  const [showNew50059, setShowNew50059] = useState(false);
  const [unitNumber, setUnitNumber] = useState('');
  const [headOfHousehold, setHeadOfHousehold] = useState('');
  const [householdSize, setHouseholdSize] = useState('2');
  const [certificationType, setCertificationType] = useState<'INITIAL' | 'ANNUAL' | 'INTERIM' | 'TERMINATION'>('ANNUAL');
  const [recertMilestoneDays, setRecertMilestoneDays] = useState('90');
  const [grossAnnualIncome, setGrossAnnualIncome] = useState('42000');
  const [amiLimitPercent, setAmiLimitPercent] = useState<'30' | '50' | '60' | '80'>('60');
  const [incomePercentOfAmi, setIncomePercentOfAmi] = useState('56.5');
  const [studentStatus, setStudentStatus] = useState<'NON_STUDENT' | 'MIXED' | 'ALL_FULL_TIME_EXEMPT_PENDING' | 'EXEMPT_VERIFIED'>('NON_STUDENT');
  const [hapContractAmount, setHapContractAmount] = useState('1120');
  const [tenantRent, setTenantRent] = useState('620');
  const [utilityAllowance, setUtilityAllowance] = useState('95');
  const [savingFile, setSavingFile] = useState(false);

  const [evaluatingId, setEvaluatingId] = useState<string | null>(null);
  const [evalResult, setEvalResult] = useState<AiEvalState | null>(null);
  const [evalError, setEvalError] = useState<string | null>(null);

  // TRACS .MAT state
  const [matType, setMatType] = useState<'MAT10' | 'MAT30'>('MAT30');
  const [batchNumber, setBatchNumber] = useState(`MAT30-${property.propertyId.toUpperCase().slice(0, 6)}-202612`);
  const [hapVoucherAmount, setHapVoucherAmount] = useState('24850.00');
  const [ledgerReconciledAmount, setLedgerReconciledAmount] = useState('24850.00');
  const [matPayload, setMatPayload] = useState(
    `HDR|TRACS202D|CO99M000182|MAT30|20261202|${Math.max(1, files.length)}\nMAT30|104B|MARTINEZ,ELENA|HAP:1180.00|TR:645.00\nSIG:COMPLIANCE_OFFICER_PENDING`
  );
  const [validatingTracs, setValidatingTracs] = useState(false);
  const [tracsFeedback, setTracsFeedback] = useState<string | null>(null);

  async function handleCreate50059(e: React.FormEvent) {
    e.preventDefault();
    if (!canProcess50059) return;
    setSavingFile(true);
    setEvalError(null);
    const fileId = `file_${unitNumber.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now().toString().slice(-4)}`;
    const pctAmi = Number(incomePercentOfAmi) || 0;
    const over140 = pctAmi > 140;
    const days = Number.parseInt(recertMilestoneDays, 10) || 120;
    const status =
      over140 || studentStatus === 'ALL_FULL_TIME_EXEMPT_PENDING'
        ? 'HITL_ESCALATED'
        : days <= 60
          ? 'RECERT_60_DAY'
          : days <= 90
            ? 'RECERT_90_DAY'
            : days <= 120
              ? 'RECERT_120_DAY'
              : 'COMPLIANT';

    const payload = {
      fileId,
      propertyId: property.propertyId,
      unitNumber: unitNumber.trim(),
      headOfHousehold: headOfHousehold.trim(),
      householdSize: Number.parseInt(householdSize, 10) || 1,
      certificationType,
      recertMilestoneDays: days,
      dueDate: new Date(Date.now() + days * 86400000).toISOString().slice(0, 10),
      grossAnnualIncome: Number(grossAnnualIncome) || 0,
      amiLimitPercent: Number(amiLimitPercent) as 30 | 50 | 60 | 80,
      incomePercentOfAmi: pctAmi,
      studentStatus,
      overIncome140Flag: over140,
      hapContractAmount: Number(hapContractAmount) || 0,
      tenantRent: Number(tenantRent) || 0,
      utilityAllowance: Number(utilityAllowance) || 0,
      completedTabs: ['TAB_I', 'TAB_III'] as BinderTabCode[],
      status,
      ownerUid,
    };

    const path = `tenants/${tenantId}/davi_ai_modules/compliance/properties/${property.propertyId}/tenant_files/${fileId}`;
    try {
      const sha256Hash = await sha256Hex(payload);
      await setDoc(
        doc(
          db,
          'tenants',
          tenantId,
          'davi_ai_modules',
          'compliance',
          'properties',
          property.propertyId,
          'tenant_files',
          fileId
        ),
        {
          ...payload,
          sha256Hash,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }
      );

      await appendAuditLog({
        tenantId,
        propertyId: property.propertyId,
        actorUid,
        actorRole: activeRole,
        action: 'HUD_50059_EVENT_CREATED',
        resourcePath: `/${path}`,
        payloadForHash: payload,
        escalationRequired: over140 || studentStatus === 'ALL_FULL_TIME_EXEMPT_PENDING',
        status,
      });

      setUnitNumber('');
      setHeadOfHousehold('');
      setShowNew50059(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    } finally {
      setSavingFile(false);
    }
  }

  async function handleRunSupervisorEval(file: TenantComplianceFile) {
    setEvaluatingId(file.fileId);
    setEvalError(null);
    try {
      const res = await fetch('/api/compliance/supervisor/evaluate-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId, ...file }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'ComplianceSupervisorAgent evaluation failed.');
      }

      const nextStatus = data.deterministic.requiresHitl
        ? 'HITL_ESCALATED'
        : data.aiEvaluation.recommendedStatus || file.status;

      const filePath = `tenants/${tenantId}/davi_ai_modules/compliance/properties/${property.propertyId}/tenant_files/${file.fileId}`;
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
          file.fileId
        ),
        {
          overIncome140Flag: data.deterministic.overIncome140Flag,
          sha256Hash: data.sha256Hash,
          status: nextStatus,
          updatedAt: serverTimestamp(),
        }
      );

      // If deterministic guardrails fired, create HITL escalation tasks in Firestore
      for (const trig of data.deterministic.escalationTriggers || []) {
        const escId = `esc_${trig.triggerType.toLowerCase()}_${file.fileId}_${Date.now().toString().slice(-4)}`;
        const escPayload = {
          escalationId: escId,
          propertyId: property.propertyId,
          triggerType: trig.triggerType,
          targetRole: trig.targetRole,
          resourceType: 'TENANT_FILE' as const,
          resourceId: file.fileId,
          summary: `Unit ${file.unitNumber} (${file.headOfHousehold}): ${trig.reason.slice(0, 220)}`,
          aiReasoning: data.aiEvaluation.summary || trig.reason,
          confidenceScore: Number(data.aiEvaluation.confidenceScore ?? 95),
          status: 'PENDING_HUMAN_SIGN_OFF' as const,
          ownerUid,
        };
        const escHash = await sha256Hex(escPayload);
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
            sha256Hash: escHash,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }
        );
      }

      await appendAuditLog({
        tenantId,
        propertyId: property.propertyId,
        actorUid,
        actorRole: 'AI_SUB_AGENT',
        action: 'SUPERVISOR_AGENT_EVALUATED_50059',
        resourcePath: `/${filePath}`,
        payloadForHash: data,
        escalationRequired: Boolean(data.deterministic.requiresHitl),
        status: data.deterministic.requiresHitl ? 'PENDING_HUMAN_SIGN_OFF' : 'VALIDATED',
      });

      setEvalResult({
        fileId: file.fileId,
        summary: data.aiEvaluation.summary,
        regulatoryCitations: data.aiEvaluation.regulatoryCitations || [],
        actionItems: data.aiEvaluation.actionItems || [],
        confidenceScore: Number(data.aiEvaluation.confidenceScore ?? 95),
        recommendedStatus: nextStatus,
        requiresHitl: Boolean(data.deterministic.requiresHitl),
      });
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : 'Evaluation failed.');
    } finally {
      setEvaluatingId(null);
    }
  }

  async function handleValidateTracs(e: React.FormEvent) {
    e.preventDefault();
    if (!canRunTracs) return;
    setValidatingTracs(true);
    setTracsFeedback(null);
    setEvalError(null);
    try {
      const res = await fetch('/api/compliance/tracs/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId,
          propertyId: property.propertyId,
          matType,
          batchNumber,
          hapVoucherAmount: Number(hapVoucherAmount),
          ledgerReconciledAmount: Number(ledgerReconciledAmount),
          recordCount: Math.max(1, files.length),
          matPayloadPreview: matPayload,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'TRACS validation failed.');

      const submissionId = `tracs_${Date.now().toString().slice(-6)}`;
      const status = data.deterministic.recommendedBatchStatus as 'DRAFT' | 'BLOCKED_HITL';
      const subPath = `tenants/${tenantId}/davi_ai_modules/compliance/properties/${property.propertyId}/tracs_submissions/${submissionId}`;

      await setDoc(
        doc(
          db,
          'tenants',
          tenantId,
          'davi_ai_modules',
          'compliance',
          'properties',
          property.propertyId,
          'tracs_submissions',
          submissionId
        ),
        {
          submissionId,
          propertyId: property.propertyId,
          matType,
          batchNumber: batchNumber.trim(),
          hapVoucherAmount: Number(hapVoucherAmount),
          ledgerReconciledAmount: Number(ledgerReconciledAmount),
          varianceAmount: data.deterministic.varianceAmount,
          recordCount: Math.max(1, files.length),
          matPayloadPreview: matPayload.slice(0, 8000),
          validationStatus: data.deterministic.validationStatus,
          requiresHitl: true,
          sha256Hash: data.sha256Hash,
          status,
          ownerUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }
      );

      if (data.deterministic.validationStatus === 'FAULT_DETECTED') {
        const escId = `esc_tracs_${submissionId}`;
        const escPayload = {
          escalationId: escId,
          propertyId: property.propertyId,
          triggerType: 'TRACS_FAULT' as const,
          targetRole: 'COMPLIANCE_OFFICER' as const,
          resourceType: 'TRACS_SUBMISSION' as const,
          resourceId: submissionId,
          summary: `TRACS ${matType} batch ${batchNumber} halted: ${data.deterministic.faults.join(' ')}`.slice(0, 480),
          aiReasoning: data.aiAnalysis.diagnosticSummary || 'TRACS structural or variance fault detected.',
          confidenceScore: Number(data.aiAnalysis.confidenceScore ?? 97),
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
      }

      await appendAuditLog({
        tenantId,
        propertyId: property.propertyId,
        actorUid,
        actorRole: 'AI_SUB_AGENT',
        action: 'TRACS_MAT_BATCH_VALIDATED',
        resourcePath: `/${subPath}`,
        payloadForHash: data,
        escalationRequired: true,
        status,
      });

      setTracsFeedback(
        `${data.deterministic.validationStatus}: ${data.aiAnalysis.diagnosticSummary} (Variance: $${data.deterministic.varianceAmount.toFixed(2)})`
      );
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : 'TRACS validation failed.');
    } finally {
      setValidatingTracs(false);
    }
  }

  if (!canRead50059) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 text-center space-y-2">
        <h2 className="text-lg font-semibold text-slate-900">
          HUD Form 50059 & TRACS Access Restricted
        </h2>
        <p className="text-sm text-slate-600">
          Your active role ({activeRole}) does not permit HUD 50059 data entry or TRACS .MAT processing per the RBAC Matrix.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div className="space-y-1">
          <p className="text-xs font-medium text-slate-500">
            HUD Handbook 4350.3 REV-1 · {property.name}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            HUD Form 50059 & TRACS .MAT Processing
          </h1>
        </div>
        {canProcess50059 && (
          <button
            type="button"
            onClick={() => setShowNew50059((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            New 50059 Event
          </button>
        )}
      </div>

      {evalError && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-sm text-red-800">
          {evalError}
        </div>
      )}

      {showNew50059 && canProcess50059 && (
        <form
          onSubmit={handleCreate50059}
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">
              Create HUD Form 50059 Recertification Event
            </h2>
            <button
              type="button"
              onClick={() => setShowNew50059(false)}
              className="text-xs font-medium text-slate-500 hover:text-slate-900"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Unit Number</label>
              <input
                type="text"
                required
                value={unitNumber}
                onChange={(e) => setUnitNumber(e.target.value)}
                placeholder="e.g., 214A"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Head of Household</label>
              <input
                type="text"
                required
                value={headOfHousehold}
                onChange={(e) => setHeadOfHousehold(e.target.value)}
                placeholder="Full legal name"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Event Type</label>
              <select
                value={certificationType}
                onChange={(e) =>
                  setCertificationType(
                    e.target.value as 'INITIAL' | 'ANNUAL' | 'INTERIM' | 'TERMINATION'
                  )
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="INITIAL">Initial Certification</option>
                <option value="ANNUAL">Annual Recertification</option>
                <option value="INTERIM">Interim Recertification</option>
                <option value="TERMINATION">Termination</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Days to Deadline</label>
              <input
                type="number"
                min={0}
                max={365}
                value={recertMilestoneDays}
                onChange={(e) => setRecertMilestoneDays(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Gross Annual Income ($)</label>
              <input
                type="number"
                min={0}
                value={grossAnnualIncome}
                onChange={(e) => setGrossAnnualIncome(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Actual % of AMI</label>
              <input
                type="number"
                step="0.1"
                min={0}
                max={400}
                value={incomePercentOfAmi}
                onChange={(e) => setIncomePercentOfAmi(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Unit AMI Limit</label>
              <select
                value={amiLimitPercent}
                onChange={(e) => setAmiLimitPercent(e.target.value as '30' | '50' | '60' | '80')}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md bg-white"
              >
                <option value="30">30% AMI</option>
                <option value="50">50% AMI</option>
                <option value="60">60% AMI</option>
                <option value="80">80% AMI</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Student Status (IRC §42)</label>
              <select
                value={studentStatus}
                onChange={(e) =>
                  setStudentStatus(
                    e.target.value as
                      | 'NON_STUDENT'
                      | 'MIXED'
                      | 'ALL_FULL_TIME_EXEMPT_PENDING'
                      | 'EXEMPT_VERIFIED'
                  )
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="NON_STUDENT">Non-Student Household</option>
                <option value="MIXED">Mixed Student / Non-Student</option>
                <option value="ALL_FULL_TIME_EXEMPT_PENDING">All Full-Time (Exemption Pending)</option>
                <option value="EXEMPT_VERIFIED">All Full-Time (Verified Exempt)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Household Size</label>
              <input
                type="number"
                min={1}
                max={20}
                value={householdSize}
                onChange={(e) => setHouseholdSize(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">HAP Contract ($)</label>
              <input
                type="number"
                min={0}
                value={hapContractAmount}
                onChange={(e) => setHapContractAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Tenant Rent ($)</label>
              <input
                type="number"
                min={0}
                value={tenantRent}
                onChange={(e) => setTenantRent(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Utility Allowance ($)</label>
              <input
                type="number"
                min={0}
                value={utilityAllowance}
                onChange={(e) => setUtilityAllowance(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingFile}
              className="px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md disabled:opacity-50"
            >
              {savingFile ? 'Recording 50059...' : 'Save HUD 50059 Record'}
            </button>
          </div>
        </form>
      )}

      {/* Household 50059 Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Household Form 50059 Ledger & Supervisor Evaluation
            </h2>
            <p className="text-xs text-slate-500">
              Run ComplianceSupervisorAgent to verify HUD 4350.3 calculations, 140% NAUR caps, and student rules.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-5">Unit / Household</th>
                <th className="py-2.5 px-4">Event / Milestone</th>
                <th className="py-2.5 px-4 text-right">Annual Income</th>
                <th className="py-2.5 px-4 text-right">% AMI</th>
                <th className="py-2.5 px-4 text-right">HAP / Tenant</th>
                <th className="py-2.5 px-4">State</th>
                <th className="py-2.5 px-5 text-right">AI Supervisor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {files.map((file) => (
                <tr key={file.fileId} className="hover:bg-slate-50">
                  <td className="py-3 px-5">
                    <p className="font-medium text-slate-900">
                      <span className="font-mono">{file.unitNumber}</span> · {file.headOfHousehold}
                    </p>
                    <p className="text-xs text-slate-500">
                      Size {file.householdSize} · {file.studentStatus.replace(/_/g, ' ')}
                    </p>
                  </td>
                  <td className="py-3 px-4">
                    <p className="text-slate-900">{file.certificationType}</p>
                    <p className="text-xs font-mono tabular-nums text-slate-500">
                      {file.recertMilestoneDays}d · {file.dueDate}
                    </p>
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                    ${file.grossAnnualIncome.toLocaleString()}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    <span className={file.overIncome140Flag ? 'text-red-700 font-semibold' : 'text-slate-900'}>
                      {file.incomePercentOfAmi.toFixed(1)}%
                    </span>
                    <span className="block text-xs text-slate-500">Cap {file.amiLimitPercent}%</span>
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                    ${file.hapContractAmount} / ${file.tenantRent}
                  </td>
                  <td className="py-3 px-4 text-xs font-medium">
                    {file.status === 'COMPLIANT' ? (
                      <span className="text-emerald-700">Compliant</span>
                    ) : file.status === 'HITL_ESCALATED' ? (
                      <span className="text-red-700">HITL Escalated</span>
                    ) : (
                      <span className="text-amber-700">{file.status.replace(/_/g, ' ')}</span>
                    )}
                  </td>
                  <td className="py-3 px-5 text-right">
                    <button
                      type="button"
                      disabled={!canProcess50059 || evaluatingId === file.fileId}
                      onClick={() => handleRunSupervisorEval(file)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5 text-emerald-700" />
                      {evaluatingId === file.fileId ? 'Evaluating...' : 'Evaluate File'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* AI Supervisor Evaluation Result Panel */}
      {evalResult && (
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              <h3 className="text-base font-semibold text-slate-900">
                ComplianceSupervisorAgent Assessment ({evalResult.fileId})
              </h3>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-600">
              Confidence: {evalResult.confidenceScore}% · Status: {evalResult.recommendedStatus}
            </span>
          </div>
          <p className="text-sm text-slate-700">{evalResult.summary}</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <p className="text-xs font-semibold text-slate-500 mb-2">Regulatory Citations</p>
              <ul className="space-y-1 text-sm text-slate-700 list-disc pl-5">
                {evalResult.regulatoryCitations.map((c, idx) => (
                  <li key={idx}>{c}</li>
                ))}
              </ul>
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-500 mb-2">Required Remediation Actions</p>
              <ul className="space-y-1 text-sm text-slate-700 list-disc pl-5">
                {evalResult.actionItems.map((a, idx) => (
                  <li key={idx}>{a}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}

      {/* TRACS .MAT Generator & HAP Reconciliation */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
            <FileCode2 className="w-4 h-4 text-slate-700" />
            <h2 className="text-base font-semibold text-slate-900">
              TRACS .MAT Batch Validator & HAP Reconciliation
            </h2>
          </div>

          {!canRunTracs ? (
            <p className="text-sm text-slate-600">
              TRACS .MAT generation requires COMPLIANCE_OFFICER, TENANT_ADMIN, or SUPER_ADMIN permissions.
            </p>
          ) : (
            <form onSubmit={handleValidateTracs} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">MAT Record Type</label>
                  <select
                    value={matType}
                    onChange={(e) => setMatType(e.target.value as 'MAT10' | 'MAT30')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="MAT10">MAT10 (Tenant Certification)</option>
                    <option value="MAT30">MAT30 (HAP Voucher Claim)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Batch Number</label>
                  <input
                    type="text"
                    required
                    value={batchNumber}
                    onChange={(e) => setBatchNumber(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">HAP Voucher Claim ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={hapVoucherAmount}
                    onChange={(e) => setHapVoucherAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Tenant Ledger Total ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={ledgerReconciledAmount}
                    onChange={(e) => setLedgerReconciledAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  .MAT Fixed-Field Payload Preview
                </label>
                <textarea
                  rows={4}
                  required
                  value={matPayload}
                  onChange={(e) => setMatPayload(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md bg-slate-50"
                />
              </div>
              {tracsFeedback && (
                <p className="text-xs text-slate-700 bg-slate-100 border border-slate-200 rounded-md p-3">
                  {tracsFeedback}
                </p>
              )}
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-500">
                  Variances &gt; $1.00 halt automatically into HITL queue.
                </span>
                <button
                  type="submit"
                  disabled={validatingTracs}
                  className="px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md disabled:opacity-50 whitespace-nowrap"
                >
                  {validatingTracs ? 'Validating .MAT...' : 'Validate & Stage Batch'}
                </button>
              </div>
            </form>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-900">
              Staged & Transmitted TRACS Batches
            </h2>
          </div>
          {tracsSubmissions.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No TRACS .MAT batches staged for this property.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {tracsSubmissions.map((sub) => (
                <div key={sub.submissionId} className="p-5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold font-mono text-slate-900">
                      {sub.batchNumber} ({sub.matType})
                    </p>
                    {sub.status === 'TRANSMITTED' ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Transmitted
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {sub.status.replace(/_/g, ' ')}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-slate-600">
                    <span>HAP: ${sub.hapVoucherAmount.toFixed(2)}</span>
                    <span>Ledger: ${sub.ledgerReconciledAmount.toFixed(2)}</span>
                    <span className={Math.abs(sub.varianceAmount) > 1 ? 'text-red-700 font-semibold' : ''}>
                      Variance: ${sub.varianceAmount.toFixed(2)}
                    </span>
                    <span>Records: {sub.recordCount}</span>
                  </div>
                  <p className="text-xs font-mono text-slate-500 truncate">
                    SHA-256: {sub.sha256Hash}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
