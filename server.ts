import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function computeSha256(payload: unknown): string {
  const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return crypto.createHash('sha256').update(serialized, 'utf8').digest('hex');
}

const BINDER_TAB_LABELS: Record<string, string> = {
  TAB_I: 'Tab I: Tenant Application & Disclosures',
  TAB_II: 'Tab II: Third-Party Verifications (VOE/VOB/VOD)',
  TAB_III: 'Tab III: Executed HUD 50059 / TIC Certifications',
  TAB_IV: 'Tab IV: Lease, HUD Model Lease & VAWA Addenda',
  TAB_V: 'Tab V: Income Documentation (Paystubs/W-2/SSA)',
  TAB_VI: 'Tab VI: Asset Documentation & Imputations',
  TAB_VII: 'Tab VII: Medical, Childcare & Disability Expenses',
  TAB_VIII: 'Tab VIII: Compliance Correspondence (120/90/60 Notices)',
};

const ALL_TABS = Object.keys(BINDER_TAB_LABELS);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'davi-ai-compliance-engine', timestamp: new Date().toISOString() });
  });

  // Deterministic SHA-256 payload digest endpoint
  app.post('/api/compliance/hash', (req: Request, res: Response) => {
    const { payload } = req.body ?? {};
    if (payload === undefined || payload === null) {
      res.status(400).json({ error: 'Missing payload for SHA-256 digest.' });
      return;
    }
    const sha256Hash = computeSha256(payload);
    res.json({ sha256Hash, metadataHeader: 'x-goog-meta-sha256' });
  });

  // ComplianceSupervisorAgent: Evaluate Tenant File (HUD 4350.3 + IRC Sec 42 + 8-Tab Binder)
  app.post('/api/compliance/supervisor/evaluate-file', async (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const {
        tenantId,
        propertyId,
        fileId,
        unitNumber,
        headOfHousehold,
        householdSize,
        certificationType,
        recertMilestoneDays,
        grossAnnualIncome,
        amiLimitPercent,
        incomePercentOfAmi,
        studentStatus,
        hapContractAmount,
        tenantRent,
        utilityAllowance,
        completedTabs,
      } = body;

      if (!tenantId || !propertyId || !unitNumber || !headOfHousehold) {
        res.status(400).json({ error: 'Missing required household evaluation fields.' });
        return;
      }

      const tabsArray: string[] = Array.isArray(completedTabs)
        ? completedTabs.filter((t) => typeof t === 'string' && ALL_TABS.includes(t))
        : [];
      const missingTabs = ALL_TABS.filter((t) => !tabsArray.includes(t));

      // Deterministic Rules Engine Guardrails
      const overIncome140Flag = Number(incomePercentOfAmi) > 140;
      const studentExemptionEscalation = studentStatus === 'ALL_FULL_TIME_EXEMPT_PENDING';
      const milestoneDays = Number(recertMilestoneDays ?? 120);
      const milestoneFlag =
        milestoneDays <= 60
          ? '60_DAY_DEADLINE'
          : milestoneDays <= 90
            ? '90_DAY_REMINDER'
            : milestoneDays <= 120
              ? '120_DAY_NOTICE_TRIGGER'
              : 'NOMINAL';

      const triggers: Array<{
        triggerType: 'OVER_INCOME_140' | 'STUDENT_EXEMPTION';
        targetRole: 'COMPLIANCE_OFFICER';
        reason: string;
      }> = [];

      if (overIncome140Flag) {
        triggers.push({
          triggerType: 'OVER_INCOME_140',
          targetRole: 'COMPLIANCE_OFFICER',
          reason: `Household income is ${Number(incomePercentOfAmi).toFixed(1)}% of AMI, exceeding the 140% IRC §42 threshold. Next Available Unit Rule (NAUR) workflow triggered.`,
        });
      }

      if (studentExemptionEscalation) {
        triggers.push({
          triggerType: 'STUDENT_EXEMPTION',
          targetRole: 'COMPLIANCE_OFFICER',
          reason:
            'All household members are full-time students with an unverified IRC §42(i)(3)(D) exemption. Manual verified-document review required.',
        });
      }

      const ai = getAiClient();
      const prompt = [
        `Evaluate this affordable housing household compliance record for tenant "${String(tenantId).slice(0, 64)}" / property "${String(propertyId).slice(0, 64)}".`,
        `Unit: ${String(unitNumber).slice(0, 24)} | Head of Household: ${String(headOfHousehold).slice(0, 100)} | Size: ${Number(householdSize || 1)}`,
        `Certification Type: ${String(certificationType || 'ANNUAL')} | Days to Recert Deadline: ${milestoneDays} (${milestoneFlag})`,
        `Gross Annual Income: $${Number(grossAnnualIncome || 0).toFixed(2)} | Unit Set-Aside: ${Number(amiLimitPercent || 60)}% AMI | Actual % of AMI: ${Number(incomePercentOfAmi || 0).toFixed(1)}%`,
        `Over-Income 140% Rule Triggered: ${overIncome140Flag}`,
        `Student Status: ${String(studentStatus || 'NON_STUDENT')}`,
        `HAP Subsidy: $${Number(hapContractAmount || 0).toFixed(2)} | Tenant Rent: $${Number(tenantRent || 0).toFixed(2)} | Utility Allowance: $${Number(utilityAllowance || 0).toFixed(2)}`,
        `Completed 8-Tab Binder Sections (${tabsArray.length}/8): ${tabsArray.join(', ') || 'None'}`,
        `Missing 8-Tab Binder Sections: ${missingTabs.map((t) => BINDER_TAB_LABELS[t]).join('; ') || 'None'}`,
        `Provide an authoritative HUD Handbook 4350.3 REV-1, IRS Section 42, and CHFA Compliance Manual assessment.`,
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'You are the Davi AI ComplianceSupervisorAgent for Rollero OS. You strictly cite HUD Handbook 4350.3 REV-1, IRS Section 42 (LIHTC), and CHFA Compliance Manual rules. Never fabricate compliance approvals when deterministic guardrails (140% Over-Income NAUR, Full-Time Student Exemption, or missing 8-tab docs) are flagged. Keep findings concise and actionable.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING, description: 'Concise 2-sentence regulatory assessment.' },
              regulatoryCitations: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Specific HUD 4350.3 / IRC Sec 42 / CHFA citations.',
              },
              actionItems: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Ordered remediation steps for the compliance specialist or property manager.',
              },
              confidenceScore: {
                type: Type.NUMBER,
                description: 'Confidence score from 0 to 100 based on document completeness.',
              },
              recommendedStatus: {
                type: Type.STRING,
                description: 'One of COMPLIANT, PENDING_DOCS, RECERT_120_DAY, RECERT_90_DAY, RECERT_60_DAY, HITL_ESCALATED',
              },
            },
            required: ['summary', 'regulatoryCitations', 'actionItems', 'confidenceScore', 'recommendedStatus'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      const sha256Hash = computeSha256({
        tenantId,
        propertyId,
        fileId,
        unitNumber,
        grossAnnualIncome,
        incomePercentOfAmi,
        studentStatus,
        completedTabs: tabsArray,
        overIncome140Flag,
      });

      res.json({
        deterministic: {
          overIncome140Flag,
          studentExemptionEscalation,
          milestoneFlag,
          missingTabs,
          binderCompletionPercent: Math.round((tabsArray.length / 8) * 100),
          requiresHitl: triggers.length > 0,
          escalationTriggers: triggers,
        },
        aiEvaluation: parsed,
        sha256Hash,
        evaluatedAt: new Date().toISOString(),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to evaluate household compliance file.';
      res.status(502).json({ error: message });
    }
  });

  // HUD 50059 & TRACS .MAT File Validator Agent
  app.post('/api/compliance/tracs/validate', async (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const {
        tenantId,
        propertyId,
        matType,
        batchNumber,
        hapVoucherAmount,
        ledgerReconciledAmount,
        recordCount,
        matPayloadPreview,
      } = body;

      if (!tenantId || !propertyId || !matType || !batchNumber || !matPayloadPreview) {
        res.status(400).json({ error: 'Missing required TRACS .MAT validation parameters.' });
        return;
      }

      const hapAmt = Number(hapVoucherAmount || 0);
      const ledgerAmt = Number(ledgerReconciledAmount || 0);
      const varianceAmount = Number((hapAmt - ledgerAmt).toFixed(2));
      const absVariance = Math.abs(varianceAmount);
      const payloadStr = String(matPayloadPreview).slice(0, 8000);

      // Deterministic TRACS Guardrail checks
      const hasMatHeader = payloadStr.includes('MAT10') || payloadStr.includes('MAT30') || payloadStr.includes('HDR');
      const hasSignatureBlock = payloadStr.includes('SIG:') || payloadStr.includes('CERT_SIG');
      const varianceFault = absVariance > 1.0;

      const deterministicFaults: string[] = [];
      if (varianceFault) {
        deterministicFaults.push(
          `HAP Voucher vs Tenant Ledger variance of $${absVariance.toFixed(2)} exceeds the $1.00 deterministic tolerance.`
        );
      }
      if (!hasMatHeader) {
        deterministicFaults.push('Missing valid TRACS MAT10/MAT30 or HDR record header block.');
      }
      if (!hasSignatureBlock) {
        deterministicFaults.push('Missing required owner/agent electronic signature block (SIG:/CERT_SIG).');
      }

      const validationStatus = deterministicFaults.length > 0 ? 'FAULT_DETECTED' : 'PASSED';
      const requiresHitl = true; // Governance 3.3: TRACS Transmission Lock always requires human sign-off before dispatch

      const ai = getAiClient();
      const prompt = [
        `Validate this HUD TRACS ${String(matType)} transmission batch (${String(batchNumber)}) for property ${String(propertyId)}.`,
        `Record Count: ${Number(recordCount || 1)}`,
        `HAP Voucher Claim: $${hapAmt.toFixed(2)} | Tenant Ledger Reconciled: $${ledgerAmt.toFixed(2)} | Variance: $${varianceAmount.toFixed(2)}`,
        `Deterministic Guardrail Faults: ${deterministicFaults.length ? deterministicFaults.join(' | ') : 'None'}`,
        `Payload Preview:\n${payloadStr.slice(0, 3000)}`,
        `Audit the MAT structure against HUD TRACS v202D / 4350.3 REV-1 standards and provide clear diagnostics.`,
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'You are the Davi AI HUD 50059 & TRACS File Validator Sub-Agent (rag_hud_50059.json). Validate MAT10/MAT30 structure, HUD 50059 fields, and HAP voucher reconciliation. Never approve transmission if variance > $1.00 or signature block is missing.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              diagnosticSummary: { type: Type.STRING },
              fieldChecks: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              recommendedAction: { type: Type.STRING },
              confidenceScore: { type: Type.NUMBER },
            },
            required: ['diagnosticSummary', 'fieldChecks', 'recommendedAction', 'confidenceScore'],
          },
        },
      });

      const aiAnalysis = JSON.parse((response.text ?? '{}').trim());
      const sha256Hash = computeSha256({
        tenantId,
        propertyId,
        matType,
        batchNumber,
        hapAmt,
        ledgerAmt,
        varianceAmount,
        payloadStr,
      });

      res.json({
        deterministic: {
          varianceAmount,
          validationStatus,
          faults: deterministicFaults,
          requiresHitl,
          recommendedBatchStatus: deterministicFaults.length > 0 ? 'BLOCKED_HITL' : 'DRAFT',
        },
        aiAnalysis,
        sha256Hash,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'TRACS validation failed.';
      res.status(502).json({ error: message });
    }
  });

  // Statutory Notice & Legal Agent (Colorado 3-day / 10-day / Adverse Action / 120-90-60)
  app.post('/api/compliance/notices/draft', async (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const { tenantId, propertyId, propertyName, noticeType, unitNumber, residentName, amountDue, reasonContext } = body;

      if (!tenantId || !propertyId || !noticeType || !unitNumber || !residentName) {
        res.status(400).json({ error: 'Missing required notice drafting parameters.' });
        return;
      }

      const cureDefaults: Record<string, { days: number; basis: string }> = {
        CO_10_DAY_RESIDENTIAL_DEMAND: {
          days: 10,
          basis: 'C.R.S. § 13-40-104(1)(d) — Colorado 10-Day Residential Demand for Compliance or Possession',
        },
        CO_3_DAY_COMMERCIAL_EXEMPT: {
          days: 3,
          basis: 'C.R.S. § 13-40-104(1)(d.5) — Colorado 3-Day Notice for Exempt / Substantial Violation',
        },
        ADVERSE_ACTION_NOTICE: {
          days: 14,
          basis: 'HUD Handbook 4350.3 REV-1 ¶ 4-9 & FCRA Adverse Action Rejection / Grievance Window',
        },
        RENT_ADJUSTMENT_NOTICE: {
          days: 30,
          basis: 'HUD Handbook 4350.3 REV-1 ¶ 7-13 & C.R.S. § 38-12-701 Statutory Rent Adjustment Window',
        },
        RECERT_NON_COMPLIANCE: {
          days: 60,
          basis: 'HUD Handbook 4350.3 REV-1 ¶ 7-7 Annual Recertification 120/90/60-Day Statutory Sequence',
        },
      };

      const ruleInfo = cureDefaults[String(noticeType)] ?? {
        days: 10,
        basis: 'Colorado Revised Statutes & HUD Handbook 4350.3 REV-1',
      };

      const ai = getAiClient();
      const prompt = [
        `Draft an official, population-accurate statutory notice for:`,
        `Property: ${String(propertyName || propertyId).slice(0, 120)}`,
        `Unit: ${String(unitNumber).slice(0, 24)} | Resident: ${String(residentName).slice(0, 100)}`,
        `Notice Type: ${String(noticeType)}`,
        `Statutory Basis: ${ruleInfo.basis}`,
        `Required Cure Period: ${ruleInfo.days} calendar days`,
        amountDue ? `Balance / Rent Delta Mentioned: $${Number(amountDue).toFixed(2)}` : '',
        reasonContext ? `Operator Context: ${String(reasonContext).slice(0, 500)}` : '',
        `Include formal header, statutory cure deadline instructions, resident right-to-respond / grievance language, and a signature & proof-of-service placeholder block.`,
      ]
        .filter(Boolean)
        .join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'You are the Davi AI Statutory Notice & Legal Sub-Agent (rag_statutory_notices.json). Produce formal, legally structured, neutral compliance notices aligned with Colorado Revised Statutes and HUD Handbook 4350.3 REV-1. Always clearly mark that the notice is a DRAFT pending Human-in-the-Loop (HITL) digital sign-off before service.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              draftBody: { type: Type.STRING, description: 'Complete formatted notice text ready for review.' },
              complianceChecklist: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Proof-of-service and delivery checklist items.',
              },
              confidenceScore: { type: Type.NUMBER },
            },
            required: ['draftBody', 'complianceChecklist', 'confidenceScore'],
          },
        },
      });

      const aiDraft = JSON.parse((response.text ?? '{}').trim());
      const sha256Hash = computeSha256({
        tenantId,
        propertyId,
        noticeType,
        unitNumber,
        residentName,
        curePeriodDays: ruleInfo.days,
        draftBody: aiDraft.draftBody,
      });

      res.json({
        curePeriodDays: ruleInfo.days,
        statutoryBasis: ruleInfo.basis,
        requiresHitl: true,
        status: 'PENDING_HUMAN_SIGN_OFF',
        draftBody: aiDraft.draftBody,
        complianceChecklist: aiDraft.complianceChecklist,
        confidenceScore: aiDraft.confidenceScore,
        sha256Hash,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to generate statutory notice draft.';
      res.status(502).json({ error: message });
    }
  });

  // LIHTC & MOR Mock Audit Agent
  app.post('/api/compliance/mor/mock-audit', async (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const { propertyName, setAsideElection, files } = body;

      if (!propertyName || !Array.isArray(files)) {
        res.status(400).json({ error: 'Property name and household files array are required.' });
        return;
      }

      const safeFiles = files.slice(0, 50);
      const totalFiles = safeFiles.length || 1;
      const totalTabsPossible = totalFiles * 8;
      const completedTabsCount = safeFiles.reduce(
        (sum: number, f: { completedTabs?: string[] }) => sum + (Array.isArray(f.completedTabs) ? f.completedTabs.length : 0),
        0
      );
      const overIncomeCount = safeFiles.filter((f: { overIncome140Flag?: boolean }) => Boolean(f.overIncome140Flag)).length;
      const studentFlags = safeFiles.filter(
        (f: { studentStatus?: string }) => f.studentStatus === 'ALL_FULL_TIME_EXEMPT_PENDING'
      ).length;

      const deterministicScore = Math.max(
        0,
        Math.min(
          100,
          Math.round((completedTabsCount / totalTabsPossible) * 100 - overIncomeCount * 4 - studentFlags * 5)
        )
      );

      const rating =
        deterministicScore >= 92
          ? 'SUPERIOR'
          : deterministicScore >= 80
            ? 'ABOVE_AVERAGE'
            : deterministicScore >= 65
              ? 'SATISFACTORY'
              : 'BELOW_AVERAGE';

      const ai = getAiClient();
      const summaryLines = safeFiles
        .map(
          (f: {
            unitNumber?: string;
            headOfHousehold?: string;
            incomePercentOfAmi?: number;
            studentStatus?: string;
            completedTabs?: string[];
            status?: string;
          }) =>
            `Unit ${f.unitNumber}: ${f.headOfHousehold}, ${f.incomePercentOfAmi}% AMI, Student=${f.studentStatus}, Tabs=${(f.completedTabs || []).length}/8, Status=${f.status}`
        )
        .join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Run an automated HUD Management & Occupancy Review (MOR) & IRS Sec 42 LIHTC pre-inspection audit for "${String(propertyName)}" (Election: ${String(setAsideElection || '40_60')}).\nDeterministic Readiness Score: ${deterministicScore}/100 (${rating})\nFiles:\n${summaryLines}`,
        config: {
          systemInstruction:
            'You are the Davi AI LIHTC & MOR Audit Sub-Agent (rag_lihtc_mor_audit.json). Summarize inspection readiness across HUD 8-Tab binders, IRC §42 Applicable Fraction, NAUR, and student rules.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              executiveFinding: { type: Type.STRING },
              deficiencies: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              remediationPriorities: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['executiveFinding', 'deficiencies', 'remediationPriorities'],
          },
        },
      });

      const aiAudit = JSON.parse((response.text ?? '{}').trim());
      res.json({
        deterministicScore,
        rating,
        completedTabsCount,
        totalTabsPossible,
        overIncomeCount,
        studentFlags,
        aiAudit,
        generatedAt: new Date().toISOString(),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'MOR mock audit failed.';
      res.status(502).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Davi AI Compliance server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
