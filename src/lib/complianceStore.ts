import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  AuditLogRecord,
  BinderTabCode,
  ComplianceProperty,
  ComplianceRole,
  HitlEscalation,
  StatutoryNotice,
  TenantComplianceFile,
  TenantMember,
  TenantOrganization,
  TracsSubmission,
} from '../types/compliance';

export async function sha256Hex(payload: unknown): Promise<string> {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const data = new TextEncoder().encode(text);
  const hashBuffer = await window.crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function resolveTenantIdForUser(user: User): string {
  if (user.email === 'crisis80215@gmail.com') {
    return 'org_rollero_0182';
  }
  const cleanPrefix = user.uid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10).toLowerCase();
  return `org_rollero_${cleanPrefix}`;
}

export async function appendAuditLog(params: {
  tenantId: string;
  propertyId: string;
  actorUid: string;
  actorRole: ComplianceRole | 'AI_SUB_AGENT';
  action: string;
  resourcePath: string;
  payloadForHash: unknown;
  escalationRequired: boolean;
  status: string;
}): Promise<string> {
  const logId = `evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `tenants/${params.tenantId}/audit_logs/${logId}`;
  const sha256Hash = await sha256Hex(params.payloadForHash);
  const record = {
    logId,
    timestamp: new Date().toISOString(),
    actorUid: params.actorUid,
    actorRole: params.actorRole,
    tenantId: params.tenantId,
    propertyId: params.propertyId,
    action: params.action.slice(0, 120),
    resourcePath: params.resourcePath.slice(0, 300),
    sha256Hash,
    escalationRequired: params.escalationRequired,
    status: params.status.slice(0, 60),
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'tenants', params.tenantId, 'audit_logs', logId), record);
    return logId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function bootstrapTenantWorkspace(user: User): Promise<string> {
  const tenantId = resolveTenantIdForUser(user);
  const tenantRef = doc(db, 'tenants', tenantId);
  const tenantPath = `tenants/${tenantId}`;

  let existsSnap;
  try {
    existsSnap = await getDoc(tenantRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, tenantPath);
  }

  if (existsSnap.exists()) {
    // Ensure member record exists for current user
    const memberRef = doc(db, 'tenants', tenantId, 'members', user.uid);
    try {
      const memberSnap = await getDoc(memberRef);
      if (!memberSnap.exists()) {
        const assignedRole: ComplianceRole =
          user.email === 'crisis80215@gmail.com' ? 'SUPER_ADMIN' : 'TENANT_ADMIN';
        await setDoc(memberRef, {
          uid: user.uid,
          tenantId,
          email: user.email || 'operator@rollero.local',
          displayName: user.displayName || 'Compliance Operator',
          role: assignedRole,
          accessibleProperties: ['prop_denver_01', 'prop_boulder_04'],
          status: 'ACTIVE',
          ownerUid: existsSnap.data().ownerUid || user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `tenants/${tenantId}/members/${user.uid}`);
    }
    return tenantId;
  }

  const assignedRole: ComplianceRole =
    user.email === 'crisis80215@gmail.com' ? 'SUPER_ADMIN' : 'TENANT_ADMIN';

  try {
    await setDoc(tenantRef, {
      tenantId,
      name: 'ROLLERO Assets LLC — Colorado Portfolio',
      packagingTier: 'FULL_ECOSYSTEM',
      activeUnits: 148,
      amiScheduleYear: 2026,
      lihtcElection: '40_60',
      emergencyLockout: false,
      ownerUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'tenants', tenantId, 'members', user.uid), {
      uid: user.uid,
      tenantId,
      email: user.email || 'operator@rollero.local',
      displayName: user.displayName || 'Primary Administrator',
      role: assignedRole,
      accessibleProperties: ['prop_denver_01', 'prop_boulder_04'],
      status: 'ACTIVE',
      ownerUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const propertiesSeed: Omit<ComplianceProperty, 'createdAt' | 'updatedAt'>[] = [
      {
        propertyId: 'prop_denver_01',
        tenantId,
        name: 'Mariposa Terrace Apartments',
        city: 'Denver',
        state: 'CO',
        totalUnits: 84,
        setAsideElection: '40_60',
        amiLimitYear: 2026,
        morReadinessScore: 86,
        binderSyncStatus: 'NEEDS_PRINT',
        ownerUid: user.uid,
      },
      {
        propertyId: 'prop_boulder_04',
        tenantId,
        name: 'Flatirons Commons',
        city: 'Boulder',
        state: 'CO',
        totalUnits: 64,
        setAsideElection: 'AVERAGE_INCOME',
        amiLimitYear: 2026,
        morReadinessScore: 94,
        binderSyncStatus: 'SYNCED',
        ownerUid: user.uid,
      },
    ];

    for (const prop of propertiesSeed) {
      await setDoc(
        doc(db, 'tenants', tenantId, 'davi_ai_modules', 'compliance', 'properties', prop.propertyId),
        {
          ...prop,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }
      );
    }

    const filesSeed: Array<Omit<TenantComplianceFile, 'sha256Hash' | 'createdAt' | 'updatedAt'>> = [
      {
        fileId: 'file_den_104',
        propertyId: 'prop_denver_01',
        unitNumber: '104B',
        headOfHousehold: 'Elena Martinez',
        householdSize: 3,
        certificationType: 'ANNUAL',
        recertMilestoneDays: 58,
        dueDate: '2027-01-29',
        grossAnnualIncome: 46800,
        amiLimitPercent: 60,
        incomePercentOfAmi: 54.2,
        studentStatus: 'NON_STUDENT',
        overIncome140Flag: false,
        hapContractAmount: 1180,
        tenantRent: 645,
        utilityAllowance: 112,
        completedTabs: ['TAB_I', 'TAB_II', 'TAB_III', 'TAB_IV', 'TAB_V', 'TAB_VIII'],
        status: 'RECERT_60_DAY',
        ownerUid: user.uid,
      },
      {
        fileId: 'file_den_209',
        propertyId: 'prop_denver_01',
        unitNumber: '209A',
        headOfHousehold: 'Marcus Vance',
        householdSize: 2,
        certificationType: 'ANNUAL',
        recertMilestoneDays: 88,
        dueDate: '2027-02-28',
        grossAnnualIncome: 98400,
        amiLimitPercent: 60,
        incomePercentOfAmi: 146.5,
        studentStatus: 'NON_STUDENT',
        overIncome140Flag: true,
        hapContractAmount: 0,
        tenantRent: 1420,
        utilityAllowance: 95,
        completedTabs: ['TAB_I', 'TAB_II', 'TAB_III', 'TAB_IV', 'TAB_V', 'TAB_VI', 'TAB_VIII'],
        status: 'HITL_ESCALATED',
        ownerUid: user.uid,
      },
      {
        fileId: 'file_den_312',
        propertyId: 'prop_denver_01',
        unitNumber: '312C',
        headOfHousehold: 'Hannah & Lucas Park',
        householdSize: 2,
        certificationType: 'INITIAL',
        recertMilestoneDays: 118,
        dueDate: '2027-03-30',
        grossAnnualIncome: 31200,
        amiLimitPercent: 50,
        incomePercentOfAmi: 46.1,
        studentStatus: 'ALL_FULL_TIME_EXEMPT_PENDING',
        overIncome140Flag: false,
        hapContractAmount: 1290,
        tenantRent: 480,
        utilityAllowance: 98,
        completedTabs: ['TAB_I', 'TAB_III', 'TAB_IV', 'TAB_V'],
        status: 'RECERT_120_DAY',
        ownerUid: user.uid,
      },
      {
        fileId: 'file_bld_101',
        propertyId: 'prop_boulder_04',
        unitNumber: '101',
        headOfHousehold: 'David Chen',
        householdSize: 1,
        certificationType: 'ANNUAL',
        recertMilestoneDays: 145,
        dueDate: '2027-04-26',
        grossAnnualIncome: 38400,
        amiLimitPercent: 60,
        incomePercentOfAmi: 58.0,
        studentStatus: 'NON_STUDENT',
        overIncome140Flag: false,
        hapContractAmount: 985,
        tenantRent: 710,
        utilityAllowance: 84,
        completedTabs: ['TAB_I', 'TAB_II', 'TAB_III', 'TAB_IV', 'TAB_V', 'TAB_VI', 'TAB_VII', 'TAB_VIII'],
        status: 'COMPLIANT',
        ownerUid: user.uid,
      },
    ];

    for (const file of filesSeed) {
      const sha256Hash = await sha256Hex(file);
      await setDoc(
        doc(
          db,
          'tenants',
          tenantId,
          'davi_ai_modules',
          'compliance',
          'properties',
          file.propertyId,
          'tenant_files',
          file.fileId
        ),
        {
          ...file,
          sha256Hash,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }
      );
    }

    const tracsSeed: Omit<TracsSubmission, 'sha256Hash' | 'createdAt' | 'updatedAt'> = {
      submissionId: 'tracs_2026_12_den01',
      propertyId: 'prop_denver_01',
      matType: 'MAT30',
      batchNumber: 'MAT30-DEN01-202612',
      hapVoucherAmount: 42650.0,
      ledgerReconciledAmount: 42635.5,
      varianceAmount: 14.5,
      recordCount: 38,
      matPayloadPreview:
        'HDR|TRACS202D|CO99M000182|MAT30|20261201|38\nMAT30|104B|MARTINEZ,ELENA|HAP:1180.00|TR:645.00\nMAT30|312C|PARK,HANNAH|HAP:1290.00|TR:480.00\nSIG:PENDING_COMPLIANCE_OFFICER',
      validationStatus: 'FAULT_DETECTED',
      requiresHitl: true,
      status: 'BLOCKED_HITL',
      ownerUid: user.uid,
    };
    await setDoc(
      doc(
        db,
        'tenants',
        tenantId,
        'davi_ai_modules',
        'compliance',
        'properties',
        'prop_denver_01',
        'tracs_submissions',
        tracsSeed.submissionId
      ),
      {
        ...tracsSeed,
        sha256Hash: await sha256Hex(tracsSeed),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }
    );

    const noticeSeed: Omit<StatutoryNotice, 'sha256Hash' | 'createdAt' | 'updatedAt'> = {
      noticeId: 'notice_99182',
      propertyId: 'prop_denver_01',
      noticeType: 'CO_10_DAY_RESIDENTIAL_DEMAND',
      unitNumber: '104B',
      residentName: 'Elena Martinez',
      curePeriodDays: 10,
      statutoryBasis: 'C.R.S. § 13-40-104(1)(d) — Colorado 10-Day Residential Demand',
      draftBody:
        'DEMAND FOR COMPLIANCE OR POSSESSION (10-DAY STATUTORY NOTICE)\nProperty: Mariposa Terrace Apartments, Unit 104B\nResident: Elena Martinez\nPursuant to C.R.S. § 13-40-104(1)(d) and HUD Handbook 4350.3 REV-1, please submit outstanding Tab VI Asset & Tab VII Expense verifications within ten (10) calendar days.\n\n[HOLD: PENDING HUMAN-IN-THE-LOOP SIGN-OFF BEFORE SERVICE]',
      proofOfServiceStatus: 'NOT_SERVED',
      requiresHitl: true,
      status: 'PENDING_HUMAN_SIGN_OFF',
      ownerUid: user.uid,
    };
    await setDoc(
      doc(
        db,
        'tenants',
        tenantId,
        'davi_ai_modules',
        'compliance',
        'properties',
        'prop_denver_01',
        'statutory_notices',
        noticeSeed.noticeId
      ),
      {
        ...noticeSeed,
        sha256Hash: await sha256Hex(noticeSeed),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }
    );

    const escalationsSeed: Array<Omit<HitlEscalation, 'sha256Hash' | 'createdAt' | 'updatedAt'>> = [
      {
        escalationId: 'esc_tracs_den01_01',
        propertyId: 'prop_denver_01',
        triggerType: 'TRACS_FAULT',
        targetRole: 'COMPLIANCE_OFFICER',
        resourceType: 'TRACS_SUBMISSION',
        resourceId: 'tracs_2026_12_den01',
        summary: 'TRACS MAT30 Batch MAT30-DEN01-202612 halted: $14.50 HAP voucher variance (> $1.00 limit).',
        aiReasoning:
          'HUD 50059 / TRACS File Validator detected a $14.50 variance between HAP Voucher claim ($42,650.00) and active tenant ledger ($42,635.50). Automated transmission is blocked by deterministic guardrail.',
        confidenceScore: 98.4,
        status: 'PENDING_HUMAN_SIGN_OFF',
        ownerUid: user.uid,
      },
      {
        escalationId: 'esc_naur_209_02',
        propertyId: 'prop_denver_01',
        triggerType: 'OVER_INCOME_140',
        targetRole: 'COMPLIANCE_OFFICER',
        resourceType: 'TENANT_FILE',
        resourceId: 'file_den_209',
        summary: 'Unit 209A (Marcus Vance) reached 146.5% AMI — Next Available Unit Rule (NAUR) triggered.',
        aiReasoning:
          'IRC §42(g)(2)(D) 140% Over-Income rule triggered at annual recertification. The next available comparable unit in Mariposa Terrace must be rented to an income-qualified household under human supervisor sign-off.',
        confidenceScore: 99.1,
        status: 'PENDING_HUMAN_SIGN_OFF',
        ownerUid: user.uid,
      },
      {
        escalationId: 'esc_notice_99182',
        propertyId: 'prop_denver_01',
        triggerType: 'ADVERSE_ACTION_LEGAL',
        targetRole: 'PROPERTY_MANAGER',
        resourceType: 'STATUTORY_NOTICE',
        resourceId: 'notice_99182',
        summary: 'Colorado 10-Day Residential Demand draft for Unit 104B requires operator signature.',
        aiReasoning:
          'Statutory Notice & Legal Agent generated draft notice_99182 under C.R.S. § 13-40-104(1)(d). Autonomous service is blocked pending manual review and digital sign-off.',
        confidenceScore: 96.7,
        status: 'PENDING_HUMAN_SIGN_OFF',
        ownerUid: user.uid,
      },
    ];

    for (const esc of escalationsSeed) {
      await setDoc(
        doc(
          db,
          'tenants',
          tenantId,
          'davi_ai_modules',
          'compliance',
          'properties',
          esc.propertyId,
          'escalations',
          esc.escalationId
        ),
        {
          ...esc,
          sha256Hash: await sha256Hex(esc),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }
      );
    }

    await appendAuditLog({
      tenantId,
      propertyId: 'prop_denver_01',
      actorUid: user.uid,
      actorRole: assignedRole,
      action: 'TENANT_WORKSPACE_INITIALIZED',
      resourcePath: `/tenants/${tenantId}/davi_ai_modules/compliance`,
      payloadForHash: { tenantId, ownerUid: user.uid, properties: 2 },
      escalationRequired: false,
      status: 'COMMITTED_VERIFIED',
    });

    await appendAuditLog({
      tenantId,
      propertyId: 'prop_denver_01',
      actorUid: user.uid,
      actorRole: 'AI_SUB_AGENT',
      action: 'STATUTORY_NOTICE_DRAFTED',
      resourcePath: `/tenants/${tenantId}/davi_ai_modules/compliance/properties/prop_denver_01/statutory_notices/notice_99182`,
      payloadForHash: noticeSeed,
      escalationRequired: true,
      status: 'PENDING_HUMAN_SIGN_OFF',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, tenantPath);
  }

  return tenantId;
}

export function subscribeTenantOrg(
  tenantId: string,
  onData: (org: TenantOrganization | null) => void
): Unsubscribe {
  const path = `tenants/${tenantId}`;
  return onSnapshot(
    doc(db, 'tenants', tenantId),
    (snap) => onData(snap.exists() ? (snap.data() as TenantOrganization) : null),
    (error) => handleFirestoreError(error, OperationType.GET, path)
  );
}

export function subscribeTenantMembers(
  tenantId: string,
  user: User,
  onData: (members: TenantMember[]) => void
): Unsubscribe {
  const path = `tenants/${tenantId}/members`;
  const baseCol = collection(db, 'tenants', tenantId, 'members');
  const q =
    user.email === 'crisis80215@gmail.com'
      ? query(baseCol)
      : query(baseCol, where('ownerUid', '==', user.uid));

  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => d.data() as TenantMember)),
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export function subscribeProperties(
  tenantId: string,
  user: User,
  onData: (properties: ComplianceProperty[]) => void
): Unsubscribe {
  const path = `tenants/${tenantId}/davi_ai_modules/compliance/properties`;
  const baseCol = collection(db, 'tenants', tenantId, 'davi_ai_modules', 'compliance', 'properties');
  const q =
    user.email === 'crisis80215@gmail.com'
      ? query(baseCol)
      : query(baseCol, where('ownerUid', '==', user.uid));

  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => d.data() as ComplianceProperty)),
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export function subscribeTenantFiles(
  tenantId: string,
  propertyId: string,
  user: User,
  onData: (files: TenantComplianceFile[]) => void
): Unsubscribe {
  const path = `tenants/${tenantId}/davi_ai_modules/compliance/properties/${propertyId}/tenant_files`;
  const baseCol = collection(
    db,
    'tenants',
    tenantId,
    'davi_ai_modules',
    'compliance',
    'properties',
    propertyId,
    'tenant_files'
  );
  const q =
    user.email === 'crisis80215@gmail.com'
      ? query(baseCol)
      : query(baseCol, where('ownerUid', '==', user.uid));

  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => d.data() as TenantComplianceFile)),
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export function subscribeTracsSubmissions(
  tenantId: string,
  propertyId: string,
  user: User,
  onData: (items: TracsSubmission[]) => void
): Unsubscribe {
  const path = `tenants/${tenantId}/davi_ai_modules/compliance/properties/${propertyId}/tracs_submissions`;
  const baseCol = collection(
    db,
    'tenants',
    tenantId,
    'davi_ai_modules',
    'compliance',
    'properties',
    propertyId,
    'tracs_submissions'
  );
  const q =
    user.email === 'crisis80215@gmail.com'
      ? query(baseCol)
      : query(baseCol, where('ownerUid', '==', user.uid));

  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => d.data() as TracsSubmission)),
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export function subscribeStatutoryNotices(
  tenantId: string,
  propertyId: string,
  user: User,
  onData: (items: StatutoryNotice[]) => void
): Unsubscribe {
  const path = `tenants/${tenantId}/davi_ai_modules/compliance/properties/${propertyId}/statutory_notices`;
  const baseCol = collection(
    db,
    'tenants',
    tenantId,
    'davi_ai_modules',
    'compliance',
    'properties',
    propertyId,
    'statutory_notices'
  );
  const q =
    user.email === 'crisis80215@gmail.com'
      ? query(baseCol)
      : query(baseCol, where('ownerUid', '==', user.uid));

  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => d.data() as StatutoryNotice)),
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export function subscribeEscalations(
  tenantId: string,
  propertyId: string,
  user: User,
  onData: (items: HitlEscalation[]) => void
): Unsubscribe {
  const path = `tenants/${tenantId}/davi_ai_modules/compliance/properties/${propertyId}/escalations`;
  const baseCol = collection(
    db,
    'tenants',
    tenantId,
    'davi_ai_modules',
    'compliance',
    'properties',
    propertyId,
    'escalations'
  );
  const q =
    user.email === 'crisis80215@gmail.com'
      ? query(baseCol)
      : query(baseCol, where('ownerUid', '==', user.uid));

  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => d.data() as HitlEscalation)),
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export function subscribeAuditLogs(
  tenantId: string,
  user: User,
  onData: (logs: AuditLogRecord[]) => void
): Unsubscribe {
  const path = `tenants/${tenantId}/audit_logs`;
  const baseCol = collection(db, 'tenants', tenantId, 'audit_logs');
  const q =
    user.email === 'crisis80215@gmail.com'
      ? query(baseCol, orderBy('timestamp', 'desc'))
      : query(baseCol, where('actorUid', '==', user.uid), orderBy('timestamp', 'desc'));

  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => d.data() as AuditLogRecord)),
    (error) => handleFirestoreError(error, OperationType.LIST, path)
  );
}

export async function toggleBinderTab(params: {
  tenantId: string;
  propertyId: string;
  file: TenantComplianceFile;
  tabCode: BinderTabCode;
  actorUid: string;
  actorRole: ComplianceRole;
}): Promise<void> {
  const { tenantId, propertyId, file, tabCode, actorUid, actorRole } = params;
  const nextTabs = file.completedTabs.includes(tabCode)
    ? file.completedTabs.filter((t) => t !== tabCode)
    : [...file.completedTabs, tabCode];
  const sha256Hash = await sha256Hex({ ...file, completedTabs: nextTabs });
  const path = `tenants/${tenantId}/davi_ai_modules/compliance/properties/${propertyId}/tenant_files/${file.fileId}`;

  try {
    await updateDoc(
      doc(
        db,
        'tenants',
        tenantId,
        'davi_ai_modules',
        'compliance',
        'properties',
        propertyId,
        'tenant_files',
        file.fileId
      ),
      {
        completedTabs: nextTabs,
        sha256Hash,
        updatedAt: serverTimestamp(),
      }
    );

    await appendAuditLog({
      tenantId,
      propertyId,
      actorUid,
      actorRole,
      action: 'BINDER_TAB_PARITY_UPDATED',
      resourcePath: `/${path}`,
      payloadForHash: { fileId: file.fileId, tabCode, completedTabs: nextTabs },
      escalationRequired: false,
      status: 'SYNCED_VERIFIED',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
