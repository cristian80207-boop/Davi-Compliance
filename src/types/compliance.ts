export type ComplianceRole =
  | 'SUPER_ADMIN'
  | 'TENANT_ADMIN'
  | 'COMPLIANCE_OFFICER'
  | 'PROPERTY_MANAGER'
  | 'AUDIT_OBSERVER';

export type RbacPermission = 'ALLOW' | 'READ_ONLY' | 'ESCALATE' | 'DENY';

export type BinderTabCode =
  | 'TAB_I'
  | 'TAB_II'
  | 'TAB_III'
  | 'TAB_IV'
  | 'TAB_V'
  | 'TAB_VI'
  | 'TAB_VII'
  | 'TAB_VIII';

export interface BinderTabMeta {
  code: BinderTabCode;
  roman: string;
  title: string;
  requiredDocs: string;
}

export const BINDER_TABS: BinderTabMeta[] = [
  {
    code: 'TAB_I',
    roman: 'I',
    title: 'Tenant Application',
    requiredDocs: 'Initial application, race/ethnicity disclosures, authorization release forms',
  },
  {
    code: 'TAB_II',
    roman: 'II',
    title: 'Third-Party Verifications',
    requiredDocs: 'VOE, VOB, VOD, self-employed affidavits, zero-income certifications',
  },
  {
    code: 'TAB_III',
    roman: 'III',
    title: 'Certifications (50059 / TIC)',
    requiredDocs: 'Executed HUD 50059 forms, Tenant Income Certifications, raw calculation sheets',
  },
  {
    code: 'TAB_IV',
    roman: 'IV',
    title: 'Lease & Addenda',
    requiredDocs: 'Original lease contract, HUD model lease, VAWA addendum, house rules, lead-based paint disclosures',
  },
  {
    code: 'TAB_V',
    roman: 'V',
    title: 'Income Documentation',
    requiredDocs: 'Paystubs, W-2s, tax returns, SSA benefit statements, child support court decrees',
  },
  {
    code: 'TAB_VI',
    roman: 'VI',
    title: 'Asset Documentation',
    requiredDocs: '6-month bank statements, real estate valuations, retirement accounts, imputed asset calculations',
  },
  {
    code: 'TAB_VII',
    roman: 'VII',
    title: 'Expense Documentation',
    requiredDocs: 'Unreimbursed medical bills, childcare receipts, disability assistance expense verifications',
  },
  {
    code: 'TAB_VIII',
    roman: 'VIII',
    title: 'Compliance Correspondence',
    requiredDocs: 'Owner notifications, recertification reminder notices (120/90/60 day letters), compliance logs',
  },
];

export interface TenantOrganization {
  tenantId: string;
  name: string;
  packagingTier: 'STANDALONE_ADDON' | 'FULL_ECOSYSTEM';
  activeUnits: number;
  amiScheduleYear: number;
  lihtcElection: '20_50' | '40_60' | 'AVERAGE_INCOME';
  emergencyLockout: boolean;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TenantMember {
  uid: string;
  tenantId: string;
  email: string;
  displayName: string;
  role: ComplianceRole;
  accessibleProperties: string[];
  status: 'ACTIVE' | 'SUSPENDED';
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ComplianceProperty {
  propertyId: string;
  tenantId: string;
  name: string;
  city: string;
  state: string;
  totalUnits: number;
  setAsideElection: '20_50' | '40_60' | 'AVERAGE_INCOME';
  amiLimitYear: number;
  morReadinessScore: number;
  binderSyncStatus: 'SYNCED' | 'NEEDS_PRINT' | 'AUDIT_REVIEW';
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TenantComplianceFile {
  fileId: string;
  propertyId: string;
  unitNumber: string;
  headOfHousehold: string;
  householdSize: number;
  certificationType: 'INITIAL' | 'ANNUAL' | 'INTERIM' | 'TERMINATION';
  recertMilestoneDays: number;
  dueDate: string;
  grossAnnualIncome: number;
  amiLimitPercent: 30 | 50 | 60 | 80;
  incomePercentOfAmi: number;
  studentStatus: 'NON_STUDENT' | 'MIXED' | 'ALL_FULL_TIME_EXEMPT_PENDING' | 'EXEMPT_VERIFIED';
  overIncome140Flag: boolean;
  hapContractAmount: number;
  tenantRent: number;
  utilityAllowance: number;
  completedTabs: BinderTabCode[];
  sha256Hash: string;
  status: 'COMPLIANT' | 'PENDING_DOCS' | 'RECERT_120_DAY' | 'RECERT_90_DAY' | 'RECERT_60_DAY' | 'HITL_ESCALATED';
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TracsSubmission {
  submissionId: string;
  propertyId: string;
  matType: 'MAT10' | 'MAT30';
  batchNumber: string;
  hapVoucherAmount: number;
  ledgerReconciledAmount: number;
  varianceAmount: number;
  recordCount: number;
  matPayloadPreview: string;
  validationStatus: 'PASSED' | 'FAULT_DETECTED';
  requiresHitl: boolean;
  signedOffBy?: string;
  sha256Hash: string;
  status: 'DRAFT' | 'BLOCKED_HITL' | 'TRANSMITTED';
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StatutoryNotice {
  noticeId: string;
  propertyId: string;
  noticeType:
    | 'CO_10_DAY_RESIDENTIAL_DEMAND'
    | 'CO_3_DAY_COMMERCIAL_EXEMPT'
    | 'ADVERSE_ACTION_NOTICE'
    | 'RENT_ADJUSTMENT_NOTICE'
    | 'RECERT_NON_COMPLIANCE';
  unitNumber: string;
  residentName: string;
  curePeriodDays: number;
  statutoryBasis: string;
  draftBody: string;
  proofOfServiceStatus: 'NOT_SERVED' | 'POSTED_AND_MAILED' | 'PERSONAL_SERVICE_VERIFIED';
  requiresHitl: boolean;
  signedOffBy?: string;
  sha256Hash: string;
  status: 'DRAFT' | 'PENDING_HUMAN_SIGN_OFF' | 'ISSUED_SERVED';
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface HitlEscalation {
  escalationId: string;
  propertyId: string;
  triggerType: 'TRACS_FAULT' | 'ADVERSE_ACTION_LEGAL' | 'STUDENT_EXEMPTION' | 'OVER_INCOME_140';
  targetRole: 'TENANT_ADMIN' | 'COMPLIANCE_OFFICER' | 'PROPERTY_MANAGER';
  resourceType: 'TENANT_FILE' | 'TRACS_SUBMISSION' | 'STATUTORY_NOTICE';
  resourceId: string;
  summary: string;
  aiReasoning: string;
  confidenceScore: number;
  resolutionNote?: string;
  resolvedBy?: string;
  sha256Hash: string;
  status: 'PENDING_HUMAN_SIGN_OFF' | 'APPROVED_SIGNED' | 'REJECTED_HALTED';
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLogRecord {
  logId: string;
  timestamp: string;
  actorUid: string;
  actorRole: ComplianceRole | 'AI_SUB_AGENT';
  tenantId: string;
  propertyId: string;
  action: string;
  resourcePath: string;
  sha256Hash: string;
  escalationRequired: boolean;
  status: string;
  createdAt?: unknown;
}

export type WorkspaceSection =
  | 'overview'
  | 'hud_tracs'
  | 'lihtc_binder'
  | 'notices'
  | 'hitl_queue'
  | 'rbac_audit';
