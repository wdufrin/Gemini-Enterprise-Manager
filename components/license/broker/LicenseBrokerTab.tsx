/**
 * Copyright 2026 Google LLC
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
import { SegmentedControl, SegmentedControlItem } from '../../common/Tabs';
import { BillingAccount } from '../types';
import { useLicenseBroker } from '../../../hooks/useLicenseBroker';
import { BrokerOperationsView } from './BrokerOperationsView';
import { BrokerClientView } from './BrokerClientView';
import { BrokerSetupView, Org2ExportPrefill } from './BrokerSetupView';

export type BrokerSubView = 'operations' | 'client' | 'setup';

const BROKER_SUBVIEWS: readonly SegmentedControlItem<BrokerSubView>[] = [
  { id: 'operations', label: 'Share Seats' },
  { id: 'client', label: 'Seats Received' },
  { id: 'setup', label: 'Setup & Downloads' },
];

export interface LicenseBrokerTabProps {
  projectNumber: string;
  projectId?: string;
  billingAccountId: string;
  setBillingAccountId: (id: string) => void;
  availableBillingAccounts: BillingAccount[];
  isBillingAccountsLoading: boolean;
  onBuildTriggered?: (buildId: string, buildProjectId?: string) => void;
}

export const LicenseBrokerTab: React.FC<LicenseBrokerTabProps> = ({
  projectNumber,
  projectId,
  billingAccountId,
  setBillingAccountId,
  availableBillingAccounts,
  isBillingAccountsLoading,
  onBuildTriggered,
}) => {
  const [subView, setSubView] = useState<BrokerSubView>('operations');
  const [org2Prefill, setOrg2Prefill] = useState<Org2ExportPrefill | null>(null);

  const broker = useLicenseBroker(billingAccountId, setBillingAccountId);

  const handleOpenOrg2Export = (prefill: Org2ExportPrefill) => {
    setOrg2Prefill(prefill);
    setSubView('setup');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-gray-800/60 border border-gray-700/80 rounded-lg px-4 py-3">
        <div>
          <h2 className="text-base font-bold text-white">Share Licenses Across Projects</h2>
          <p className="text-xs text-gray-400">
            Share Gemini Enterprise seats across teams or organizations, view seats received by
            your project, or download optional setup kits.
          </p>
        </div>
        <SegmentedControl
          items={BROKER_SUBVIEWS}
          value={subView}
          onChange={setSubView}
          ariaLabel="License Broker view mode"
        />
      </div>

      {subView === 'operations' ? (
        <BrokerOperationsView
          projectNumber={projectNumber}
          projectId={projectId}
          billingAccountId={billingAccountId}
          setBillingAccountId={setBillingAccountId}
          availableBillingAccounts={availableBillingAccounts}
          isBillingAccountsLoading={isBillingAccountsLoading}
          brokerUrlInput={broker.brokerUrlInput}
          setBrokerUrlInput={broker.setBrokerUrlInput}
          urlValidation={broker.urlValidation}
          connectedBrokerUrl={broker.connectedBrokerUrl}
          isConnected={broker.isConnected}
          overview={broker.overview}
          selectedPoolName={broker.selectedPoolName}
          setSelectedPoolName={broker.setSelectedPoolName}
          filteredPools={broker.filteredPools}
          filteredAllocations={broker.filteredAllocations}
          filteredQueue={broker.filteredQueue}
          isLoading={broker.isLoading}
          isRefreshing={broker.isRefreshing}
          isMutating={broker.isMutating}
          error={broker.error}
          lastRefreshedAt={broker.lastRefreshedAt}
          latestStaged={broker.latestStaged}
          onClearLatestStaged={() => broker.setLatestStaged(null)}
          onConnect={() => broker.connect()}
          onDisconnect={broker.disconnect}
          onClearSavedUrl={broker.clearSavedUrl}
          onRefresh={broker.refresh}
          onStageAllocation={broker.stageAllocation}
          onFetchHandoff={broker.fetchAllocationHandoff}
          onCancelAllocation={broker.cancelAllocation}
          onEnqueueRetraction={broker.enqueueRetraction}
          onProcessDailyDrain={broker.processDailyDrain}
          onOpenOrg2Export={handleOpenOrg2Export}
          onOpenSetup={() => setSubView('setup')}
        />
      ) : subView === 'client' ? (
        <BrokerClientView
          projectNumber={projectNumber}
          projectId={projectId}
          defaultBrokerUrl={broker.connectedBrokerUrl || broker.brokerUrlInput}
          onOpenSetup={() => setSubView('setup')}
        />
      ) : (
        <BrokerSetupView
          projectNumber={projectNumber}
          projectId={projectId}
          billingAccountId={billingAccountId}
          brokerUrl={broker.connectedBrokerUrl || broker.brokerUrlInput}
          onBuildTriggered={onBuildTriggered}
          org2Prefill={org2Prefill}
        />
      )}
    </div>
  );
};

export default LicenseBrokerTab;
