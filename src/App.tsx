import React, { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  Building2,
  ClipboardCheck,
  FileCode2,
  FolderCheck,
  Lock,
  LogOut,
  Menu,
  Scale,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { auth, googleProvider, testFirestoreConnection } from './lib/firebase';
import {
  bootstrapTenantWorkspace,
  subscribeAuditLogs,
  subscribeEscalations,
  subscribeProperties,
  subscribeStatutoryNotices,
  subscribeTenantFiles,
  subscribeTenantMembers,
  subscribeTenantOrg,
  subscribeTracsSubmissions,
} from './lib/complianceStore';
import { ROLE_LABELS } from './lib/rbac';
import { OverviewView } from './components/OverviewView';
import { HudTracsView } from './components/HudTracsView';
import { LihtcBinderView } from './components/LihtcBinderView';
import { StatutoryNoticesView } from './components/StatutoryNoticesView';
import { HitlQueueView } from './components/HitlQueueView';
import { RbacAuditView } from './components/RbacAuditView';
import type {
  AuditLogRecord,
  ComplianceProperty,
  ComplianceRole,
  HitlEscalation,
  StatutoryNotice,
  TenantComplianceFile,
  TenantMember,
  TenantOrganization,
  TracsSubmission,
  WorkspaceSection,
} from './types/compliance';

const NAV_ITEMS: Array<{ id: WorkspaceSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Portfolio Overview', icon: Building2 },
  { id: 'hud_tracs', label: 'HUD 50059 & TRACS', icon: FileCode2 },
  { id: 'lihtc_binder', label: 'LIHTC & 8-Tab Binder', icon: FolderCheck },
  { id: 'notices', label: 'Statutory Notices', icon: Scale },
  { id: 'hitl_queue', label: 'HITL Escalations', icon: ShieldAlert },
  { id: 'rbac_audit', label: 'RBAC & Audit Logs', icon: ShieldCheck },
];

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const [tenantId, setTenantId] = useState<string | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [tenantOrg, setTenantOrg] = useState<TenantOrganization | null>(null);
  const [members, setMembers] = useState<TenantMember[]>([]);
  const [properties, setProperties] = useState<ComplianceProperty[]>([]);
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>('prop_denver_01');

  const [files, setFiles] = useState<TenantComplianceFile[]>([]);
  const [tracsSubmissions, setTracsSubmissions] = useState<TracsSubmission[]>([]);
  const [notices, setNotices] = useState<StatutoryNotice[]>([]);
  const [escalations, setEscalations] = useState<HitlEscalation[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);

  const [activeSection, setActiveSection] = useState<WorkspaceSection>('overview');
  const [roleOverride, setRoleOverride] = useState<ComplianceRole | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    void testFirestoreConnection();
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user) {
      setTenantId(null);
      setTenantOrg(null);
      setProperties([]);
      return;
    }

    let cancelled = false;
    setLoadingWorkspace(true);
    bootstrapTenantWorkspace(user)
      .then((resolvedId) => {
        if (!cancelled) setTenantId(resolvedId);
      })
      .catch((err) => {
        if (!cancelled) {
          setAuthError(err instanceof Error ? err.message : 'Failed to initialize tenant workspace.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingWorkspace(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    if (!user || !tenantId) return;
    const unsubOrg = subscribeTenantOrg(tenantId, setTenantOrg);
    const unsubMembers = subscribeTenantMembers(tenantId, user, setMembers);
    const unsubProps = subscribeProperties(tenantId, user, (propsList) => {
      setProperties(propsList);
      if (propsList.length > 0 && !propsList.some((p) => p.propertyId === selectedPropertyId)) {
        setSelectedPropertyId(propsList[0].propertyId);
      }
    });
    const unsubLogs = subscribeAuditLogs(tenantId, user, setAuditLogs);

    return () => {
      unsubOrg();
      unsubMembers();
      unsubProps();
      unsubLogs();
    };
  }, [user, tenantId, selectedPropertyId]);

  useEffect(() => {
    if (!user || !tenantId || !selectedPropertyId) return;
    const unsubFiles = subscribeTenantFiles(tenantId, selectedPropertyId, user, setFiles);
    const unsubTracs = subscribeTracsSubmissions(tenantId, selectedPropertyId, user, setTracsSubmissions);
    const unsubNotices = subscribeStatutoryNotices(tenantId, selectedPropertyId, user, setNotices);
    const unsubEsc = subscribeEscalations(tenantId, selectedPropertyId, user, setEscalations);

    return () => {
      unsubFiles();
      unsubTracs();
      unsubNotices();
      unsubEsc();
    };
  }, [user, tenantId, selectedPropertyId]);

  const currentMember = useMemo(() => {
    if (!user) return null;
    return members.find((m) => m.uid === user.uid) ?? null;
  }, [members, user]);

  const assignedRole: ComplianceRole =
    currentMember?.role ??
    (user?.email === 'crisis80215@gmail.com' ? 'SUPER_ADMIN' : 'TENANT_ADMIN');

  const activeRole: ComplianceRole = roleOverride ?? assignedRole;

  const activeProperty =
    properties.find((p) => p.propertyId === selectedPropertyId) ?? properties[0] ?? null;

  const pendingHitlCount = escalations.filter((e) => e.status === 'PENDING_HUMAN_SIGN_OFF').length;

  async function handleGoogleSignIn() {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setSigningIn(false);
    }
  }

  async function handleSignOut() {
    setRoleOverride(null);
    await signOut(auth);
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <p className="text-sm text-slate-600">Initializing Davi AI Compliance session...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
        <header className="h-16 bg-white border-b border-slate-200 px-6 lg:px-10 flex items-center justify-between gap-8">
          <span className="text-lg font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Davi AI Compliance
          </span>
          <span className="hidden sm:inline text-xs font-medium text-slate-500 whitespace-nowrap">
            Rollero OS · Portfolio Manager Governance Add-On
          </span>
          <button
            type="button"
            disabled={signingIn}
            onClick={handleGoogleSignIn}
            className="px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {signingIn ? 'Signing In...' : 'Sign In with Google'}
          </button>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-3xl w-full bg-white border border-slate-200 rounded-lg p-8 lg:p-10 space-y-8">
            <div className="space-y-3">
              <p className="text-xs font-medium text-slate-500">
                ROLLERO Assets LLC · Multi-Tenant Regulatory Engine
              </p>
              <h1 className="text-3xl font-semibold tracking-tight text-slate-900">
                Automated Regulatory Reporting & Real-Time Documentation Governance
              </h1>
              <p className="text-base text-slate-600 leading-relaxed">
                Dedicated compliance workspace for HUD Form 50059 & TRACS .MAT processing, IRS Section 42 LIHTC & MOR 8-Tab physical-to-digital binder synchronization, Colorado statutory notices, and human-in-the-loop audit sign-offs.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 border-t border-slate-200 pt-6">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-900">HUD 50059 & TRACS</p>
                <p className="text-xs text-slate-600">
                  120/90/60-day recertification tracking, MAT10/MAT30 validation, and HAP voucher reconciliation.
                </p>
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-900">8-Tab QR Binder Sync</p>
                <p className="text-xs text-slate-600">
                  Tabs I–VIII parity checklists linked via printable QR cover sheets and SHA-256 hashes.
                </p>
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-900">HITL Guardrails</p>
                <p className="text-xs text-slate-600">
                  Mandatory operator sign-off for TRACS faults, 140% NAUR triggers, and statutory notices.
                </p>
              </div>
            </div>

            {authError && (
              <div className="bg-red-50 border border-red-200 rounded-md p-3 text-sm text-red-800">
                {authError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-6">
              <p className="text-xs text-slate-500">
                Protected by tenant-isolated Cloud Firestore rules and append-only audit logging.
              </p>
              <button
                type="button"
                disabled={signingIn}
                onClick={handleGoogleSignIn}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors whitespace-nowrap disabled:opacity-50"
              >
                <ClipboardCheck className="w-4 h-4" />
                {signingIn ? 'Authenticating...' : 'Access Compliance Workspace'}
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      {/* Top Bar Contract: 3 zones */}
      <header className="h-16 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-8 sticky top-0 z-30 no-print">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Toggle navigation menu"
            className="lg:hidden p-2 text-slate-600 hover:text-slate-900 rounded-md"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          <span className="text-base font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Davi AI Compliance
          </span>
        </div>

        <nav
          aria-label="Breadcrumb context"
          className="hidden md:flex items-center gap-2 text-xs font-medium text-slate-500 truncate"
        >
          <span className="whitespace-nowrap">Rollero OS</span>
          <span aria-hidden="true">/</span>
          <span className="text-slate-700 whitespace-nowrap">
            {activeProperty?.name ?? 'Loading Portfolio'}
          </span>
          <span aria-hidden="true">/</span>
          <span className="text-slate-900 whitespace-nowrap">
            {NAV_ITEMS.find((i) => i.id === activeSection)?.label}
          </span>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <span className="hidden sm:inline text-xs font-mono text-slate-600 whitespace-nowrap">
            {user.email}
          </span>
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </header>

      <div className="flex-1 flex">
        {/* Sidebar Navigation */}
        <aside
          className={`${
            mobileMenuOpen ? 'fixed inset-y-16 left-0 z-20 block' : 'hidden'
          } lg:block w-64 bg-white border-r border-slate-200 shrink-0 no-print`}
        >
          <div className="p-4 space-y-6 h-full flex flex-col justify-between">
            <div className="space-y-6">
              {/* Property Selector */}
              <div className="space-y-1.5">
                <label
                  htmlFor="sidebar-property"
                  className="block text-xs font-medium text-slate-500 px-2"
                >
                  Active Property Scope
                </label>
                <select
                  id="sidebar-property"
                  value={selectedPropertyId}
                  onChange={(e) => setSelectedPropertyId(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-medium text-slate-900 bg-slate-50 border border-slate-300 rounded-md"
                >
                  {properties.map((p) => (
                    <option key={p.propertyId} value={p.propertyId}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Primary Section Links */}
              <nav className="space-y-1" aria-label="Workspace sections">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveSection(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                        isActive
                          ? 'bg-emerald-50 text-emerald-900'
                          : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isActive ? 'text-emerald-700' : 'text-slate-400'
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.id === 'hitl_queue' && pendingHitlCount > 0 && (
                        <span className="text-xs font-mono tabular-nums font-semibold text-red-700">
                          {pendingHitlCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            </div>

            {/* Active RBAC Scope Switcher */}
            <div className="border-t border-slate-200 pt-4 space-y-2">
              <label
                htmlFor="rbac-view-role"
                className="block text-xs font-medium text-slate-500"
              >
                Active Operator View ({assignedRole})
              </label>
              <select
                id="rbac-view-role"
                value={activeRole}
                onChange={(e) => setRoleOverride(e.target.value as ComplianceRole)}
                className="w-full px-2.5 py-1.5 text-xs font-mono text-slate-800 bg-slate-50 border border-slate-300 rounded-md"
              >
                {(Object.keys(ROLE_LABELS) as ComplianceRole[]).map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </select>
              <p className="text-xs text-slate-500 leading-snug">
                {ROLE_LABELS[activeRole].scope}
              </p>
            </div>
          </div>
        </aside>

        {/* Main Content Viewport */}
        <main className="flex-1 min-w-0 p-6 lg:p-8 max-w-[1440px]">
          {tenantOrg?.emergencyLockout && (
            <div className="mb-6 bg-red-50 border border-red-200 rounded-lg p-4 flex items-center gap-3 text-sm text-red-900 no-print">
              <Lock className="w-4 h-4 text-red-700 shrink-0" />
              <span>
                Global Emergency Compliance Lockout is active on tenant {tenantOrg.tenantId}. Operational writes are suspended until cleared by SUPER_ADMIN.
              </span>
            </div>
          )}

          {loadingWorkspace || !tenantOrg || !activeProperty ? (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-2">
              <p className="text-sm font-medium text-slate-900">
                Synchronizing Multi-Tenant Firestore Partition...
              </p>
              <p className="text-xs text-slate-500">
                Verifying tenant isolation, RBAC assignments, and compliance ledgers.
              </p>
            </div>
          ) : (
            <>
              {activeSection === 'overview' && (
                <OverviewView
                  tenantOrg={tenantOrg}
                  properties={properties}
                  selectedPropertyId={activeProperty.propertyId}
                  onSelectProperty={setSelectedPropertyId}
                  files={files}
                  tracsSubmissions={tracsSubmissions}
                  notices={notices}
                  escalations={escalations}
                  activeRole={activeRole}
                  actorUid={user.uid}
                  onNavigate={setActiveSection}
                />
              )}

              {activeSection === 'hud_tracs' && (
                <HudTracsView
                  tenantId={tenantOrg.tenantId}
                  ownerUid={tenantOrg.ownerUid}
                  property={activeProperty}
                  files={files}
                  tracsSubmissions={tracsSubmissions}
                  activeRole={activeRole}
                  actorUid={user.uid}
                />
              )}

              {activeSection === 'lihtc_binder' && (
                <LihtcBinderView
                  tenantId={tenantOrg.tenantId}
                  property={activeProperty}
                  files={files}
                  activeRole={activeRole}
                  actorUid={user.uid}
                />
              )}

              {activeSection === 'notices' && (
                <StatutoryNoticesView
                  tenantId={tenantOrg.tenantId}
                  ownerUid={tenantOrg.ownerUid}
                  property={activeProperty}
                  files={files}
                  notices={notices}
                  activeRole={activeRole}
                  actorUid={user.uid}
                />
              )}

              {activeSection === 'hitl_queue' && (
                <HitlQueueView
                  tenantId={tenantOrg.tenantId}
                  property={activeProperty}
                  escalations={escalations}
                  activeRole={activeRole}
                  actorUid={user.uid}
                />
              )}

              {activeSection === 'rbac_audit' && (
                <RbacAuditView
                  tenantOrg={tenantOrg}
                  properties={properties}
                  members={members}
                  auditLogs={auditLogs}
                  activeRole={activeRole}
                  actorUid={user.uid}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
