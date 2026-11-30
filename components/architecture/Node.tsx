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

import React, { memo } from 'react';
import { Handle, Position, NodeProps as ReactFlowNodeProps, useStore } from 'reactflow';
import { NodeType } from '../../types';
import {
  ArchitectureDomainKey,
  ClusterNodeData,
  DomainBoxData,
  LayoutDirection,
} from './architectureUtils';

export interface ArchitectureNodeData {
  label: string;
  type: NodeType;
  fullId: string;
  location?: string;
  subtype?: string;
  badges?: string[];
  status?: 'healthy' | 'warning' | 'error' | 'orphan';
  isDimmed?: boolean;
  direction?: LayoutDirection;
  inCount?: number;
  outCount?: number;
  domainData?: DomainBoxData;
  clusterData?: ClusterNodeData;
  onExpandDomain?: (domainKey: ArchitectureDomainKey) => void;
  onDrillDomain?: (domainKey: ArchitectureDomainKey) => void;
  onToggleCluster?: (clusterId: string) => void;
  onFocusEngine?: (engineId: string) => void;
}

const zoomSelector = (state: { transform: [number, number, number] }) => state.transform[2];

const ICONS: Record<NodeType, React.ReactElement> = {
  Project: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path d="M2 6a2 2 0 012-2h5l2 2h5a2 2 0 012 2v6a2 2 0 01-2 2H4a2 2 0 01-2-2V6z" />
    </svg>
  ),
  Location: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M5.05 4.05a7 7 0 119.9 9.9L10 21l-4.95-6.95a7 7 0 010-9.9zM10 11a2 2 0 100-4 2 2 0 000 4z" clipRule="evenodd" />
    </svg>
  ),
  Collection: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path d="M3 3.5A1.5 1.5 0 014.5 2h11A1.5 1.5 0 0117 3.5v1.996c0 .414-.162.79-.44 1.07l-1.1 1.1a.5.5 0 01-.707 0l-1.1-1.1a1.5 1.5 0 00-2.122 0l-1.1 1.1a.5.5 0 01-.707 0l-1.1-1.1a1.5 1.5 0 00-2.122 0l-1.1 1.1a.5.5 0 01-.707 0l-1.1-1.1A1.5 1.5 0 013 5.496V3.5z" />
      <path d="M3 9.5A1.5 1.5 0 014.5 8h11A1.5 1.5 0 0117 9.5v5A1.5 1.5 0 0115.5 16h-11A1.5 1.5 0 013 14.5v-5z" />
    </svg>
  ),
  DomainBox: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
      <path d="M5 3a2 2 0 00-2 2v2a2 2 0 002 2h2a2 2 0 002-2V5a2 2 0 00-2-2H5zM5 11a2 2 0 00-2 2v2a2 2 0 002 2h2a2 2 0 002-2v-2a2 2 0 00-2-2H5zM11 5a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V5zM11 13a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
    </svg>
  ),
  Cluster: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path d="M7 3a1 1 0 000 2h6a1 1 0 100-2H7zM4 7a1 1 0 011-1h10a1 1 0 110 2H5a1 1 0 01-1-1zM2 11a2 2 0 012-2h12a2 2 0 012 2v4a2 2 0 01-2 2H4a2 2 0 01-2-2v-4z" />
    </svg>
  ),
  IdentityProvider: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd" />
    </svg>
  ),
  LicensePool: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path d="M4 4a2 2 0 00-2 2v1h16V6a2 2 0 00-2-2H4z" />
      <path fillRule="evenodd" d="M18 9H2v5a2 2 0 002 2h12a2 2 0 002-2V9zM4 13a1 1 0 011-1h1a1 1 0 110 2H5a1 1 0 01-1-1zm5-1a1 1 0 100 2h1a1 1 0 100-2H9z" clipRule="evenodd" />
    </svg>
  ),
  VanityDomain: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM4.332 8.027a6.012 6.012 0 011.912-2.706C6.512 5.73 6.974 6 7.5 6A1.5 1.5 0 019 7.5V8a2 2 0 004 0 2 2 0 011.523-1.943A5.977 5.977 0 0116 10c0 .34-.028.675-.083 1H15a2 2 0 00-2 2v2.197A5.973 5.973 0 0110 16v-2a2 2 0 00-2-2 2 2 0 01-2-2 2 2 0 00-1.668-1.973z" clipRule="evenodd" />
    </svg>
  ),
  DnsZone: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-11a1 1 0 10-2 0v2H7a1 1 0 100 2h2v2a1 1 0 102 0v-2h2a1 1 0 100-2h-2V7z" clipRule="evenodd" />
    </svg>
  ),
  VpcScPerimeter: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M2.166 4.999A11.954 11.954 0 0010 1.944 11.954 11.954 0 0017.834 5c.11.65.166 1.32.166 2.001 0 5.225-3.34 9.67-8 11.317C5.34 16.67 2 12.225 2 7c0-.682.057-1.35.166-2.001zm8.97 3.708a1 1 0 00-1.414 0l-2.5 2.5a1 1 0 101.414 1.414L10 11.257l1.364 1.364a1 1 0 001.414-1.414l-1.642-1.5z" clipRule="evenodd" />
    </svg>
  ),
  VpcNetwork: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path d="M5.5 16a3.5 3.5 0 01-.369-6.98 4 4 0 117.753-1.977A4.5 4.5 0 1113.5 16h-8z" />
    </svg>
  ),
  NetworkAttachment: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M12.586 4.586a2 2 0 112.828 2.828l-3 3a2 2 0 01-2.828 0 1 1 0 00-1.414 1.414 4 4 0 005.656 0l3-3a4 4 0 00-5.656-5.656l-1.5 1.5a1 1 0 101.414 1.414l1.5-1.5z" clipRule="evenodd" />
    </svg>
  ),
  PscEndpoint: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-8.707l-3-3a1 1 0 00-1.414 1.414L10.586 9H7a1 1 0 100 2h3.586l-1.293 1.293a1 1 0 101.414 1.414l3-3a1 1 0 000-1.414z" clipRule="evenodd" />
    </svg>
  ),
  CloudArmorPolicy: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M10 1.944A11.954 11.954 0 012.166 5C2.056 5.649 2 6.319 2 7c0 5.225 3.34 9.67 8 11.317C14.66 16.67 18 12.225 18 7c0-.682-.057-1.35-.166-2.001A11.954 11.954 0 0110 1.944zM11 14a1 1 0 11-2 0 1 1 0 012 0zm0-7a1 1 0 10-2 0v3a1 1 0 102 0V7z" clipRule="evenodd" />
    </svg>
  ),
  AuthzPolicy: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M5 9V7a5 5 0 0110 0v2a2 2 0 012 2v5a2 2 0 01-2 2H5a2 2 0 01-2-2v-5a2 2 0 012-2zm8-2v2H7V7a3 3 0 016 0z" clipRule="evenodd" />
    </svg>
  ),
  Engine: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M11.49 3.17c-.38-1.56-2.6-1.56-2.98 0a1.532 1.532 0 01-2.286.948c-1.372-.836-2.942.734-2.106 2.106.54.886.061 2.042-.947 2.287-1.561.379-1.561 2.6 0 2.978a1.532 1.532 0 01.947 2.287c-.836 1.372.734 2.942 2.106 2.106a1.532 1.532 0 012.287.947c.379 1.561 2.6 1.561 2.978 0a1.532 1.532 0 012.287-.947c1.372.836 2.942-.734 2.106-2.106a1.532 1.532 0 01.947-2.287c1.561-.379 1.561-2.6 0-2.978a1.532 1.532 0 01-.947-2.287c.836-1.372-.734-2.942-2.106-2.106a1.532 1.532 0 01-2.287-.947zM10 13a3 3 0 100-6 3 3 0 000 6z" clipRule="evenodd" />
    </svg>
  ),
  Assistant: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path d="M10 3.5a1.5 1.5 0 013 0V4a1 1 0 001 1h3a1 1 0 011 1v3a1 1 0 01-1 1h-.5a1.5 1.5 0 000 3h.5a1 1 0 011 1v3a1 1 0 01-1 1h-3a1 1 0 01-1-1v-.5a1.5 1.5 0 00-3 0v.5a1 1 0 01-1 1H6a1 1 0 01-1-1v-3a1 1 0 00-1-1h-.5a1.5 1.5 0 010-3H4a1 1 0 00-1-1V6a1 1 0 011-1h3a1 1 0 011 1v.5a1.5 1.5 0 003 0V3.5z" />
    </svg>
  ),
  Agent: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path d="M13 6a3 3 0 11-6 0 3 3 0 016 0zM18 8a2 2 0 11-4 0 2 2 0 014 0zM14 15a4 4 0 00-8 0v3h8v-3zM6 8a2 2 0 11-4 0 2 2 0 014 0zM16 18v-3a5.972 5.972 0 00-.75-2.906A3.005 3.005 0 0119 15v3h-3zM4.75 12.094A5.973 5.973 0 004 15v3H1v-3a3 3 0 013.75-2.906z" />
    </svg>
  ),
  Skill: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M11.3 1.046A1 1 0 0112 2v5h4a1 1 0 01.82 1.573l-7 10A1 1 0 018 18v-5H4a1 1 0 01-.82-1.573l7-10a1 1 0 011.12-.38z" clipRule="evenodd" />
    </svg>
  ),
  RegistrySkill: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path d="M9 4.804A7.968 7.968 0 005.5 4c-1.255 0-2.443.29-3.5.804v10A7.969 7.969 0 015.5 14c1.669 0 3.218.51 4.5 1.385A7.962 7.962 0 0114.5 14c1.255 0 2.443.29 3.5.804v-10A7.968 7.968 0 0014.5 4c-1.255 0-2.443.29-3.5.804V12a1 1 0 11-2 0V4.804z" />
    </svg>
  ),
  RegistryMcpServer: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M2 5a2 2 0 012-2h12a2 2 0 012 2v2a2 2 0 01-2 2H4a2 2 0 01-2-2V5zm14 1a1 1 0 11-2 0 1 1 0 012 0zM2 13a2 2 0 012-2h12a2 2 0 012 2v2a2 2 0 01-2 2H4a2 2 0 01-2-2v-2zm14 1a1 1 0 11-2 0 1 1 0 012 0z" clipRule="evenodd" />
    </svg>
  ),
  RegistryAgent: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path d="M9 6a3 3 0 11-6 0 3 3 0 016 0zM17 6a3 3 0 11-6 0 3 3 0 016 0zM12.93 17c.046-.327.07-.66.07-1a6.97 6.97 0 00-1.5-4.33A5 5 0 0119 16v1h-6.07zM6 11a5 5 0 015 5v1H1v-1a5 5 0 015-5z" />
    </svg>
  ),
  RegistryEndpoint: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M12.586 4.586a2 2 0 112.828 2.828l-3 3a2 2 0 01-2.828 0 1 1 0 00-1.414 1.414 4 4 0 005.656 0l3-3a4 4 0 00-5.656-5.656l-1.5 1.5a1 1 0 101.414 1.414l1.5-1.5z" clipRule="evenodd" />
    </svg>
  ),
  ReasoningEngine: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path d="M10 2a8 8 0 100 16 8 8 0 000-16zM5 10a1 1 0 011-1h8a1 1 0 110 2H6a1 1 0 01-1-1z" />
    </svg>
  ),
  DataStore: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path d="M3 4a1 1 0 011-1h12a1 1 0 011 1v2a1 1 0 01-1 1H4a1 1 0 01-1-1V4z" />
      <path d="M3 8a1 1 0 011-1h12a1 1 0 011 1v2a1 1 0 01-1 1H4a1 1 0 01-1-1V8z" />
      <path d="M3 12a1 1 0 011-1h12a1 1 0 011 1v2a1 1 0 01-1 1H4a1 1 0 01-1-1v-2z" />
    </svg>
  ),
  DataConnector: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M12.586 4.586a2 2 0 112.828 2.828l-3 3a2 2 0 01-2.828 0 1 1 0 00-1.414 1.414 4 4 0 005.656 0l3-3a4 4 0 00-5.656-5.656l-1.5 1.5a1 1 0 101.414 1.414l1.5-1.5zm-5 5a2 2 0 012.828 0 1 1 0 101.414-1.414 4 4 0 00-5.656 0l-3 3a4 4 0 105.656 5.656l1.5-1.5a1 1 0 10-1.414-1.414l-1.5 1.5a2 2 0 11-2.828-2.828l3-3z" clipRule="evenodd" />
    </svg>
  ),
  Authorization: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M18 8a6 6 0 01-7.743 5.743L10 14l-1 1-1 1H6v2H2v-4l4.257-4.257A6 6 0 1118 8zm-6-4a4 4 0 100 8 4 4 0 000-8z" clipRule="evenodd" />
    </svg>
  ),
  CloudRunService: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M2 5a2 2 0 012-2h12a2 2 0 012 2v2a2 2 0 01-2 2H4a2 2 0 01-2-2V5zm14 1a1 1 0 11-2 0 1 1 0 012 0zM2 13a2 2 0 012-2h12a2 2 0 012 2v2a2 2 0 01-2 2H4a2 2 0 01-2-2v-2zm14 1a1 1 0 11-2 0 1 1 0 012 0z" clipRule="evenodd" />
    </svg>
  ),
  ModelArmorTemplate: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M2.166 4.999A11.954 11.954 0 0010 1.944 11.954 11.954 0 0017.834 5c.11.65.166 1.32.166 2.001 0 5.225-3.34 9.67-8 11.317C5.34 16.67 2 12.225 2 7c0-.682.057-1.35.166-2.001zm11.541 3.708a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
    </svg>
  ),
  CmekKey: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M5 9V7a5 5 0 0110 0v2a2 2 0 012 2v5a2 2 0 01-2 2H5a2 2 0 01-2-2v-5a2 2 0 012-2zm8-2v2H7V7a3 3 0 016 0z" clipRule="evenodd" />
    </svg>
  ),
  AgentGateway: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M3 4a1 1 0 011-1h4a1 1 0 010 2H6.414l2.293 2.293a1 1 0 01-1.414 1.414L5 6.414V8a1 1 0 01-2 0V4zm9 1a1 1 0 110-2h4a1 1 0 011 1v4a1 1 0 11-2 0V6.414l-2.293 2.293a1 1 0 11-1.414-1.414L13.586 5H12zm-9 7a1 1 0 112 0v1.586l2.293-2.293a1 1 0 011.414 1.414L6.414 15H8a1 1 0 110 2H4a1 1 0 01-1-1v-4zm13-1a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 110-2h1.586l-2.293-2.293a1 1 0 011.414-1.414L15 13.586V12a1 1 0 011-1z" clipRule="evenodd" />
    </svg>
  ),
  TelemetrySink: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path d="M2 11a1 1 0 011-1h2a1 1 0 011 1v5a1 1 0 01-1 1H3a1 1 0 01-1-1v-5zM8 7a1 1 0 011-1h2a1 1 0 011 1v9a1 1 0 01-1 1H9a1 1 0 01-1-1V7zM14 4a1 1 0 011-1h2a1 1 0 011 1v12a1 1 0 01-1 1h-2a1 1 0 01-1-1V4z" />
    </svg>
  ),
  ExternalTarget: (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
      <path fillRule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
    </svg>
  ),
};

