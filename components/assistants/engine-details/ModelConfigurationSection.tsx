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
import { EnterpriseModel } from './modelsCatalog';
import { isModelSupportedInRegion } from '../../../utils/locations';
import { useProjectEnrollment } from '../../../context/ProjectEnrollmentContext';

interface ModelConfigurationSectionProps {
    modelConfigs: Record<string, boolean>;
    onModelChange: (modelId: string) => void;
    onAddCustomModel: (modelId: string) => void;
    onRemoveModel?: (modelId: string) => void;
    onRestoreModel?: (modelId: string) => void;
    onRemoveAllRestrictedModels?: () => void;
    onRestoreAllRestrictedModels?: () => void;
    configuredModelKeys?: ReadonlySet<string>;
    removedModelKeys?: ReadonlySet<string>;
    dynamicModels: EnterpriseModel[];
    legacyModels: EnterpriseModel[];
    showLegacyModels: boolean;
    onToggleShowLegacyModels: () => void;
    appLocation?: string;
    googleInternalEnrollment?: boolean | null;
    trustedTesterEnrollment?: boolean | null;
    isCanvasEnabled?: boolean;
}

export const hasEnabledGemini3TextModel = (
    modelConfigs: Record<string, boolean>,
    removedModelKeys: ReadonlySet<string> = new Set(),
): boolean =>
    Object.entries(modelConfigs).some(
        ([id, enabled]) =>
            enabled && !removedModelKeys.has(id) && /^gemini-3(?:\.\d+)?-/.test(id) && !/image/i.test(id),
    );

const EMPTY_MODEL_KEY_SET: ReadonlySet<string> = new Set();
const MODEL_CATEGORIES = ['All', 'Pro / Reasoning', 'Flash / Speed', 'Vision & Image', 'Partner (3P)', 'Preview Models'];

