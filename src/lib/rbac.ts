import type { ComplianceRole, RbacPermission } from '../types/compliance';

export type CapabilityKey =
  | 'CROSS_TENANT_MASTER_RAG'
  | 'GLOBAL_EMERGENCY_LOCKOUT'
  | 'TENANT_AMI_CONFIG'
  | 'LIHTC_ELECTION_CONFIG'
  | 'USER_ROLE_PROVISIONING'
  | 'HUD_50059_PROCESSING'
  | 'TRACS_MAT_TRANSMISSION'
  | 'BINDER_QR_GENERATION'
  | 'STATUTORY_NOTICE_DRAFT'
  | 'STATUTORY_NOTICE_EXECUTION'
  | 'MOR_MOCK_AUDIT'
  | 'MOR_FINAL_SIGNOFF'
  | 'AUDIT_LOG_READ';

export interface RbacCapabilityRow {
  key: CapabilityKey;
  label: string;
  permissions: Record<ComplianceRole, RbacPermission>;
}

export const ROLE_LABELS: Record<ComplianceRole, { title: string; scope: string }> = {
  SUPER_ADMIN: {
    title: 'Platform Super Admin',
    scope: 'Global System & Cross-Tenant Infrastructure',
  },
  TENANT_ADMIN: {
    title: 'Tenant Administrator',
    scope: 'Organization-Wide (Tenant-Scoped)',
  },
  COMPLIANCE_OFFICER: {
    title: 'Compliance Specialist',
    scope: 'Designated Property Portfolio',
  },
  PROPERTY_MANAGER: {
    title: 'Site-Level Operator',
    scope: 'Assigned Local Property Site(s)',
  },
  AUDIT_OBSERVER: {
    title: 'Compliance Auditor',
    scope: 'Explicitly Delegated Properties (Read-Only)',
  },
};