const NODE_STYLES: Record<
  NodeType,
  { accentBar: string; iconBg: string; iconColor: string; typeLabel: string }
> = {
  Project: { accentBar: 'bg-blue-500', iconBg: 'bg-blue-500/20', iconColor: 'text-blue-400', typeLabel: 'Project' },
  Location: { accentBar: 'bg-emerald-500', iconBg: 'bg-emerald-500/20', iconColor: 'text-emerald-400', typeLabel: 'Location' },
  Collection: { accentBar: 'bg-gray-500', iconBg: 'bg-gray-500/20', iconColor: 'text-gray-400', typeLabel: 'Collection' },
  DomainBox: { accentBar: 'bg-indigo-500', iconBg: 'bg-indigo-500/20', iconColor: 'text-indigo-300', typeLabel: 'Architecture Domain' },
  Cluster: { accentBar: 'bg-sky-400', iconBg: 'bg-sky-500/20', iconColor: 'text-sky-300', typeLabel: 'Cluster Group' },
  IdentityProvider: { accentBar: 'bg-yellow-500', iconBg: 'bg-yellow-500/20', iconColor: 'text-yellow-300', typeLabel: 'Identity Provider' },
  LicensePool: { accentBar: 'bg-cyan-400', iconBg: 'bg-cyan-500/20', iconColor: 'text-cyan-300', typeLabel: 'License Pool' },
  VanityDomain: { accentBar: 'bg-indigo-400', iconBg: 'bg-indigo-500/20', iconColor: 'text-indigo-300', typeLabel: 'Vanity Domain' },
  DnsZone: { accentBar: 'bg-sky-400', iconBg: 'bg-sky-500/20', iconColor: 'text-sky-300', typeLabel: 'Cloud DNS' },
  VpcScPerimeter: { accentBar: 'bg-emerald-400', iconBg: 'bg-emerald-500/20', iconColor: 'text-emerald-300', typeLabel: 'VPC-SC Perimeter' },
  VpcNetwork: { accentBar: 'bg-blue-400', iconBg: 'bg-blue-500/20', iconColor: 'text-blue-300', typeLabel: 'VPC Network' },
  NetworkAttachment: { accentBar: 'bg-cyan-400', iconBg: 'bg-cyan-500/20', iconColor: 'text-cyan-300', typeLabel: 'PSC-I Attachment' },
  PscEndpoint: { accentBar: 'bg-sky-500', iconBg: 'bg-sky-500/20', iconColor: 'text-sky-300', typeLabel: 'PSC / LB Endpoint' },
  CloudArmorPolicy: { accentBar: 'bg-amber-400', iconBg: 'bg-amber-500/20', iconColor: 'text-amber-300', typeLabel: 'Cloud Armor WAF' },
  AuthzPolicy: { accentBar: 'bg-purple-400', iconBg: 'bg-purple-500/20', iconColor: 'text-purple-300', typeLabel: 'AuthzPolicy' },
  Engine: { accentBar: 'bg-violet-500', iconBg: 'bg-violet-500/20', iconColor: 'text-violet-300', typeLabel: 'Engine / App' },
  Assistant: { accentBar: 'bg-orange-500', iconBg: 'bg-orange-500/20', iconColor: 'text-orange-300', typeLabel: 'Assistant' },
  Agent: { accentBar: 'bg-pink-500', iconBg: 'bg-pink-500/20', iconColor: 'text-pink-300', typeLabel: 'Agent' },
  Skill: { accentBar: 'bg-fuchsia-500', iconBg: 'bg-fuchsia-500/20', iconColor: 'text-fuchsia-300', typeLabel: 'Skill' },
  RegistrySkill: { accentBar: 'bg-purple-400', iconBg: 'bg-purple-500/20', iconColor: 'text-purple-300', typeLabel: 'Registry Skill' },
  RegistryMcpServer: { accentBar: 'bg-cyan-400', iconBg: 'bg-cyan-500/20', iconColor: 'text-cyan-300', typeLabel: 'Registry MCP' },
  RegistryAgent: { accentBar: 'bg-pink-400', iconBg: 'bg-pink-500/20', iconColor: 'text-pink-300', typeLabel: 'Registry Agent' },
  RegistryEndpoint: { accentBar: 'bg-indigo-400', iconBg: 'bg-indigo-500/20', iconColor: 'text-indigo-300', typeLabel: 'Registry Endpoint' },
  ReasoningEngine: { accentBar: 'bg-red-500', iconBg: 'bg-red-500/20', iconColor: 'text-red-300', typeLabel: 'Agent Engine' },
  DataStore: { accentBar: 'bg-cyan-500', iconBg: 'bg-cyan-500/20', iconColor: 'text-cyan-300', typeLabel: 'Data Store' },
  DataConnector: { accentBar: 'bg-sky-500', iconBg: 'bg-sky-500/20', iconColor: 'text-sky-300', typeLabel: 'Connector' },
  Authorization: { accentBar: 'bg-amber-500', iconBg: 'bg-amber-500/20', iconColor: 'text-amber-300', typeLabel: 'OAuth Auth' },
  CloudRunService: { accentBar: 'bg-teal-500', iconBg: 'bg-teal-500/20', iconColor: 'text-teal-300', typeLabel: 'Cloud Run' },
  ModelArmorTemplate: { accentBar: 'bg-purple-500', iconBg: 'bg-purple-500/20', iconColor: 'text-purple-300', typeLabel: 'Model Armor' },
  CmekKey: { accentBar: 'bg-emerald-500', iconBg: 'bg-emerald-500/20', iconColor: 'text-emerald-300', typeLabel: 'CMEK Key' },
  AgentGateway: { accentBar: 'bg-blue-500', iconBg: 'bg-blue-500/20', iconColor: 'text-blue-300', typeLabel: 'Egress Gateway' },
  TelemetrySink: { accentBar: 'bg-indigo-500', iconBg: 'bg-indigo-500/20', iconColor: 'text-indigo-300', typeLabel: 'Telemetry Sink' },
  ExternalTarget: { accentBar: 'bg-rose-500', iconBg: 'bg-rose-500/20', iconColor: 'text-rose-300', typeLabel: 'External / Unresolved' },
};

