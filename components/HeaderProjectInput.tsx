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

import React, { useState, useEffect, useRef } from 'react';
import * as api from '../services/apiService';
import { useProjectEnrollment } from '../context/ProjectEnrollmentContext';

interface HeaderProjectInputProps {
  projectId: string;
  projectNumber: string;
  onChange: (value: string) => void;
}

const HeaderProjectInput: React.FC<HeaderProjectInputProps> = ({ projectId, projectNumber, onChange }) => {
  const [inputValue, setInputValue] = useState(projectId || projectNumber);
  const [isLoading, setIsLoading] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showGatePopover, setShowGatePopover] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const { enrollment, isProbingEnrollment, isGoogleInternal, isTrustedTester, isGeminiAgentSaas, refreshEnrollment } = useProjectEnrollment();

  useEffect(() => {
    setInputValue(projectId || projectNumber);
  }, [projectId, projectNumber]);

  useEffect(() => {
    if (!showGatePopover) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
        setShowGatePopover(false);
      }
    };
    const handleKeyDownGlobal = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowGatePopover(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDownGlobal);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDownGlobal);
    };
  }, [showGatePopover]);

  const handleResolve = async () => {
    const trimmedValue = inputValue.trim();
    setError(null);
    if (!trimmedValue) {
      onChange('');
      setIsEditing(false);
      return;
    }

    if (/^\d+$/.test(trimmedValue)) {
      onChange(trimmedValue);
      setIsEditing(false);
      return;
    }

    setIsLoading(true);
    try {
      const projectNum = await api.getProjectNumber(trimmedValue);
      onChange(projectNum);
      setIsEditing(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to resolve Project ID');
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setInputValue(projectId || projectNumber);
      setError(null);
      setIsEditing(false);
    }
  };

  if (isEditing) {
    return (
      <form
        className="relative flex items-center space-x-2"
        onSubmit={(e) => {
          e.preventDefault();
          void handleResolve();
        }}
        onBlur={(e) => {
          const nextFocused = e.relatedTarget as Node | null;
          if (!e.currentTarget.contains(nextFocused) && !isLoading) {
            setInputValue(projectId || projectNumber);
            setIsEditing(false);
            setError(null);
          }
        }}
      >
        <input
          type="text"
          value={inputValue}
          onChange={(e) => {
            setInputValue(e.target.value);
            if (error) setError(null);
          }}
          onKeyDown={handleKeyDown}
          aria-label="Active GCP Project ID or Number"
          placeholder="Project ID or Number"
          className={`bg-gray-800 border ${error ? 'border-red-500 focus:ring-red-500/20' : 'border-gray-600 focus:border-blue-500 focus:ring-blue-500/20'} rounded-md px-2.5 py-1 text-xs sm:text-sm text-gray-100 focus:ring-2 outline-none w-44 sm:w-56 font-mono transition-colors`}
          autoFocus
        />
        <button
          type="submit"
          disabled={isLoading}
          className="text-xs bg-blue-600 hover:bg-blue-500 text-white font-semibold px-2.5 py-1 rounded-md transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:opacity-50"
        >
          {isLoading ? '...' : 'Set'}
        </button>
        {error && (
          <div role="alert" className="absolute top-full left-0 mt-1 bg-red-950/95 border border-red-800 text-red-200 text-xs px-2.5 py-1.5 rounded-lg shadow-lg z-50 font-medium animate-fade-in whitespace-nowrap">
            {error}
          </div>
        )}
      </form>
    );
  }

  const tierLabel = isProbingEnrollment
    ? 'Checking Gates...'
    : isGeminiAgentSaas
      ? 'GA SaaS'
      : isGoogleInternal
        ? 'Google Internal'
        : isTrustedTester
          ? 'Trusted Tester'
          : 'Customer Tier';

  const tierBadgeClasses = isProbingEnrollment
    ? 'bg-gray-800 text-gray-400 border-gray-700'
    : isGeminiAgentSaas
      ? 'bg-emerald-950/60 text-emerald-300 border-emerald-700/70 hover:bg-emerald-900/60'
      : isGoogleInternal
        ? 'bg-purple-900/40 text-purple-300 border-purple-700/70 hover:bg-purple-900/60'
        : isTrustedTester
          ? 'bg-blue-900/40 text-blue-300 border-blue-700/70 hover:bg-blue-900/60'
          : 'bg-gray-800/80 text-gray-300 border-gray-700 hover:bg-gray-700';

  return (
    <div className="relative flex items-center gap-2 min-w-0" ref={popoverRef}>
      <button
        type="button"
        className="flex items-center space-x-1.5 group cursor-pointer text-left bg-gray-900/70 hover:bg-gray-800 border border-gray-700/80 hover:border-gray-600 px-2.5 py-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg min-w-0 transition-colors"
        onClick={() => setIsEditing(true)}
        aria-label={`Active project: ${projectId || 'Not Set'}. Click to change.`}
      >
        <span className="text-[11px] font-medium text-gray-400 group-hover:text-gray-300 hidden sm:inline shrink-0">Project:</span>
        <div className="flex items-baseline gap-1.5 min-w-0" title={projectId && projectNumber ? `${projectId} (${projectNumber}) — Click to switch` : 'Click to set project'}>
          <span className="text-xs font-semibold text-white group-hover:text-blue-300 font-mono truncate max-w-[140px] sm:max-w-[220px] xl:max-w-[280px]">{projectId || 'Not Set'}</span>
          {projectNumber && projectId && projectNumber !== projectId && (
            <span className="text-[11px] text-gray-400 font-mono hidden 2xl:inline shrink-0">({projectNumber})</span>
          )}
        </div>
        <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 text-gray-400 group-hover:text-blue-300 shrink-0" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.38-8.379-2.83-2.828z" />
        </svg>
      </button>

      {(projectId || projectNumber) && (
        <button
          type="button"
          onClick={() => setShowGatePopover((prev) => !prev)}
          aria-expanded={showGatePopover}
          title="View Project Visibility & Allowlist Feature Gates"
          className={`hidden xl:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold border transition-colors shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${tierBadgeClasses}`}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${isGeminiAgentSaas ? 'bg-emerald-400' : isGoogleInternal ? 'bg-purple-400' : isTrustedTester ? 'bg-blue-400' : 'bg-gray-400'}`} />
          <span>{tierLabel}</span>
        </button>
      )}

      {showGatePopover && enrollment && (
        <div className="absolute top-full left-0 mt-2 w-80 sm:w-96 bg-gray-900 border border-gray-700 rounded-xl shadow-2xl p-3.5 z-50 space-y-2.5 text-xs">
          <div className="flex items-center justify-between border-b border-gray-800 pb-2">
            <div>
              <h4 className="font-bold text-white text-xs">Project Feature Gates</h4>
              <p className="text-[10px] text-gray-400 font-mono">{enrollment.projectId}</p>
            </div>
            <button
              type="button"
              onClick={() => void refreshEnrollment()}
              disabled={isProbingEnrollment}
              className="text-[10px] px-2 py-1 bg-gray-800 hover:bg-gray-700 text-blue-300 rounded border border-gray-700 transition-colors disabled:opacity-50"
            >
              {isProbingEnrollment ? 'Probing...' : 'Re-check'}
            </button>
          </div>
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {enrollment.categories.map((cat) => (
              <div
                key={cat.id}
                className={`p-2 rounded border ${
                  cat.enrolled
                    ? 'bg-green-950/20 border-green-900/50'
                    : 'bg-gray-950/60 border-gray-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-gray-200 text-[11px]">{cat.label}</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                      cat.enrolled
                        ? 'bg-green-900/50 text-green-300'
                        : 'bg-gray-800 text-gray-400'
                    }`}
                  >
                    {cat.enrolled ? 'Shown' : 'Hidden'}
                  </span>
                </div>
                <p className="text-[10px] text-gray-400 mt-1">{cat.reason}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default HeaderProjectInput;