export const ModelConfigurationSection: React.FC<ModelConfigurationSectionProps> = ({
    modelConfigs,
    onModelChange,
    onAddCustomModel,
    onRemoveModel,
    onRestoreModel,
    onRemoveAllRestrictedModels,
    onRestoreAllRestrictedModels,
    configuredModelKeys = EMPTY_MODEL_KEY_SET,
    removedModelKeys = EMPTY_MODEL_KEY_SET,
    dynamicModels,
    legacyModels,
    showLegacyModels,
    onToggleShowLegacyModels,
    appLocation = 'global',
    googleInternalEnrollment,
    trustedTesterEnrollment,
    isCanvasEnabled = false,
}) => {
    const {
        enrollment: ctxEnrollment,
        isGoogleInternal: ctxIsGoogleInternal,
        isTrustedTester: ctxIsTrustedTester,
    } = useProjectEnrollment();
    const allowInternalModels =
        googleInternalEnrollment !== undefined
            ? googleInternalEnrollment === true
            : Boolean(ctxEnrollment?.googleInternal || ctxIsGoogleInternal);
    const allowPreviewModels =
        allowInternalModels ||
        (trustedTesterEnrollment !== undefined
            ? trustedTesterEnrollment === true
            : Boolean(ctxEnrollment?.trustedTester || ctxIsTrustedTester));

    const isModelRestricted = React.useCallback(
        (m: EnterpriseModel): boolean => {
            const eff = m.visibility ?? (m.isPreview ? 'PREVIEW' : 'GA');
            if (eff === 'INTERNAL') return !allowInternalModels;
            if (eff === 'PREVIEW') return !allowPreviewModels;
            return false;
        },
        [allowInternalModels, allowPreviewModels],
    );

    const [modelSearchQuery, setModelSearchQuery] = useState('');
    const [modelCategory, setModelCategory] = useState('All');
    const [showOnlyRestricted, setShowOnlyRestricted] = useState(false);
    const [customModelInput, setCustomModelInput] = useState('');

    const restrictedConfiguredModels = useMemo(() => {
        return dynamicModels.filter(m => isModelRestricted(m) && configuredModelKeys.has(m.id));
    }, [dynamicModels, isModelRestricted, configuredModelKeys]);

    const restrictedConfiguredIdSet = useMemo(
        () => new Set(restrictedConfiguredModels.map(m => m.id)),
        [restrictedConfiguredModels],
    );

    const stagedRestrictedRemovalCount = useMemo(
        () => restrictedConfiguredModels.filter(m => removedModelKeys.has(m.id)).length,
        [restrictedConfiguredModels, removedModelKeys],
    );

    const visibleDynamicModels = useMemo(() => {
        return dynamicModels.filter(m => !isModelRestricted(m) || configuredModelKeys.has(m.id));
    }, [dynamicModels, isModelRestricted, configuredModelKeys]);

    const availableModelCategories = useMemo(() => {
        const hasVisiblePreview = visibleDynamicModels.some(m => m.isPreview || m.visibility === 'PREVIEW');
        if (allowPreviewModels || hasVisiblePreview) return MODEL_CATEGORIES;
        return MODEL_CATEGORIES.filter(cat => cat !== 'Preview Models');
    }, [allowPreviewModels, visibleDynamicModels]);

    const effectiveModelCategory = availableModelCategories.includes(modelCategory) ? modelCategory : 'All';

    const activeModelCount = useMemo(() => {
        return visibleDynamicModels.filter(m => modelConfigs[m.id] === true && !removedModelKeys.has(m.id)).length;
    }, [visibleDynamicModels, modelConfigs, removedModelKeys]);

    const effectiveShowOnlyRestricted = showOnlyRestricted && restrictedConfiguredModels.length > 0;

    const filteredModels = useMemo(() => {
        return visibleDynamicModels.filter(m => {
            if (effectiveShowOnlyRestricted && !restrictedConfiguredIdSet.has(m.id)) {
                return false;
            }
            const matchesCategory =
                effectiveModelCategory === 'All' ||
                (effectiveModelCategory === 'Preview Models' && (m.isPreview || m.visibility === 'PREVIEW')) ||
                (effectiveModelCategory === 'Partner (3P)' && Boolean(m.isPartner)) ||
                m.category === effectiveModelCategory;
            const matchesSearch = !modelSearchQuery.trim() ||
                m.displayName.toLowerCase().includes(modelSearchQuery.toLowerCase()) ||
                m.id.toLowerCase().includes(modelSearchQuery.toLowerCase()) ||
                m.description.toLowerCase().includes(modelSearchQuery.toLowerCase());
            return matchesCategory && matchesSearch;
        });
    }, [visibleDynamicModels, effectiveShowOnlyRestricted, restrictedConfiguredIdSet, effectiveModelCategory, modelSearchQuery]);

    const handleAddCustom = () => {
        const id = customModelInput.trim();
        if (id) {
            onAddCustomModel(id);
            setCustomModelInput('');
            setModelCategory('All');
            setShowOnlyRestricted(false);
            setModelSearchQuery('');
        }
    };

    const sectionBadge = restrictedConfiguredModels.length > 0 ? (
        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-950/80 text-amber-300 border border-amber-700/70">
            {restrictedConfiguredModels.length} restricted set on engine
        </span>
    ) : undefined;

    const showCanvasModelWarning = useMemo(
        () => Boolean(isCanvasEnabled) && !hasEnabledGemini3TextModel(modelConfigs, removedModelKeys),
        [isCanvasEnabled, modelConfigs, removedModelKeys],
    );

    const suggestedGemini3Model = useMemo(() => {
        const candidates = dynamicModels.filter(
            (m) => /^gemini-3(?:\.\d+)?-/.test(m.id) && !/image/i.test(m.id) && !isModelRestricted(m),
        );
        return (
            candidates.find((m) => m.id === 'gemini-3.8-flash') ||
            candidates.find((m) => m.id === 'gemini-3-flash') ||
            candidates[0] ||
            null
        );
    }, [dynamicModels, isModelRestricted]);

    return (
        <CollapsibleSection title="Model Configuration" badge={sectionBadge}>
            <div className="space-y-4 p-4 bg-gray-900/40 rounded-md border border-gray-700/80">
                {showCanvasModelWarning && (
                    <div
                        role="alert"
                        className="p-3 rounded-lg bg-amber-950/40 border border-amber-700/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                        <div className="space-y-1">
                            <p className="text-xs font-bold text-amber-300">
                                Canvas requires at least one Gemini 3.x text model
                            </p>
                            <p className="text-[11px] text-amber-200/85">
                                <span className="font-semibold">Canvas Side-by-Side Editor</span> is enabled, but no
                                Gemini 3.x text model (e.g. <code className="font-mono">gemini-3.8-flash</code> or{' '}
                                <code className="font-mono">gemini-3-flash</code>) is selected. Disabling all Gemini 3.x
                                text models omits <code className="font-mono">canvas_agent</code> from the orchestrator
                                and causes Canvas document creation to fail.
                            </p>
                        </div>
                        {suggestedGemini3Model && (
                            <button
                                type="button"
                                onClick={() => onModelChange(suggestedGemini3Model.id)}
                                className="px-3 py-1.5 text-xs font-bold rounded bg-amber-600 hover:bg-amber-500 text-white shrink-0 transition-colors"
                            >
                                Enable {suggestedGemini3Model.id}
                            </button>
                        )}
                    </div>
                )}
                {restrictedConfiguredModels.length > 0 && (
                    <div
                        role="status"
                        className="p-3 rounded-lg bg-amber-950/40 border border-amber-700/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                        <div className="space-y-1">
                            <p className="text-xs font-bold text-amber-300">
                                {restrictedConfiguredModels.length} restricted / allowlisted model{' '}
                                {restrictedConfiguredModels.length === 1 ? 'override is' : 'overrides are'} currently set on this engine
                            </p>
                            <p className="text-[11px] text-amber-200/80">
                                These models require internal or EAP / allowlist enrollment and are normally hidden. Because they are already present in{' '}
                                <code className="font-mono">engine.modelConfigs</code>, you can <span className="font-semibold">uncheck</span> or{' '}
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
                                    setModelCategory('All');
                                }}
                                className={`px-2.5 py-1 text-xs font-semibold rounded border transition-colors ${
                                    effectiveShowOnlyRestricted
                                        ? 'bg-amber-600 text-white border-amber-500'
                                        : 'bg-gray-900 text-amber-300 border-amber-700/70 hover:bg-amber-950/80'
                                }`}
                            >
                                {effectiveShowOnlyRestricted
                                    ? 'Show All Models'
                                    : `Show Only Restricted (${restrictedConfiguredModels.length})`}
                            </button>
                            {stagedRestrictedRemovalCount === restrictedConfiguredModels.length && onRestoreAllRestrictedModels ? (
                                <button
                                    type="button"
                                    onClick={onRestoreAllRestrictedModels}
                                    className="px-2.5 py-1 text-xs font-semibold rounded bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-600 transition-colors"
                                >
                                    Undo All Removals
                                </button>
                            ) : onRemoveAllRestrictedModels ? (
                                <button
                                    type="button"
                                    onClick={onRemoveAllRestrictedModels}
                                    className="px-2.5 py-1 text-xs font-semibold rounded bg-red-900/70 hover:bg-red-800 text-red-100 border border-red-700/80 transition-colors"
                                >
                                    Remove All Restricted ({restrictedConfiguredModels.length})
                                </button>
                            ) : null}
                        </div>
                    </div>
                )}

                {/* Summary Header */}
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 pb-3 border-b border-gray-700/60">
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-purple-900/60 text-purple-300 border border-purple-700">
                            {activeModelCount} of {visibleDynamicModels.length} Models Enabled
                        </span>
                        <span className="text-xs text-gray-400">
                            Configure which Gemini and partner foundation models end users can select in the assistant web chat interface.
                        </span>
                    </div>
                    {legacyModels.length > 0 && (
                        <button
                            type="button"
                            onClick={onToggleShowLegacyModels}
                            className="px-2.5 py-1 bg-gray-800 hover:bg-gray-700 text-gray-300 text-xs font-semibold rounded transition-colors border border-gray-700 whitespace-nowrap"
                        >
                            {showLegacyModels ? 'Hide Legacy Keys' : `Show ${legacyModels.length} Legacy Keys`}
                        </button>
                    )}
                </div>

                {/* Category Filter Pills & Search */}
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                    <div className="flex flex-wrap gap-1.5">
                        {availableModelCategories.map(cat => {
                            const count = cat === 'All'
                                ? visibleDynamicModels.length
                                : cat === 'Preview Models'
                                    ? visibleDynamicModels.filter(m => m.isPreview || m.visibility === 'PREVIEW').length
                                    : cat === 'Partner (3P)'
                                        ? visibleDynamicModels.filter(m => Boolean(m.isPartner)).length
                                        : visibleDynamicModels.filter(m => m.category === cat).length;
                            return (
                                <button
                                    key={cat}
                                    type="button"
                                    onClick={() => setModelCategory(cat)}
                                    className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
                                        effectiveModelCategory === cat
                                            ? 'bg-purple-600 text-white shadow-sm'
                                            : 'bg-gray-800 text-gray-400 hover:text-gray-200 hover:bg-gray-700'
                                    }`}
                                >
                                    <span>{cat}</span>
                                    <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                                        effectiveModelCategory === cat ? 'bg-purple-800 text-purple-200' : 'bg-gray-900 text-gray-400'
                                    }`}>
                                        {count}
                                    </span>
                                </button>
                            );
                        })}
                    </div>

                    <div className="w-full sm:w-60">
                        <input
                            type="text"
                            placeholder="Search models by name or ID..."
                            value={modelSearchQuery}
                            onChange={(e) => setModelSearchQuery(e.target.value)}
                            className="w-full bg-gray-950 border border-gray-700 rounded-md px-3 py-1.5 text-xs text-white placeholder-gray-500 focus:ring-1 focus:ring-purple-500 outline-none"
                        />
                    </div>
                </div>

                {/* Model Cards Grid or Empty State */}
                {filteredModels.length === 0 ? (
                    <div className="py-6 px-4 text-center bg-gray-950/50 rounded-lg border border-gray-800/80 text-xs text-gray-400 space-y-1.5">
                        <p className="text-gray-300 font-semibold">No active models categorized under &quot;{modelCategory}&quot;.</p>
                        <p className="text-[11px] text-gray-400 max-w-md mx-auto">
                            All current Gemini 2.5, 3.x, and 4 models in the active catalog are natively multimodal (processing images, documents, and diagrams in chat).
                        </p>
                        {legacyModels.some(m => modelCategory === 'All' || m.category === modelCategory) && !showLegacyModels && (
                            <button
                                type="button"
                                onClick={onToggleShowLegacyModels}
                                className="mt-2 inline-block px-3 py-1 bg-gray-800 hover:bg-gray-700 text-blue-400 text-xs font-semibold rounded border border-gray-700 transition-colors"
                            >
                                Show legacy vision/preview endpoints ({legacyModels.filter(m => modelCategory === 'All' || m.category === modelCategory).length})
                            </button>
                        )}
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
                        {filteredModels.map(model => {
                            const effectiveVisibility = model.visibility ?? (model.isPreview ? 'PREVIEW' : 'GA');
                            const isSupportedInRegion = isModelSupportedInRegion(
                                model.id,
                                appLocation,
                                model.supportedRegions,
                            );
                            const isNotOverridable = model.adminOverridable === false;
                            const isImageModel = model.category === 'Vision & Image';
                            const isRestrictedOnEngine = restrictedConfiguredIdSet.has(model.id);
                            const isConfiguredUnsupported = !isSupportedInRegion && configuredModelKeys.has(model.id);
                            const canRemoveModel = isRestrictedOnEngine || isConfiguredUnsupported;
                            const isStagedForRemoval = removedModelKeys.has(model.id);
                            const isChecked = !isStagedForRemoval && Boolean(modelConfigs[model.id]);
                            const isUncheckOnlyDisabled = isRestrictedOnEngine && !isChecked;
                            const isCheckboxDisabled = isNotOverridable || isStagedForRemoval || isUncheckOnlyDisabled;

                            return (
                                <label
                                    key={model.id}
                                    className={`flex items-start space-x-2.5 p-3 rounded-lg border transition-all ${
                                        isStagedForRemoval
                                            ? 'bg-red-950/25 border-red-700/60 opacity-80 cursor-default'
                                            : isNotOverridable
                                            ? 'bg-gray-900/40 border-gray-800/80 opacity-75 cursor-not-allowed'
                                            : isRestrictedOnEngine
                                            ? `bg-amber-950/20 border-amber-600/60 shadow-sm ${isUncheckOnlyDisabled ? 'cursor-default' : 'cursor-pointer'}`
                                            : modelConfigs[model.id]
                                            ? 'bg-gray-800/90 border-purple-600/40 shadow-sm cursor-pointer'
                                            : 'bg-gray-900/60 border-gray-800 hover:border-gray-700 cursor-pointer'
                                    }`}
                                >
                                    <input
                                        type="checkbox"
                                        checked={isChecked}
                                        disabled={isCheckboxDisabled}
                                        title={
                                            isUncheckOnlyDisabled
                                                ? 'Restricted model: cannot be enabled for this project. Use Remove to unset it from engine.modelConfigs.'
                                                : undefined
                                        }
                                        onChange={() => onModelChange(model.id)}
                                        className="h-4 w-4 bg-gray-700 border-gray-600 rounded text-purple-600 focus:ring-purple-500 flex-shrink-0 mt-0.5 disabled:opacity-50"
                                    />
                                    <div className="flex-grow min-w-0">
                                        <div className="flex items-center justify-between gap-1">
                                            <span className={`text-xs font-bold truncate ${isStagedForRemoval ? 'text-gray-400 line-through' : 'text-gray-200'}`}>
                                                {model.displayName}
                                            </span>
                                            <div className="flex items-center gap-1 flex-shrink-0">
                                                {effectiveVisibility === 'GA' && (
                                                    <span
                                                        title={model.visibilityNote}
                                                        className="inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-bold bg-emerald-950/70 text-emerald-400 border border-emerald-800/50"
                                                    >
                                                        GA
                                                    </span>
                                                )}
                                                {effectiveVisibility === 'PREVIEW' && (
                                                    <span
                                                        title={model.visibilityNote}
                                                        className="inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-bold bg-purple-900/80 text-purple-200 border border-purple-600"
                                                    >
                                                        Preview
                                                    </span>
                                                )}
                                                {effectiveVisibility === 'INTERNAL' && (
                                                    <span
                                                        title={model.visibilityNote}
                                                        className="inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-bold bg-rose-950/70 text-rose-300 border border-rose-800/50"
                                                    >
                                                        Internal
                                                    </span>
                                                )}
                                                {canRemoveModel && (
                                                    isStagedForRemoval && onRestoreModel ? (
                                                        <button
                                                            type="button"
                                                            aria-label={`Undo removal of ${model.displayName}`}
                                                            onClick={(e) => {
                                                                e.preventDefault();
                                                                e.stopPropagation();
                                                                onRestoreModel(model.id);
                                                            }}
                                                            className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-600 transition-colors"
                                                        >
                                                            Undo
                                                        </button>
                                                    ) : onRemoveModel ? (
                                                        <button
                                                            type="button"
                                                            aria-label={`Remove ${model.displayName}`}
                                                            title={`Remove ${model.id} from engine.modelConfigs on Save`}
                                                            onClick={(e) => {
                                                                e.preventDefault();
                                                                e.stopPropagation();
                                                                onRemoveModel(model.id);
                                                            }}
                                                            className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-red-950/70 hover:bg-red-900 text-red-200 border border-red-700/70 transition-colors"
                                                        >
                                                            Remove
                                                        </button>
                                                    ) : null
                                                )}
                                            </div>
                                        </div>
                                        <span className="text-[10px] text-gray-500 font-mono block truncate mt-0.5">{model.id}</span>
                                        <p className="text-[11px] text-gray-400 mt-1 line-clamp-2 leading-relaxed">
                                            {model.description}
                                        </p>
                                        <div className="flex flex-wrap items-center gap-1 mt-1">
                                            <span className="inline-block text-[9px] px-1.5 py-0.2 bg-gray-950/80 text-gray-400 rounded">
                                                {model.category}
                                            </span>
                                            {isStagedForRemoval && (
                                                <span className="inline-block text-[9px] px-1.5 py-0.2 bg-red-950/80 text-red-300 border border-red-700/70 rounded font-semibold">
                                                    Will Remove on Save
                                                </span>
                                            )}
                                            {!isStagedForRemoval && isRestrictedOnEngine && (
                                                <span
                                                    title="This restricted model override is currently set in engine.modelConfigs. You can only uncheck or remove it on this project."
                                                    className="inline-block text-[9px] px-1.5 py-0.2 bg-amber-950/80 text-amber-300 border border-amber-700/70 rounded font-semibold"
                                                >
                                                    Set on Engine (Uncheck / Remove Only)
                                                </span>
                                            )}
                                            {isImageModel && (
                                                <span
                                                    title="Cloud Console single-select rule: enabling one Vision & Image generation model automatically disables the other image models."
                                                    className="inline-block text-[9px] px-1.5 py-0.2 bg-indigo-950/70 text-indigo-300 border border-indigo-800/50 rounded"
                                                >
                                                    Single-Select
                                                </span>
                                            )}
                                            {model.isPartner && (
                                                <span
                                                    title={model.visibilityNote}
                                                    className="inline-block text-[9px] px-1.5 py-0.2 bg-amber-950/70 text-amber-300 border border-amber-800/50 rounded"
                                                >
                                                    Partner (3P)
                                                </span>
                                            )}
                                            {!isSupportedInRegion && (
                                                <span
                                                    title={`Model ${model.id} is not natively served in "${appLocation}". Enabling or routing to it may fail or violate gcp.resourceLocations Organization Policy constraints.`}
                                                    className="inline-block text-[9px] px-1.5 py-0.2 bg-yellow-950/80 text-yellow-300 border border-yellow-700/60 rounded font-medium"
                                                >
                                                    ⚠️ Not in {appLocation} (gcp.resourceLocations)
                                                </span>
                                            )}
                                            {isNotOverridable && (
                                                <span
                                                    title="The backend ModelRegistry marks this model as adminOverridable=false for this engine/tier."
                                                    className="inline-block text-[9px] px-1.5 py-0.2 bg-gray-800 text-gray-300 border border-gray-700 rounded font-semibold"
                                                >
                                                    Locked (Not Overridable)
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                </label>
                            );
                        })}
                    </div>
                )}

                {/* Custom Model ID Injector */}
                <div className="pt-3 border-t border-gray-800 flex flex-col sm:flex-row items-center gap-2">
                    <span className="text-xs text-gray-400 whitespace-nowrap">+ Add Custom Model ID:</span>
                    <input
                        type="text"
                        placeholder="e.g., gemini-3.1-flash-lite or gemini-exp-1206"
                        value={customModelInput}
                        onChange={(e) => setCustomModelInput(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddCustom();
                            }
                        }}
                        className="flex-1 bg-gray-950 border border-gray-700 rounded px-2.5 py-1 text-xs text-white font-mono placeholder-gray-600 focus:ring-1 focus:ring-purple-500 outline-none"
                    />
                    <button
                        type="button"
                        disabled={!customModelInput.trim()}
                        onClick={handleAddCustom}
                        className="px-3 py-1 bg-purple-600 hover:bg-purple-500 disabled:bg-gray-800 disabled:text-gray-600 text-white text-xs font-semibold rounded transition-colors"
                    >
                        Add Model
                    </button>
                </div>
            </div>
        </CollapsibleSection>
    );
};

export default ModelConfigurationSection;