const DOMAIN_CARD_ACCENTS: Record<
  ArchitectureDomainKey,
  { accentBar: string; iconBg: string; iconColor: string; pillBg: string }
> = {
  ingress: {
    accentBar: 'bg-yellow-500',
    iconBg: 'bg-yellow-500/20',
    iconColor: 'text-yellow-300',
    pillBg: 'bg-yellow-500/15 text-yellow-200 border-yellow-500/40',
  },
  apps: {
    accentBar: 'bg-violet-500',
    iconBg: 'bg-violet-500/20',
    iconColor: 'text-violet-300',
    pillBg: 'bg-violet-500/15 text-violet-200 border-violet-500/40',
  },
  agents: {
    accentBar: 'bg-pink-500',
    iconBg: 'bg-pink-500/20',
    iconColor: 'text-pink-300',
    pillBg: 'bg-pink-500/15 text-pink-200 border-pink-500/40',
  },
  runtimes: {
    accentBar: 'bg-teal-500',
    iconBg: 'bg-teal-500/20',
    iconColor: 'text-teal-300',
    pillBg: 'bg-teal-500/15 text-teal-200 border-teal-500/40',
  },
  networking: {
    accentBar: 'bg-blue-500',
    iconBg: 'bg-blue-500/20',
    iconColor: 'text-blue-300',
    pillBg: 'bg-blue-500/15 text-blue-200 border-blue-500/40',
  },
  knowledge: {
    accentBar: 'bg-cyan-500',
    iconBg: 'bg-cyan-500/20',
    iconColor: 'text-cyan-300',
    pillBg: 'bg-cyan-500/15 text-cyan-200 border-cyan-500/40',
  },
  security: {
    accentBar: 'bg-purple-500',
    iconBg: 'bg-purple-500/20',
    iconColor: 'text-purple-300',
    pillBg: 'bg-purple-500/15 text-purple-200 border-purple-500/40',
  },
  issues: {
    accentBar: 'bg-rose-500',
    iconBg: 'bg-rose-500/20',
    iconColor: 'text-rose-300',
    pillBg: 'bg-rose-500/15 text-rose-200 border-rose-500/40',
  },
};