export const RBAC_MATRIX: RbacCapabilityRow[] = [
  {
    key: 'CROSS_TENANT_MASTER_RAG',
    label: 'Cross-Tenant Policy & Master RAG Management',
    permissions: {
      SUPER_ADMIN: 'ALLOW',
      TENANT_ADMIN: 'DENY',
      COMPLIANCE_OFFICER: 'DENY',
      PROPERTY_MANAGER: 'DENY',
      AUDIT_OBSERVER: 'DENY',
    },
  },
  {
    key: 'GLOBAL_EMERGENCY_LOCKOUT',
    label: 'Global Emergency Compliance Lockout',
    permissions: {
      SUPER_ADMIN: 'ALLOW',
      TENANT_ADMIN: 'DENY',
      COMPLIANCE_OFFICER: 'DENY',
      PROPERTY_MANAGER: 'DENY',
      AUDIT_OBSERVER: 'DENY',
    },
  },
  {
    key: 'TENANT_AMI_CONFIG',
    label: 'Tenant Compliance Config & AMI Table Setup',
    permissions: {
      SUPER_ADMIN: 'ALLOW',
      TENANT_ADMIN: 'ALLOW',
      COMPLIANCE_OFFICER: 'DENY',
      PROPERTY_MANAGER: 'DENY',
      AUDIT_OBSERVER: 'DENY',
    },
  },
  {
    key: 'LIHTC_ELECTION_CONFIG',
    label: 'LIHTC Set-Aside & Election Configuration',
    permissions: {
      SUPER_ADMIN: 'ALLOW',
      TENANT_ADMIN: 'ALLOW',
      COMPLIANCE_OFFICER: 'DENY',
      PROPERTY_MANAGER: 'DENY',
      AUDIT_OBSERVER: 'DENY',
    },
  },
  {
    key: 'USER_ROLE_PROVISIONING',
    label: 'User Role Provisioning & Claim Assignment',
    permissions: {
      SUPER_ADMIN: 'ALLOW',
      TENANT_ADMIN: 'ALLOW',
      COMPLIANCE_OFFICER: 'DENY',
      PROPERTY_MANAGER: 'DENY',
      AUDIT_OBSERVER: 'DENY',
    },
  },
  {
    key: 'HUD_50059_PROCESSING',
    label: 'HUD 50059 Data Entry & Recertification Processing',
    permissions: {
      SUPER_ADMIN: 'ALLOW',
      TENANT_ADMIN: 'ALLOW',
      COMPLIANCE_OFFICER: 'ALLOW',
      PROPERTY_MANAGER: 'READ_ONLY',
      AUDIT_OBSERVER: 'DENY',
    },
  },
  {
    key: 'TRACS_MAT_TRANSMISSION',
    label: 'TRACS .MAT Transmission & File Generation',
    permissions: {
      SUPER_ADMIN: 'ALLOW',
      TENANT_ADMIN: 'ALLOW',
      COMPLIANCE_OFFICER: 'ALLOW',
      PROPERTY_MANAGER: 'DENY',
      AUDIT_OBSERVER: 'DENY',
    },
  },
  {
    key: 'BINDER_QR_GENERATION',
    label: '3-Ring Binder Dynamic QR Cover Sheet Generation',
    permissions: {
      SUPER_ADMIN: 'ALLOW',
      TENANT_ADMIN: 'ALLOW',
      COMPLIANCE_OFFICER: 'ALLOW',
      PROPERTY_MANAGER: 'ALLOW',
      AUDIT_OBSERVER: 'DENY',
    },
  },
  {
    key: 'STATUTORY_NOTICE_DRAFT',
    label: 'Statutory Notice Draft Generation (CO 3-day / 10-day)',
    permissions: {
      SUPER_ADMIN: 'ALLOW',
      TENANT_ADMIN: 'ALLOW',
      COMPLIANCE_OFFICER: 'ALLOW',
      PROPERTY_MANAGER: 'ALLOW',
      AUDIT_OBSERVER: 'DENY',
    },
  },
  {
    key: 'STATUTORY_NOTICE_EXECUTION',
    label: 'Statutory Notice Final Execution & Legal Issuance',
    permissions: {
      SUPER_ADMIN: 'ALLOW',
      TENANT_ADMIN: 'ALLOW',
      COMPLIANCE_OFFICER: 'ALLOW',
      PROPERTY_MANAGER: 'ESCALATE',
      AUDIT_OBSERVER: 'DENY',
    },
  },
  {
    key: 'MOR_MOCK_AUDIT',
    label: 'MOR Mock Audit Run & Score Assessment',
    permissions: {
      SUPER_ADMIN: 'ALLOW',
      TENANT_ADMIN: 'ALLOW',
      COMPLIANCE_OFFICER: 'ALLOW',
      PROPERTY_MANAGER: 'READ_ONLY',
      AUDIT_OBSERVER: 'READ_ONLY',
    },
  },
  {
    key: 'MOR_FINAL_SIGNOFF',
    label: 'MOR Final Sign-Off & Official HFA Package Export',
    permissions: {
      SUPER_ADMIN: 'ALLOW',
      TENANT_ADMIN: 'ALLOW',
      COMPLIANCE_OFFICER: 'ESCALATE',
      PROPERTY_MANAGER: 'DENY',
      AUDIT_OBSERVER: 'DENY',
    },
  },
  {
    key: 'AUDIT_LOG_READ',
    label: 'Immutable Audit Log Read (audit_logs)',
    permissions: {
      SUPER_ADMIN: 'ALLOW',
      TENANT_ADMIN: 'ALLOW',
      COMPLIANCE_OFFICER: 'ALLOW',
      PROPERTY_MANAGER: 'READ_ONLY',
      AUDIT_OBSERVER: 'READ_ONLY',
    },
  },
];

export function checkPermission(role: ComplianceRole, capability: CapabilityKey): RbacPermission {
  const row = RBAC_MATRIX.find((r) => r.key === capability);
  return row ? row.permissions[role] : 'DENY';
}
