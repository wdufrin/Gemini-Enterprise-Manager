/**
 * Copyright 2024 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import React, { useState } from 'react';
import { Page, UserProfile } from '../../types';
import ErrorBoundary from '../ErrorBoundary';
import Spinner from '../Spinner';
import HeaderProjectInput from '../HeaderProjectInput';
import AccessTokenInput from '../AccessTokenInput';
import SaasOverviewPage, { SaasSectionId } from '../../pages/saas/SaasOverviewPage';

const ModelArmorPage = React.lazy(() => import('../../pages/ModelArmorPage'));
const SkillsRegistryPage = React.lazy(() => import('../../pages/SkillsRegistryPage'));
const AgentsPage = React.lazy(() => import('../../pages/AgentsPage'));
const LicensePage = React.lazy(() => import('../../pages/LicensePage'));
const ObservabilityPage = React.lazy(() => import('../../pages/ObservabilityPage'));
const GEQuotaUsagePage = React.lazy(() => import('../../pages/GEQuotaUsagePage'));

export interface SaasAppShellProps {
  projectId: string;
  projectNumber: string;
  accessToken: string;
  userProfile: UserProfile | null;
  onSetProjectNumber: (projectNumber: string) => void;
  onSetAccessToken: (token: string) => void;
  onSignOut: () => void;
  onSwitchToStandardUi: () => void;
  onNavigateStandardPage?: (page: Page, context?: unknown) => void;
}

const NAV_GROUPS: Array<{
  title: string;
  items: Array<{ id: SaasSectionId; label: string; description: string; wip?: boolean }>;
}> = [
  {
    title: 'Workspace',
    items: [
      { id: 'overview', label: 'Overview & Settings', description: 'Live workspace status, feature flags & retention' },
    ],
  },
  {
    title: 'Guardrails & Skills',
    items: [
      { id: 'guardrails', label: 'Model Armor', description: 'Create blocking templates, apply to all users & logs' },
      { id: 'skills', label: 'Skills Registry', description: 'Publish & push skills to all organization users' },
    ],
  },
  {
    title: 'Agents & Operations (WIP)',
    items: [
      { id: 'agents', label: 'Agents', description: 'Registered agents on default_assistant', wip: true },
      { id: 'licenses', label: 'Licenses & Seats', description: 'User assignments & auto-licensing', wip: true },
      { id: 'observability', label: 'Observability', description: 'Live activity & Cloud Logging', wip: true },
      { id: 'quotas', label: 'Quota & Usage', description: 'Discovery Engine quotas', wip: true },
    ],
  },
];

export const SaasAppShell: React.FC<SaasAppShellProps> = ({
  projectId,
  projectNumber,
  accessToken,
  userProfile,
  onSetProjectNumber,
  onSetAccessToken,
  onSignOut,
  onSwitchToStandardUi,
}) => {
  const [activeSection, setActiveSection] = useState<SaasSectionId>('overview');

  const activeMeta =
    NAV_GROUPS.flatMap((g) => g.items).find((i) => i.id === activeSection) || NAV_GROUPS[0].items[0];

  const renderSection = () => {
    switch (activeSection) {
      case 'overview':
        return (
          <SaasOverviewPage
            projectId={projectId}
            projectNumber={projectNumber}
            onNavigateSection={setActiveSection}
          />
        );
      case 'guardrails':
        return (
          <ModelArmorPage
            projectNumber={projectNumber}
            projectId={projectId}
            setProjectNumber={onSetProjectNumber}
          />
        );
      case 'skills':
        return (
          <SkillsRegistryPage
            projectNumber={projectNumber}
            projectId={projectId}
            setProjectNumber={onSetProjectNumber}
            accessToken={accessToken}
            userProfile={userProfile}
          />
        );
      case 'agents':
        return (
          <AgentsPage
            projectNumber={projectNumber}
            projectId={projectId}
            setProjectNumber={onSetProjectNumber}
            context={null}
            accessToken={accessToken}
            userProfile={userProfile}
          />
        );
      case 'licenses':
        return (
          <LicensePage
            projectNumber={projectNumber}
            projectId={projectId}
            setProjectNumber={onSetProjectNumber}
          />
        );
      case 'observability':
        return (
          <ObservabilityPage
            projectNumber={projectNumber}
            projectId={projectId}
            setProjectNumber={onSetProjectNumber}
          />
        );
      case 'quotas':
        return <GEQuotaUsagePage projectNumber={projectNumber} projectId={projectId} />;
      default:
        return null;
    }
  };

  return (
    <div
      data-testid="ga-saas-app-shell"
      className="flex h-screen w-full overflow-hidden bg-[#070b14] text-gray-100 font-sans"
    >
      {/* Dedicated GA SaaS Left Rail */}
      <aside
        aria-label="Gemini Agent SaaS Navigation"
        className="w-64 bg-[#0b111e] border-r border-emerald-900/40 flex flex-col h-screen shrink-0"
      >
        <div className="px-4 h-14 border-b border-gray-800/90 flex items-center gap-2.5 shrink-0">
          <div className="w-8 h-8 rounded-lg bg-emerald-600/20 border border-emerald-500/50 flex items-center justify-center text-emerald-400 font-bold text-sm shrink-0">
            GA
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-white truncate leading-tight">Gemini Agent SaaS</div>
            <div className="text-[10px] font-mono text-emerald-400 truncate">GHP Control Plane</div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5 custom-scrollbar">
          {NAV_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1">
              <div className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {group.title}
              </div>
              {group.items.map((item) => {
                const isActive = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveSection(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`w-full text-left px-3 py-2 rounded-lg transition-colors ${
                      isActive
                        ? 'bg-emerald-600/20 text-emerald-200 border border-emerald-600/50 font-semibold'
                        : 'text-gray-300 hover:bg-gray-800/70 hover:text-white border border-transparent'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs truncate">{item.label}</span>
                      {item.wip && (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-amber-950/80 text-amber-300 border border-amber-700/60 shrink-0">
                          WIP
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-gray-400 truncate mt-0.5">{item.description}</div>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Footer Escape Hatch to Standard GE UI */}
        <div className="p-3 border-t border-gray-800/90 space-y-2 shrink-0">
          <button
            type="button"
            onClick={onSwitchToStandardUi}
            className="w-full px-3 py-2 rounded-lg bg-gray-900 hover:bg-gray-800 border border-gray-700 text-xs font-semibold text-gray-300 hover:text-white transition-colors flex items-center justify-between"
          >
            <span>Standard GE UI</span>
            <span className="text-[10px] text-gray-500">18 tabs →</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <header className="bg-gray-900/95 border-b border-gray-800 px-4 h-14 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-sm font-semibold text-white truncate">{activeMeta.label}</span>
            <div className="h-4 w-px bg-gray-800 hidden md:block shrink-0" />
            <HeaderProjectInput
              projectId={projectId}
              projectNumber={projectNumber}
              onChange={onSetProjectNumber}
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <AccessTokenInput
              accessToken={accessToken}
              setAccessToken={onSetAccessToken}
              userProfile={userProfile}
              onSignOut={onSignOut}
            />
          </div>
        </header>

        <main className="flex-1 overflow-y-auto overflow-x-hidden custom-scrollbar p-4 xl:p-6">
          {activeMeta.wip && (
            <div
              data-testid="saas-wip-banner"
              className="mb-4 px-4 py-2.5 rounded-xl bg-amber-950/35 border border-amber-700/60 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2"
            >
              <div>
                <span className="font-bold text-amber-300">Work in Progress (GA SaaS):</span>{' '}
                This section currently reuses the standard Gemini Enterprise module and has not yet been fully tailored
                for Gemini Agent SaaS (GHP). <strong>Overview &amp; Settings</strong>, <strong>Model Armor</strong>, and{' '}
                <strong>Skills Registry</strong> are GA SaaS&ndash;verified.
              </div>
              <button
                type="button"
                onClick={() => setActiveSection('overview')}
                className="text-[11px] font-semibold text-amber-300 hover:text-white underline underline-offset-2 shrink-0"
              >
                Back to Overview
              </button>
            </div>
          )}
          <ErrorBoundary boundaryName={`saas-${activeSection}`} resetKey={activeSection}>
            <React.Suspense
              fallback={
                <div className="flex flex-col items-center justify-center p-16 text-gray-400 gap-3">
                  <Spinner className="h-9 w-9" />
                  <span className="text-sm">Loading module...</span>
                </div>
              }
            >
              {renderSection()}
            </React.Suspense>
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
};

export default SaasAppShell;