const CustomNode: React.FC<ReactFlowNodeProps<ArchitectureNodeData>> = ({
  data,
  selected,
}) => {
  const zoom = useStore(zoomSelector);
  const style = NODE_STYLES[data.type] || NODE_STYLES.Project;
  const isLR = (data.direction || 'LR') === 'LR';
  const isCluster = data.type === 'Cluster';
  const hasWarning = data.status === 'warning' || data.type === 'ExternalTarget';
  const hasError = data.status === 'error';

  // High-Level Executive Architecture Domain Box (C4 System Landscape card)
  if (data.type === 'DomainBox' && data.domainData) {
    const dom = data.domainData;
    const domStyle = DOMAIN_CARD_ACCENTS[dom.domainKey] || DOMAIN_CARD_ACCENTS.apps;
    return (
      <div
        data-testid={`domain-box-${dom.domainKey}`}
        className={`
          w-[300px] rounded-2xl shadow-2xl overflow-hidden transition-all duration-200
          border-2 ${
            selected
              ? 'border-blue-400 ring-2 ring-blue-400/40'
              : dom.warningCount > 0 && dom.domainKey === 'issues'
              ? 'border-rose-500/70 hover:border-rose-400'
              : 'border-gray-700/90 hover:border-gray-500'
          }
          ${data.isDimmed ? 'opacity-25 grayscale' : 'opacity-100'}
          bg-gray-900/95
        `}
      >
        <div className={`h-2 w-full ${domStyle.accentBar}`} />
        <div className="p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">
                {dom.subtitle}
              </p>
              <h3 className="text-base font-extrabold text-white leading-tight mt-0.5 truncate">
                {dom.title}
              </h3>
            </div>
            <span
              className={`px-2.5 py-0.5 rounded-full text-sm font-extrabold border tabular-nums shrink-0 ${domStyle.pillBg}`}
            >
              {dom.totalCount}
            </span>
          </div>

          <div className="space-y-1.5 pt-1 border-t border-gray-800">
            {dom.stats.map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between text-xs gap-2"
              >
                <span
                  className={`truncate ${
                    row.tone === 'error'
                      ? 'text-rose-300 font-medium'
                      : row.tone === 'warning'
                      ? 'text-amber-300 font-medium'
                      : row.tone === 'success'
                      ? 'text-emerald-300'
                      : 'text-gray-300'
                  }`}
                >
                  {row.label}
                </span>
                <span
                  className={`font-mono font-bold tabular-nums shrink-0 ${
                    row.tone === 'error'
                      ? 'text-rose-200'
                      : row.tone === 'warning'
                      ? 'text-amber-200'
                      : row.tone === 'success'
                      ? 'text-emerald-200'
                      : 'text-white'
                  }`}
                >
                  {row.count}
                </span>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-gray-800">
            {data.onExpandDomain && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  data.onExpandDomain!(dom.domainKey);
                }}
                className="nodrag nopan py-1.5 px-2.5 rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-700 text-gray-200 hover:text-white text-xs font-semibold transition-colors"
                title={
                  dom.isTwoStageExpand
                    ? `Expand ${dom.title} into sub-groups in-place`
                    : `Expand all ${dom.totalCount} items in-place`
                }
              >
                + Expand
              </button>
            )}
            {data.onDrillDomain && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  data.onDrillDomain!(dom.domainKey);
                }}
                className="nodrag nopan py-1.5 px-2.5 rounded-lg bg-blue-600/25 hover:bg-blue-600/45 border border-blue-500/50 text-blue-200 hover:text-white text-xs font-semibold transition-colors"
                title={`Drill into ${dom.title}`}
              >
                Drill In →
              </button>
            )}
          </div>
        </div>

        <Handle
          type="target"
          position={isLR ? Position.Left : Position.Top}
          className="!w-3 !h-3 !bg-gray-400 !border-2 !border-gray-900"
        />
        <Handle
          type="source"
          position={isLR ? Position.Right : Position.Bottom}
          className="!w-3 !h-3 !bg-gray-400 !border-2 !border-gray-900"
        />
      </div>
    );
  }

  // Semantic Zoom Level-of-Detail (LOD):
  // - Macro (< 0.48): Large readable title + thick color bar + big count pill (no blurry micro-text)
  // - Standard (0.48 - 0.85): Clean summary card with region/subtype & cluster expand button
  // - Detail (>= 0.85): Full resource ID, governance badges, connection counts & inline actions
  const lod: 'macro' | 'standard' | 'detail' =
    zoom < 0.48 ? 'macro' : zoom < 0.85 ? 'standard' : 'detail';

  const borderClass = selected
    ? 'border-blue-400 ring-2 ring-blue-400/50'
    : hasError
    ? 'border-red-500/80'
    : hasWarning
    ? 'border-amber-500/70'
    : isCluster
    ? 'border-sky-500/60 border-dashed hover:border-sky-400'
    : 'border-gray-700/90 hover:border-gray-500';

  return (
    <div
      className={`
        w-[276px] rounded-xl shadow-xl overflow-hidden transition-opacity duration-200
        border ${borderClass}
        ${data.isDimmed ? 'opacity-25 grayscale' : 'opacity-100'}
        ${isCluster ? 'bg-gray-900/95' : 'bg-gray-800/95'}
      `}
      title={data.fullId}
    >
      <div className={`${lod === 'macro' ? 'h-2.5' : 'h-1.5'} w-full ${style.accentBar}`} />

      {lod === 'macro' ? (
        /* MACRO SEMANTIC ZOOM VIEW: High-contrast, large-text executive pill */
        <div className="px-4 py-4 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400 truncate">
              {style.typeLabel}
            </p>
            <p className="text-base font-extrabold text-white truncate mt-0.5">
              {data.label}
            </p>
          </div>
          {isCluster && data.clusterData ? (
            <span className="px-2.5 py-1 rounded-full bg-sky-500/20 text-sky-300 border border-sky-500/50 text-sm font-extrabold shrink-0">
              {data.clusterData.memberCount}
            </span>
          ) : hasWarning || hasError ? (
            <span
              className={`h-3.5 w-3.5 rounded-full shrink-0 ${
                hasError ? 'bg-red-500' : 'bg-amber-400'
              }`}
            />
          ) : null}
        </div>
      ) : (
        /* STANDARD & DETAIL SEMANTIC ZOOM VIEWS */
        <div className="p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className={`p-1.5 rounded-lg shrink-0 ${style.iconBg} ${style.iconColor}`}>
                {ICONS[data.type]}
              </div>
              <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider truncate">
                {style.typeLabel}
              </span>
            </div>
            {data.location && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-900/90 text-gray-300 border border-gray-700/80 shrink-0">
                {data.location}
              </span>
            )}
          </div>

          <p className="text-sm font-bold text-gray-100 truncate leading-snug" title={data.label}>
            {data.label}
          </p>

          {isCluster && data.clusterData ? (
            <div className="space-y-2">
              {data.clusterData.breakdown && (
                <p className="text-[11px] text-gray-300 truncate" title={data.clusterData.breakdown}>
                  {data.clusterData.breakdown}
                </p>
              )}
              {data.onToggleCluster && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    data.onToggleCluster!(data.clusterData!.clusterId);
                  }}
                  className="nodrag nopan w-full py-1 px-2 rounded-md bg-sky-600/25 hover:bg-sky-600/45 border border-sky-500/50 text-sky-200 text-[11px] font-semibold transition-colors"
                >
                  + Explode {data.clusterData.memberCount} Resources
                </button>
              )}
            </div>
          ) : (
            <>
              {lod === 'detail' ? (
                <div className="flex items-center justify-between gap-1.5">
                  <p className="text-[10px] text-gray-400 font-mono truncate bg-gray-900/70 px-1.5 py-0.5 rounded border border-gray-700/60 flex-1 min-w-0">
                    {data.fullId.split('/').pop()}
                  </p>
                  {data.subtype && (
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-gray-900 text-gray-300 border border-gray-700 shrink-0">
                      {data.subtype}
                    </span>
                  )}
                </div>
              ) : (
                data.subtype && (
                  <p className="text-[11px] text-gray-400 truncate">{data.subtype}</p>
                )
              )}

              {lod === 'detail' && data.badges && data.badges.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {data.badges.slice(0, 3).map((badge) => {
                    const isWarnBadge =
                      badge === 'Unprotected' ||
                      badge === 'Unresolved' ||
                      badge === 'External / Unresolved' ||
                      badge === 'Disabled';
                    const isShieldBadge =
                      badge === 'Model Armor' || badge === 'CMEK' || badge === 'ACTIVE' || badge === 'Active';
                    return (
                      <span
                        key={badge}
                        className={`text-[9px] font-semibold px-1.5 py-0.5 rounded border ${
                          isWarnBadge
                            ? 'bg-amber-950/70 text-amber-300 border-amber-700/60'
                            : isShieldBadge
                            ? 'bg-emerald-950/70 text-emerald-300 border-emerald-700/60'
                            : 'bg-gray-900/80 text-gray-300 border-gray-700'
                        }`}
                      >
                        {badge}
                      </span>
                    );
                  })}
                </div>
              )}

              {lod === 'detail' && (data.inCount !== undefined || data.outCount !== undefined) && (
                <div className="flex items-center justify-between pt-1 border-t border-gray-700/50 text-[10px] text-gray-400 font-mono">
                  <span>
                    ← {data.inCount ?? 0} in · {data.outCount ?? 0} out →
                  </span>
                  {data.type === 'Engine' && data.onFocusEngine && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        data.onFocusEngine!(data.fullId);
                      }}
                      className="nodrag nopan text-blue-400 hover:text-blue-200 font-sans font-semibold underline"
                    >
                      Focus App
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      <Handle
        type="target"
        position={isLR ? Position.Left : Position.Top}
        className="!w-2.5 !h-2.5 !bg-gray-500 !border-2 !border-gray-900"
      />
      <Handle
        type="source"
        position={isLR ? Position.Right : Position.Bottom}
        className="!w-2.5 !h-2.5 !bg-gray-500 !border-2 !border-gray-900"
      />
    </div>
  );
};

export default memo(CustomNode);
