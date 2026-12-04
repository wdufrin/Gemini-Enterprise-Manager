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

import React, { useState, useMemo } from 'react';
import CollapsibleSection from './CollapsibleSection';
import InfoTooltip from '../../InfoTooltip';
import { FeatureDefinition, FEATURE_CATEGORIES, FEATURE_VISIBILITY_FILTERS, FeatureVisibilityFilter } from './featuresCatalog';
import { useProjectEnrollment } from '../../../context/ProjectEnrollmentContext';

interface FeatureManagementSectionProps {
    features: Record<string, boolean>;
    onFeatureChange: (featureKey: string) => void;
    onAddCustomFeature: (featureKey: string) => void;
    onRemoveCustomFeature?: (featureKey: string) => void;
    onRemoveFeature?: (featureKey: string) => void;
    onRestoreFeature?: (featureKey: string) => void;
    onRemoveAllRestrictedFeatures?: () => void;
    onRestoreAllRestrictedFeatures?: () => void;
    configuredFeatureKeys?: ReadonlySet<string>;
    configuredFeatureRawKeys?: Record<string, string[]>;
    removedFeatureKeys?: ReadonlySet<string>;
    allDynamicFeatures: FeatureDefinition[];
    isDataStoreAclSupported?: boolean | null;
    isSobiLocked?: boolean;
    googleInternalEnrollment?: boolean | null;
    trustedTesterEnrollment?: boolean | null;
}

const EMPTY_KEY_SET: ReadonlySet<string> = new Set();

export const FeatureManagementSection: React.FC<FeatureManagementSectionProps> = ({
    features,
    onFeatureChange,
    onAddCustomFeature,
    onRemoveCustomFeature,
    onRemoveFeature,
    onRestoreFeature,
    onRemoveAllRestrictedFeatures,
    onRestoreAllRestrictedFeatures,
    configuredFeatureKeys = EMPTY_KEY_SET,
    configuredFeatureRawKeys,
    removedFeatureKeys = EMPTY_KEY_SET,
    allDynamicFeatures,
    isDataStoreAclSupported,
    isSobiLocked = false,
    googleInternalEnrollment,
    trustedTesterEnrollment,
}) => {
    const {
        enrollment: ctxEnrollment,
        isGoogleInternal: ctxIsGoogleInternal,
        isTrustedTester: ctxIsTrustedTester,
    } = useProjectEnrollment();
    const allowInternalFeatures =
        googleInternalEnrollment !== undefined
            ? googleInternalEnrollment === true
            : Boolean(ctxEnrollment?.googleInternal || ctxIsGoogleInternal);
    const allowPreviewFeatures =
        allowInternalFeatures ||
        (trustedTesterEnrollment !== undefined
            ? trustedTesterEnrollment === true
            : Boolean(ctxEnrollment?.trustedTester || ctxIsTrustedTester));

    const isFeatureRestricted = React.useCallback(
        (f: FeatureDefinition): boolean => {
            if (f.isCustom) return false;
            if (f.visibility === 'INTERNAL') return !allowInternalFeatures;
            if (f.visibility === 'PREVIEW') return !allowPreviewFeatures;
            return false;
        },
        [allowInternalFeatures, allowPreviewFeatures],
    );

    const [featureSearchQuery, setFeatureSearchQuery] = useState('');
    const [featureCategory, setFeatureCategory] = useState<string>('All');
    const [visibilityFilter, setVisibilityFilter] = useState<FeatureVisibilityFilter>('All');
    const [showOnlyRestricted, setShowOnlyRestricted] = useState(false);
    const [customFeatureInput, setCustomFeatureInput] = useState('');

    const restrictedConfiguredFeatures = useMemo(() => {
        return allDynamicFeatures.filter(
            f => isFeatureRestricted(f) && configuredFeatureKeys.has(f.key),
        );
    }, [allDynamicFeatures, isFeatureRestricted, configuredFeatureKeys]);

    const restrictedConfiguredKeySet = useMemo(
        () => new Set(restrictedConfiguredFeatures.map(f => f.key)),
        [restrictedConfiguredFeatures],
    );

    const removableRestrictedFeatures = useMemo(
        () => restrictedConfiguredFeatures.filter(f => !(f.key === 'sobi' && isSobiLocked)),
        [restrictedConfiguredFeatures, isSobiLocked],
    );

    const stagedRestrictedRemovalCount = useMemo(
        () => removableRestrictedFeatures.filter(f => removedFeatureKeys.has(f.key)).length,
        [removableRestrictedFeatures, removedFeatureKeys],
    );

    const visibleFeatureDefs = useMemo(() => {
        return allDynamicFeatures.filter(
            f => !isFeatureRestricted(f) || configuredFeatureKeys.has(f.key),
        );
    }, [allDynamicFeatures, isFeatureRestricted, configuredFeatureKeys]);

    const availableVisibilityFilters = useMemo<readonly FeatureVisibilityFilter[]>(() => {
        if (allowInternalFeatures) return FEATURE_VISIBILITY_FILTERS;
        if (allowPreviewFeatures) {
            return FEATURE_VISIBILITY_FILTERS.filter(
                tier => tier !== 'Internal / Unlaunched' && tier !== 'Customer (GA & Preview)',
            );
        }
        return FEATURE_VISIBILITY_FILTERS.filter(
            tier =>
                tier !== 'Internal / Unlaunched' &&
                tier !== 'Preview / Allowlist' &&
                tier !== 'Customer (GA & Preview)',
        );
    }, [allowInternalFeatures, allowPreviewFeatures]);

    const effectiveVisibilityFilter: FeatureVisibilityFilter = availableVisibilityFilters.includes(visibilityFilter)
        ? visibilityFilter
        : 'All';

    const featureNameByKey = useMemo(() => {
        const map = new Map<string, string>();
        visibleFeatureDefs.forEach(f => map.set(f.key, f.displayName));
        return map;
    }, [visibleFeatureDefs]);

    const activeFeatureCount = useMemo(() => {
        return visibleFeatureDefs.filter(f => features[f.key] === true && !removedFeatureKeys.has(f.key)).length;
    }, [visibleFeatureDefs, features, removedFeatureKeys]);

    const effectiveShowOnlyRestricted = showOnlyRestricted && restrictedConfiguredFeatures.length > 0;

    const filteredFeatureDefs = useMemo(() => {
        return visibleFeatureDefs.filter(f => {
            if (effectiveShowOnlyRestricted && !restrictedConfiguredKeySet.has(f.key)) {
                return false;
            }
            const matchesCategory = featureCategory === 'All' || f.category === featureCategory;
            const matchesVisibility =
                effectiveVisibilityFilter === 'All' ||
                (effectiveVisibilityFilter === 'Customer (GA & Preview)' && (f.visibility === 'GA' || f.visibility === 'PREVIEW')) ||
                (effectiveVisibilityFilter === 'Customer GA Only' && f.visibility === 'GA') ||
                (effectiveVisibilityFilter === 'Preview / Allowlist' && f.visibility === 'PREVIEW') ||
                (effectiveVisibilityFilter === 'Internal / Unlaunched' && f.visibility === 'INTERNAL');
            const rawKeys = configuredFeatureRawKeys?.[f.key] || [];
            const query = featureSearchQuery.trim().toLowerCase();
            const matchesSearch = !query ||
                f.displayName.toLowerCase().includes(query) ||
                f.key.toLowerCase().includes(query) ||
                rawKeys.some(rk => rk.toLowerCase().includes(query)) ||
                f.description.toLowerCase().includes(query);
            return matchesCategory && matchesVisibility && matchesSearch;
        });
    }, [
        visibleFeatureDefs,
        effectiveShowOnlyRestricted,
        restrictedConfiguredKeySet,
        featureCategory,
        effectiveVisibilityFilter,
        configuredFeatureRawKeys,
        featureSearchQuery,
    ]);

    const handleAddCustom = () => {
        const key = customFeatureInput.trim();
        if (key) {
            onAddCustomFeature(key);
            setCustomFeatureInput('');
            setFeatureCategory('All');
            setVisibilityFilter('All');
            setShowOnlyRestricted(false);
            setFeatureSearchQuery('');
        }
    };

    const sectionBadge = restrictedConfiguredFeatures.length > 0 ? (
        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-950/80 text-amber-300 border border-amber-700/70">
            {restrictedConfiguredFeatures.length} restricted set on engine
        </span>
    ) : undefined;

    return (
        <CollapsibleSection title="Feature Management" badge={sectionBadge}>
            <div className="space-y-4 p-4 bg-gray-900/40 rounded-md border border-gray-700/80">
                {restrictedConfiguredFeatures.length > 0 && (
                    <div
                        role="status"
                        className="p-3 rounded-lg bg-amber-950/40 border border-amber-700/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                        <div className="space-y-1">
                            <p className="text-xs font-bold text-amber-300">
                                {restrictedConfiguredFeatures.length} restricted / allowlisted feature{' '}
                                {restrictedConfiguredFeatures.length === 1 ? 'setting is' : 'settings are'} currently set on this engine
                            </p>
                            <p className="text-[11px] text-amber-200/80">
                                These flags require internal or EAP / allowlist enrollment and are normally hidden. Because they are already present in{' '}
                                <code className="font-mono">engine.features</code>, you can <span className="font-semibold">uncheck</span> or{' '}
                                <span className="font-semibold">remove</span> them below (re-enabling is disabled), then click{' '}
                                <span className="font-semibold">Save Engine Changes</span>.
                                {stagedRestrictedRemovalCount > 0 && (
                                    <span className="ml-1 font-semibold text-red-300">
                                        ({stagedRestrictedRemovalCount} staged for removal)
                                    </span>
                                )}
                            </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                            <button
                                type="button"
                                onClick={() => {
                                    setShowOnlyRestricted(prev => !prev);
                                    setFeatureCategory('All');
                                    setVisibilityFilter('All');
                                }}
                                className={`px-2.5 py-1 text-xs font-semibold rounded border transition-colors ${
                                    effectiveShowOnlyRestricted
                                        ? 'bg-amber-600 text-white border-amber-500'
                                        : 'bg-gray-900 text-amber-300 border-amber-700/70 hover:bg-amber-950/80'
                                }`}
                            >
                                {effectiveShowOnlyRestricted
                                    ? 'Show All Features'
                                    : `Show Only Restricted (${restrictedConfiguredFeatures.length})`}
                            </button>
                            {removableRestrictedFeatures.length > 0 &&
                                (stagedRestrictedRemovalCount === removableRestrictedFeatures.length && onRestoreAllRestrictedFeatures ? (
                                    <button
                                        type="button"
                                        onClick={onRestoreAllRestrictedFeatures}
                                        className="px-2.5 py-1 text-xs font-semibold rounded bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-600 transition-colors"
                                    >
                                        Undo All Removals
                                    </button>
                                ) : onRemoveAllRestrictedFeatures ? (
                                    <button
                                        type="button"
                                        onClick={onRemoveAllRestrictedFeatures}
                                        className="px-2.5 py-1 text-xs font-semibold rounded bg-red-900/70 hover:bg-red-800 text-red-100 border border-red-700/80 transition-colors"
                                    >
                                        Remove All Restricted ({removableRestrictedFeatures.length})
                                    </button>
                                ) : null)}
                        </div>
                    </div>
                )}

                {/* Summary & Visibility Filter Header */}
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 pb-3 border-b border-gray-700/60">
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-blue-900/60 text-blue-300 border border-blue-700">
                            {activeFeatureCount} of {visibleFeatureDefs.length} Features Active
                        </span>
                        {isDataStoreAclSupported && (
                            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-green-900/60 text-green-300 border border-green-700 flex items-center gap-1">
                                <span>🟢</span> DataStore-Level Direct ACLs: Active
                            </span>
                        )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                        {availableVisibilityFilters.map(tier => (
                            <button
                                key={tier}
                                type="button"
                                onClick={() => setVisibilityFilter(tier)}
                                className={`px-2 py-0.5 text-[11px] font-medium rounded border transition-colors ${
                                    effectiveVisibilityFilter === tier
                                        ? 'bg-indigo-600/80 text-white border-indigo-500'
                                        : 'bg-gray-900 text-gray-400 border-gray-800 hover:text-gray-200 hover:border-gray-700'
                                }`}
                            >
                                {tier}
                            </button>
                        ))}
                    </div>
                </div>

                {/* Category Filter Pills & Search */}
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                    <div className="flex flex-wrap gap-1.5">
                        {FEATURE_CATEGORIES.map(cat => (
                            <button
                                key={cat}
                                type="button"
                                onClick={() => setFeatureCategory(cat)}
                                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                                    featureCategory === cat
                                        ? 'bg-blue-600 text-white shadow-sm'
                                        : 'bg-gray-800 text-gray-400 hover:text-gray-200 hover:bg-gray-700'
                                }`}
                            >
                                {cat}
                            </button>
                        ))}
                    </div>

                    <div className="w-full sm:w-60">
                        <input
                            type="text"
                            placeholder="Search features or flags..."
                            value={featureSearchQuery}
                            onChange={(e) => setFeatureSearchQuery(e.target.value)}
                            className="w-full bg-gray-950 border border-gray-700 rounded-md px-3 py-1.5 text-xs text-white placeholder-gray-500 focus:ring-1 focus:ring-blue-500 outline-none"
                        />
                    </div>
                </div>

                {/* Feature Cards Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
                    {filteredFeatureDefs.map(feature => {
                        const isParentDisabled = Boolean(feature.parentKey && !features[feature.parentKey]);
                        const isLockedOn = feature.key === 'sobi' && isSobiLocked;
                        const isRestrictedOnEngine = restrictedConfiguredKeySet.has(feature.key);
                        const isStagedForRemoval = removedFeatureKeys.has(feature.key) && !isLockedOn;
                        const isChecked = !isStagedForRemoval && Boolean(features[feature.key]);
                        const isUncheckOnlyDisabled = isRestrictedOnEngine && !isChecked;
                        const isCheckboxDisabled = isLockedOn || isStagedForRemoval || isUncheckOnlyDisabled;
                        const rawKeys = configuredFeatureRawKeys?.[feature.key] || [];
                        const extraRawKeys = rawKeys.filter(k => k !== feature.key);
                        const tooltipParts = [feature.description];
                        if (feature.visibilityNote) tooltipParts.push(feature.visibilityNote);
                        if (feature.warning) tooltipParts.push(feature.warning);
                        const tooltipText = tooltipParts.join(' — ');

                        return (
                            <label
                                key={feature.key}
                                className={`flex items-start space-x-2.5 p-3 rounded-lg border transition-all ${
                                    isStagedForRemoval
                                        ? 'bg-red-950/25 border-red-700/60 opacity-80 cursor-default'
                                        : isLockedOn
                                        ? 'bg-gray-800/70 border-amber-600/40 cursor-not-allowed'
                                        : isRestrictedOnEngine
                                        ? `bg-amber-950/20 border-amber-600/60 shadow-sm ${isUncheckOnlyDisabled ? 'cursor-default' : 'cursor-pointer'}`
                                        : isParentDisabled
                                        ? 'bg-gray-900/40 border-gray-800/80 opacity-65 cursor-pointer'
                                        : features[feature.key]
                                        ? 'bg-gray-800/90 border-blue-600/40 shadow-sm cursor-pointer'
                                        : 'bg-gray-900/60 border-gray-800 hover:border-gray-700 cursor-pointer'
                                }`}
                            >
                                <input
                                    type="checkbox"
                                    checked={isChecked}
                                    disabled={isCheckboxDisabled}
                                    title={
                                        isUncheckOnlyDisabled
                                            ? 'Restricted feature: cannot be enabled for this project. Use Remove to unset it from engine.features.'
                                            : undefined
                                    }
                                    onChange={() => onFeatureChange(feature.key)}
                                    className="h-4 w-4 bg-gray-700 border-gray-600 rounded text-blue-600 focus:ring-blue-500 flex-shrink-0 mt-0.5 disabled:opacity-60"
                                />
                                <div className="flex-grow min-w-0">
                                    <div className="flex items-center justify-between gap-1">
                                        <span className={`text-xs font-bold truncate ${isStagedForRemoval ? 'text-gray-400 line-through' : 'text-gray-200'}`}>
                                            {feature.displayName}
                                        </span>
                                        <div className="flex items-center gap-1 flex-shrink-0">
                                            <InfoTooltip text={tooltipText} />
                                            {feature.isCustom && onRemoveCustomFeature && (
                                                <button
                                                    type="button"
                                                    title={`Remove custom flag ${feature.key}`}
                                                    onClick={(e) => {
                                                        e.preventDefault();
                                                        e.stopPropagation();
                                                        onRemoveCustomFeature(feature.key);
                                                    }}
                                                    className="text-gray-500 hover:text-red-400 p-0.5 rounded transition-colors"
                                                >
                                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                                    </svg>
                                                </button>
                                            )}
                                            {!feature.isCustom && isRestrictedOnEngine && !isLockedOn && (
                                                isStagedForRemoval && onRestoreFeature ? (
                                                    <button
                                                        type="button"
                                                        aria-label={`Undo removal of ${feature.displayName}`}
                                                        onClick={(e) => {
                                                            e.preventDefault();
                                                            e.stopPropagation();
                                                            onRestoreFeature(feature.key);
                                                        }}
                                                        className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-600 transition-colors"
                                                    >
                                                        Undo
                                                    </button>
                                                ) : onRemoveFeature ? (
                                                    <button
                                                        type="button"
                                                        aria-label={`Remove ${feature.displayName}`}
                                                        title={`Remove ${rawKeys.length > 0 ? rawKeys.join(', ') : feature.key} from engine.features on Save`}
                                                        onClick={(e) => {
                                                            e.preventDefault();
                                                            e.stopPropagation();
                                                            onRemoveFeature(feature.key);
                                                        }}
                                                        className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-red-950/70 hover:bg-red-900 text-red-200 border border-red-700/70 transition-colors"
                                                    >
                                                        Remove
                                                    </button>
                                                ) : null
                                            )}
                                        </div>
                                    </div>
                                    <span className="text-[10px] text-gray-500 font-mono block truncate mt-0.5">
                                        {extraRawKeys.length > 0 ? `${feature.key} (${extraRawKeys.join(', ')})` : feature.key}
                                    </span>
                                    <div className="flex flex-wrap items-center gap-1 mt-1">
                                        <span className="inline-block text-[9px] px-1.5 py-0.2 bg-gray-950/80 text-gray-400 rounded">
                                            {feature.category}
                                        </span>
                                        {feature.visibility === 'GA' && (
                                            <span className="inline-block text-[9px] px-1.5 py-0.2 bg-emerald-950/70 text-emerald-400 border border-emerald-800/50 rounded">
                                                GA
                                            </span>
                                        )}
                                        {feature.visibility === 'PREVIEW' && (
                                            <span
                                                title={feature.visibilityNote}
                                                className="inline-block text-[9px] px-1.5 py-0.2 bg-purple-950/70 text-purple-300 border border-purple-800/50 rounded"
                                            >
                                                Preview / Allowlist
                                            </span>
                                        )}
                                        {feature.visibility === 'INTERNAL' && (
                                            <span
                                                title={feature.visibilityNote}
                                                className="inline-block text-[9px] px-1.5 py-0.2 bg-rose-950/70 text-rose-300 border border-rose-800/50 rounded"
                                            >
                                                Internal / Unlaunched
                                            </span>
                                        )}
                                        {isStagedForRemoval && (
                                            <span className="inline-block text-[9px] px-1.5 py-0.2 bg-red-950/80 text-red-300 border border-red-700/70 rounded font-semibold">
                                                Will Remove on Save
                                            </span>
                                        )}
                                        {!isStagedForRemoval && isRestrictedOnEngine && (
                                            <span
                                                title="This restricted flag is currently present in engine.features. You can only uncheck or remove it on this project."
                                                className="inline-block text-[9px] px-1.5 py-0.2 bg-amber-950/80 text-amber-300 border border-amber-700/70 rounded font-semibold"
                                            >
                                                Set on Engine (Uncheck / Remove Only)
                                            </span>
                                        )}
                                        {isLockedOn && (
                                            <span className="inline-block text-[9px] px-1.5 py-0.2 bg-amber-900/50 text-amber-300 border border-amber-700/60 rounded font-semibold">
                                                Locked (Irreversible)
                                            </span>
                                        )}
                                        {!isLockedOn && feature.warning && (
                                            <span
                                                title={feature.warning}
                                                className="inline-block text-[9px] px-1.5 py-0.2 bg-amber-950/70 text-amber-400 border border-amber-800/50 rounded"
                                            >
                                                {feature.key === 'sobi' ? 'One-Way Lock' : 'Caution'}
                                            </span>
                                        )}
                                        {isParentDisabled && feature.parentKey && (
                                            <span className="inline-block text-[9px] px-1.5 py-0.2 bg-yellow-950/60 text-yellow-400 border border-yellow-800/50 rounded">
                                                Requires {featureNameByKey.get(feature.parentKey) || feature.parentKey}
                                            </span>
                                        )}
                                    </div>
                                </div>
                            </label>
                        );
                    })}
                </div>

                {/* Custom Feature Key Injector */}
                <div className="pt-3 border-t border-gray-800 flex flex-col sm:flex-row items-center gap-2">
                    <span className="text-xs text-gray-400 whitespace-nowrap">+ Add Custom Feature Key:</span>
                    <input
                        type="text"
                        placeholder="e.g., custom-preview-flag"
                        value={customFeatureInput}
                        onChange={(e) => setCustomFeatureInput(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddCustom();
                            }
                        }}
                        className="flex-1 bg-gray-950 border border-gray-700 rounded px-2.5 py-1 text-xs text-white font-mono placeholder-gray-600 focus:ring-1 focus:ring-blue-500 outline-none"
                    />
                    <button
                        type="button"
                        disabled={!customFeatureInput.trim()}
                        onClick={handleAddCustom}
                        className="px-3 py-1 bg-purple-600 hover:bg-purple-500 disabled:bg-gray-800 disabled:text-gray-600 text-white text-xs font-semibold rounded transition-colors"
                    >
                        Add Flag
                    </button>
                </div>
            </div>
        </CollapsibleSection>
    );
};

export default FeatureManagementSection;
