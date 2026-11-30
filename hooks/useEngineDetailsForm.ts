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

import { useState, useEffect, useCallback, useMemo } from 'react';
import { AppEngine, Config, LicenseConfig, WidgetConfig, WorkloadIdentityProvider } from '../types';
import { toErrorMessage } from '../utils/errors';
import * as api from '../services/apiService';
import {
    FeatureDefinition,
    FEATURE_DEFS,
    IGNORED_LEGACY_FEATURE_KEYS,
    LEGACY_DISABLE_FEATURE_KEYS,
} from '../components/assistants/engine-details/featuresCatalog';
import {
    EnterpriseModel,
    STANDARD_ENTERPRISE_MODELS,
    VISION_IMAGE_MODEL_IDS,
    categorizeModel,
    formatModelDisplayName,
    getModelDefaultDescription,
    inferModelVisibility
} from '../components/assistants/engine-details/modelsCatalog';
import {
    EngineControlsState,
    FeaturePolicyFormEntry,
    PolicyCapableFeatureKey,
    buildControlsUpdate,
    engineToControlsState,
    validateControlsState,
} from '../components/assistants/engine-details/engineControls';
import { getCachedProjectEnrollment } from '../services/api/project';
import { useProjectEnrollment } from '../context/ProjectEnrollmentContext';
import { isGoogleInternalEngineField } from '../services/api/discovery/engineFieldVisibility';

const BASIC_EMAIL_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const AGENT_GATEWAY_RESOURCE_PATTERN = /^projects\/[^/\s]+\/locations\/[^/\s]+\/agentGateways\/[^/\s]+$/;

const parseContactEmails = (raw: string): string[] =>
    raw
        .split(/[\n,]/)
        .map(email => email.trim())
        .filter(Boolean);

interface UseEngineDetailsFormParams {
    engine: AppEngine;
    config: Config;
    onUpdateSuccess: (updatedEngine: AppEngine) => void;
}

export function useEngineDetailsForm({ engine, config, onUpdateSuccess }: UseEngineDetailsFormParams) {
    const [formData, setFormData] = useState({
        displayName: '',
        disableAnalytics: false,
        includeCrossDomainDocuments: false,
        observabilityEnabled: false,
        sensitiveLoggingEnabled: false,
        marketplaceAgentVisibility: 'MARKETPLACE_AGENT_VISIBILITY_UNSPECIFIED',
        procurementContactEmails: '',
        defaultEgressAgentGateway: '',
        searchTier: 'SEARCH_TIER_STANDARD',
        searchAddOnLlm: false,
        requiredSubscriptionTier: 'SUBSCRIPTION_TIER_UNSPECIFIED',
        enableWebApp: false,
        enableAutocomplete: false,
        enableQualityFeedback: false,
        sourceAdminDisplayNameEnabled: false,
        enablePeopleSearch: false,
        disableUserEventsCollection: false,
    });
    const [features, setFeatures] = useState<Record<string, boolean>>({});
    const [modelConfigs, setModelConfigs] = useState<Record<string, boolean>>({});
    const [idpData, setIdpData] = useState({
        idpType: 'IDP_TYPE_UNSPECIFIED',
        workforcePoolName: ''
    });
    const [originalIdpData, setOriginalIdpData] = useState({
        idpType: 'IDP_TYPE_UNSPECIFIED',
        workforcePoolName: ''
    });
    const [widgetConfig, setWidgetConfig] = useState<WidgetConfig | null>(null);
    const [originalWidgetConfig, setOriginalWidgetConfig] = useState<WidgetConfig | null>(null);
    const [widgetConfigUnavailable, setWidgetConfigUnavailable] = useState(false);
    const [isLoadingIdp, setIsLoadingIdp] = useState(false);
    const [idpProviders, setIdpProviders] = useState<WorkloadIdentityProvider[]>([]);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState<string | null>(null);
    const [showLegacyModels, setShowLegacyModels] = useState(false);
    const [projectLicenseConfigs, setProjectLicenseConfigs] = useState<LicenseConfig[]>([]);
    const [customFeatures, setCustomFeatures] = useState<string[]>([]);
    const [customModels, setCustomModels] = useState<string[]>([]);
    const [engineControls, setEngineControls] = useState<EngineControlsState>(() => engineToControlsState(engine));

    useEffect(() => {
        setEngineControls(engineToControlsState(engine));
    }, [engine]);

    const handleEngineControlChange = useCallback(
        <K extends keyof EngineControlsState>(field: K, value: EngineControlsState[K]) => {
            setEngineControls(prev => ({ ...prev, [field]: value }));
        },
        [],
    );

    const handleFeaturePolicyChange = useCallback(
        (featureKey: PolicyCapableFeatureKey, patch: Partial<FeaturePolicyFormEntry>) => {
            setEngineControls(prev => ({
                ...prev,
                featurePolicies: {
                    ...prev.featurePolicies,
                    [featureKey]: {
                        ...prev.featurePolicies[featureKey],
                        ...patch,
                    },
                },
            }));
        },
        [],
    );

    const engineControlErrors = useMemo(() => validateControlsState(engineControls), [engineControls]);

    /** true = enrolled, false = probed and NOT enrolled, null = not probed yet (unknown). */
    const { enrollment: contextEnrollment } = useProjectEnrollment();
    const cachedEnrollment = getCachedProjectEnrollment(config.projectId);
    const resolvedEnrollment =
        contextEnrollment && contextEnrollment.projectId === config.projectId
            ? contextEnrollment
            : cachedEnrollment ?? contextEnrollment;
    const googleInternalEnrollment: boolean | null = resolvedEnrollment
        ? Boolean(resolvedEnrollment.googleInternal)
        : null;

    const allDynamicFeatures = useMemo(() => {
        const result: FeatureDefinition[] = [...FEATURE_DEFS];

        customFeatures.forEach(k => {
            const isDisable = k.startsWith('disable-');
            const cleanName = k
                .replace(/^disable-/, '')
                .replace(/^enable-/, '')
                .split('-')
                .map(w => w.charAt(0).toUpperCase() + w.slice(1))
                .join(' ');
            result.push({
                key: k,
                displayName: `${cleanName} (Custom)`,
                description: `Custom engine feature key (${k})`,
                isInverted: isDisable,
                visibility: 'INTERNAL',
                visibilityNote: 'Custom uncataloged feature key',
                category: 'Models & Intelligence',
                isCustom: true
            });
        });

        return result;
    }, [customFeatures]);

    const { activeModels, legacyModels } = useMemo(() => {
        const activeMap = new Map<string, EnterpriseModel>();
        const legacyList: EnterpriseModel[] = [];

        STANDARD_ENTERPRISE_MODELS.forEach(m => {
            activeMap.set(m.id, { ...m });
        });

        const apiModels = widgetConfig?.uiSettings?.modelConfigInfo?.resolvedModels;
        if (apiModels && Array.isArray(apiModels)) {
            apiModels.forEach((m) => {
                if (m.modelId) {
                    const isPreview = Boolean(m.isPreview || m.modelId.includes('preview') || m.modelId.includes('exp'));
                    const category = categorizeModel(m.modelId);
                    const existing = activeMap.get(m.modelId);
                    const inferred = inferModelVisibility(m.modelId, isPreview);

                    activeMap.set(m.modelId, {
                        id: m.modelId,
                        displayName: m.displayName || formatModelDisplayName(m.modelId),
                        description: m.description || getModelDefaultDescription(m.modelId),
                        isPreview,
                        category,
                        visibility: existing?.visibility || inferred.visibility,
                        visibilityNote: existing?.visibilityNote || inferred.visibilityNote,
                        isPartner: existing?.isPartner ?? inferred.isPartner,
                        adminOverridable: m.adminView?.adminOverridable,
                        supportedRegions: m.adminView?.regions,
                    });
                }
            });
        }

        const extraKeys = new Set<string>(customModels);
        if (engine.modelConfigs) {
            Object.keys(engine.modelConfigs).forEach(id => {
                if (!activeMap.has(id)) extraKeys.add(id);
            });
        }
        if (widgetConfig?.uiSettings?.modelConfigs) {
            Object.keys(widgetConfig.uiSettings.modelConfigs).forEach(id => {
                if (!activeMap.has(id)) extraKeys.add(id);
            });
        }

        extraKeys.forEach(id => {
            const isPreview = id.includes('preview') || id.includes('exp');
            const category = categorizeModel(id);
            const inferred = inferModelVisibility(id, isPreview);

            const isKnownLegacy = [
                'gemini-3-flash-preview',
                'gemini-3-pro-preview',
                'gemini-3.1-pro',
                'gemini-3-flash',
                'gemini-3-pro-image-preview',
                'gemini-3.1-flash-image-preview',
            ].includes(id);

            if (isKnownLegacy) {
                legacyList.push({
                    id,
                    displayName: `${formatModelDisplayName(id)} (Legacy)`,
                    description: `Legacy engine key (${id})`,
                    isPreview,
                    category,
                    visibility: inferred.visibility,
                    visibilityNote: inferred.visibilityNote,
                    isPartner: inferred.isPartner,
                });
            } else {
                activeMap.set(id, {
                    id,
                    displayName: formatModelDisplayName(id),
                    description: getModelDefaultDescription(id),
                    isPreview,
                    category,
                    visibility: inferred.visibility,
                    visibilityNote: inferred.visibilityNote,
                    isPartner: inferred.isPartner,
                });
            }
        });

        return {
            activeModels: Array.from(activeMap.values()),
            legacyModels: legacyList
        };
    }, [engine.modelConfigs, widgetConfig, customModels]);

    const dynamicModels = useMemo(() => {
        return showLegacyModels ? [...activeModels, ...legacyModels] : activeModels;
    }, [activeModels, legacyModels, showLegacyModels]);

    const getConstructedDeeplinkUrl = useCallback((): string | null => {
        const providerName = widgetConfig?.accessSettings?.workforceIdentityPoolProvider;
        if (!providerName) return null;

        const provider = idpProviders.find(p => p.name === providerName);
        if (!provider) return null;

        const widgetId = widgetConfig.configId || engine.widgetConfigConfigId;
        if (!widgetId) return null;

        const clientId = provider.oidc?.clientId || provider.saml?.entityId;
        if (!clientId) return null;

        let tenantId = '';
        const issuer = provider.oidc?.issuerUri || '';
        if (issuer.includes('login.microsoftonline.com')) {
            const matches = issuer.match(/login\.microsoftonline\.com\/([^/]+)/);
            if (matches && matches[1]) {
                tenantId = matches[1];
            }
        }

        const projectNumber = engine.name.split('/')[1] || config.projectId;
        const location = engine.name.split('/')[3] || config.appLocation;

        let url = `https://vertexaisearch.cloud.google.com/mobile?cid=${widgetId}&cid_location=${location}&idp=${encodeURIComponent(providerName)}&client_id=${clientId}&project_id=${projectNumber}`;
        if (tenantId) {
            url += `&tenant_id=${tenantId}`;
        }
        return url;
    }, [widgetConfig, idpProviders, engine.name, engine.widgetConfigConfigId, config.projectId, config.appLocation]);

    const isSupportedIdpForQrCode = useCallback((): boolean => {
        if (idpData.idpType === 'GSUITE') return true;

        if (idpData.idpType === 'THIRD_PARTY') {
            const providerName = widgetConfig?.accessSettings?.workforceIdentityPoolProvider;
            if (!providerName) return false;
            
            const provider = idpProviders.find(p => p.name === providerName);
            if (!provider) return false;

            const issuer = provider.oidc?.issuerUri || '';
            if (issuer.includes('login.microsoftonline.com')) {
                return true;
            }
        }

        return false;
    }, [idpData.idpType, widgetConfig, idpProviders]);

    useEffect(() => {
        const fetchLicenses = async () => {
            if (!config.projectId) return;
            try {
                const res = await api.listLicenseConfigs({
                    projectId: config.projectId,
                    appLocation: config.appLocation,
                    collectionId: 'default_collection',
                    appId: '',
                });
                const activeConfigs = (res?.licenseConfigs || []).filter((cfg: LicenseConfig) => cfg.state === 'ACTIVE');
                setProjectLicenseConfigs(activeConfigs);
            } catch (e) {
                console.error("Failed to fetch license configs in EngineDetailsForm", e);
            }
        };
        fetchLicenses();
    }, [config.projectId, config.appLocation]);

    const isSubscriptionTierActive = useCallback((tier: string) => {
        if (tier === 'SUBSCRIPTION_TIER_UNSPECIFIED' || tier === 'SUBSCRIPTION_TIER_CONSUMPTION_ONLY') {
            return true;
        }
        if (projectLicenseConfigs.length === 0) {
            return null;
        }
        
        return projectLicenseConfigs.some(cfg => {
            if (cfg.subscriptionTier && cfg.subscriptionTier !== 'SUBSCRIPTION_TIER_UNSPECIFIED') {
                return cfg.subscriptionTier === tier;
            }

            const skuId = (cfg.name.split('/').pop() || '').toLowerCase();
            const displayName = (cfg.displayName || '').toLowerCase();
            const combined = `${skuId} ${displayName}`;
            
            if (tier === 'SUBSCRIPTION_TIER_SEARCH') {
                return true;
            }
            if (tier === 'SUBSCRIPTION_TIER_SEARCH_AND_ASSISTANT') {
                return skuId.includes('enterprise-plus') || displayName.includes('enterprise plus') || skuId.includes('search_and_assistant');
            }
            if (tier === 'SUBSCRIPTION_TIER_ENTERPRISE') {
                return ((skuId.includes('enterprise') && !skuId.includes('enterprise-plus') && !skuId.includes('emerging')) ||
                        (displayName.includes('enterprise') && !displayName.includes('enterprise plus') && !displayName.includes('emerging')));
            }
            if (tier === 'SUBSCRIPTION_TIER_ENTERPRISE_EMERGING') {
                return combined.includes('enterprise') && combined.includes('emerging');
            }
            if (tier === 'SUBSCRIPTION_TIER_EDU_GOV_EMERGING') {
                return combined.includes('edu') && combined.includes('gov') && combined.includes('emerging');
            }
            if (tier === 'SUBSCRIPTION_TIER_EDU_PRO_EMERGING') {
                return combined.includes('edu') && (combined.includes('pro') || combined.includes('plus')) && combined.includes('emerging');
            }
            if (tier === 'SUBSCRIPTION_TIER_EDU_EMERGING') {
                return combined.includes('edu') && !combined.includes('pro') && !combined.includes('plus') && !combined.includes('gov') && combined.includes('emerging');
            }
            if (tier === 'SUBSCRIPTION_TIER_EDU_PRO') {
                return combined.includes('edu') && (combined.includes('pro') || combined.includes('plus')) && !combined.includes('emerging');
            }
            if (tier === 'SUBSCRIPTION_TIER_EDU') {
                return combined.includes('edu') && !combined.includes('pro') && !combined.includes('plus') && !combined.includes('emerging') && !combined.includes('gov');
            }
            if (tier === 'SUBSCRIPTION_TIER_NOTEBOOK_LM') {
                return combined.includes('notebook');
            }
            if (tier === 'SUBSCRIPTION_TIER_AGENTSPACE_BUSINESS') {
                return skuId.includes('business') || displayName.includes('business');
            }
            if (tier === 'SUBSCRIPTION_TIER_AGENTSPACE_STARTER') {
                return skuId.includes('starter') || displayName.includes('starter');
            }
            if (tier === 'SUBSCRIPTION_TIER_FRONTLINE_STARTER') {
                return combined.includes('frontline') && combined.includes('starter');
            }
            if (tier === 'SUBSCRIPTION_TIER_FRONTLINE_WORKER') {
                return skuId.includes('frontline') || displayName.includes('frontline');
            }
            return false;
        });
    }, [projectLicenseConfigs]);

    const isSobiLocked =
        engine.features?.['sobi'] === 'FEATURE_STATE_ON' ||
        engine.effectiveFeatures?.['sobi'] === 'FEATURE_STATE_ON';

    useEffect(() => {
        setFormData({
            displayName: engine.displayName || '',
            disableAnalytics: engine.disableAnalytics || false,
            includeCrossDomainDocuments: Boolean(
                engine.includeCrossDomainDocuments ??
                (engine.features?.['cross-domain-documents'] === 'FEATURE_STATE_ON')
            ),
            observabilityEnabled: engine.observabilityConfig?.observabilityEnabled || false,
            sensitiveLoggingEnabled: engine.observabilityConfig?.sensitiveLoggingEnabled || false,
            marketplaceAgentVisibility: engine.marketplaceAgentVisibility || 'MARKETPLACE_AGENT_VISIBILITY_UNSPECIFIED',
            procurementContactEmails: (engine.procurementContactEmails || []).join(', '),
            defaultEgressAgentGateway: engine.agentGatewaySetting?.defaultEgressAgentGateway?.name || '',
            searchTier: engine.searchEngineConfig?.searchTier || 'SEARCH_TIER_STANDARD',
            searchAddOnLlm: engine.searchEngineConfig?.searchAddOns?.includes('SEARCH_ADD_ON_LLM') || false,
            requiredSubscriptionTier: engine.searchEngineConfig?.requiredSubscriptionTier || 'SUBSCRIPTION_TIER_UNSPECIFIED',
            enableWebApp: originalWidgetConfig?.accessSettings?.enableWebApp || false,
            enableAutocomplete: originalWidgetConfig?.uiSettings?.enableAutocomplete || false,
            enableQualityFeedback: originalWidgetConfig?.uiSettings?.enableQualityFeedback || false,
            sourceAdminDisplayNameEnabled: originalWidgetConfig?.uiSettings?.sourceAdminDisplayNameEnabled || false,
            enablePeopleSearch: originalWidgetConfig?.uiSettings?.enablePeopleSearch || false,
            disableUserEventsCollection: originalWidgetConfig?.uiSettings?.disableUserEventsCollection || false,
        });

        const currentFeatures: Record<string, boolean> = {};
        FEATURE_DEFS.forEach(f => {
            const apiVal = engine.features?.[f.key];
            if (f.isInverted) {
                const positiveKey = f.key.replace(/^disable-/, '');
                const positiveVal = engine.features?.[positiveKey];
                const effectivePositiveVal = engine.effectiveFeatures?.[positiveKey];
                if (positiveVal === 'FEATURE_STATE_ON' || positiveVal === 'FEATURE_STATE_OFF') {
                    currentFeatures[f.key] = positiveVal === 'FEATURE_STATE_ON';
                } else if (apiVal === 'FEATURE_STATE_ON' || apiVal === 'FEATURE_STATE_OFF') {
                    currentFeatures[f.key] = apiVal !== 'FEATURE_STATE_ON';
                } else if (effectivePositiveVal === 'FEATURE_STATE_ON' || effectivePositiveVal === 'FEATURE_STATE_OFF') {
                    currentFeatures[f.key] = effectivePositiveVal === 'FEATURE_STATE_ON';
                } else {
                    currentFeatures[f.key] = Boolean(f.defaultOn);
                }
            } else {
                const disableKey = `disable-${f.key}`;
                const disableVal = engine.features?.[disableKey];
                const effectiveVal = engine.effectiveFeatures?.[f.key];
                if (apiVal === 'FEATURE_STATE_ON' || apiVal === 'FEATURE_STATE_OFF') {
                    currentFeatures[f.key] = apiVal === 'FEATURE_STATE_ON';
                } else if (disableVal === 'FEATURE_STATE_ON' || disableVal === 'FEATURE_STATE_OFF') {
                    currentFeatures[f.key] = disableVal !== 'FEATURE_STATE_ON';
                } else if (effectiveVal === 'FEATURE_STATE_ON' || effectiveVal === 'FEATURE_STATE_OFF') {
                    currentFeatures[f.key] = effectiveVal === 'FEATURE_STATE_ON';
                } else {
                    currentFeatures[f.key] = Boolean(f.defaultOn);
                }
            }
        });

        if (isSobiLocked) {
            currentFeatures['sobi'] = true;
        }

        const knownKeys = new Set(FEATURE_DEFS.map(f => f.key));
        const initialCustomKeys: string[] = [];
        if (engine.features) {
            Object.keys(engine.features).forEach(k => {
                if (!knownKeys.has(k) && !IGNORED_LEGACY_FEATURE_KEYS.has(k)) {
                    initialCustomKeys.push(k);
                    const isDisable = k.startsWith('disable-');
                    const apiVal = engine.features![k];
                    if (isDisable) {
                        currentFeatures[k] = apiVal !== 'FEATURE_STATE_ON';
                    } else {
                        currentFeatures[k] = apiVal === 'FEATURE_STATE_ON';
                    }
                }
            });
        }
        setCustomFeatures(initialCustomKeys);

        const disableMobileVal = engine.features?.['disable-mobile-app-access'];
        const qrCodeVal = engine.features?.['mobile-app-access'];
        const mobileAppAccessEnabled = qrCodeVal !== undefined
            ? qrCodeVal === 'FEATURE_STATE_ON'
            : disableMobileVal !== 'FEATURE_STATE_ON';
            
        currentFeatures['mobile-app-access'] = mobileAppAccessEnabled;

        if (isSupportedIdpForQrCode()) {
            if (engine.mobileDeeplinkUrl) {
                currentFeatures['qr-code-widget'] = true;
            } else {
                const qrFeatureVal = engine.features?.['enable-qr-code-widget'];
                currentFeatures['qr-code-widget'] = qrFeatureVal === 'FEATURE_STATE_ON';
            }
        } else {
            currentFeatures['qr-code-widget'] = false;
        }

        setFeatures(currentFeatures);

        const currentModels: Record<string, boolean> = {};
        STANDARD_ENTERPRISE_MODELS.forEach(m => {
            currentModels[m.id] = false;
        });
        const resolvedList = originalWidgetConfig?.uiSettings?.modelConfigInfo?.resolvedModels;
        if (Array.isArray(resolvedList)) {
            resolvedList.forEach(m => {
                if (m.modelId && m.adminView?.enabledByDefault !== undefined) {
                    currentModels[m.modelId] = Boolean(m.adminView.enabledByDefault);
                }
            });
        }
        if (engine.modelConfigs) {
            Object.keys(engine.modelConfigs).forEach(key => {
                currentModels[key] = engine.modelConfigs![key] === 'MODEL_ENABLED';
            });
        }
        const widgetOverrides = originalWidgetConfig?.uiSettings?.modelConfigs;
        if (widgetOverrides) {
            Object.keys(widgetOverrides).forEach(key => {
                currentModels[key] = widgetOverrides[key] === 'MODEL_ENABLED';
            });
        }
        setModelConfigs(currentModels);
        // Only re-initialize form state when engine or baseline originalWidgetConfig loads,
        // not when user edits widgetConfig or idpData in-memory.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [engine, originalWidgetConfig]);

    useEffect(() => {
        if (!isSupportedIdpForQrCode()) {
            setFeatures(prev => prev['qr-code-widget'] ? { ...prev, 'qr-code-widget': false } : prev);
        }
    }, [isSupportedIdpForQrCode]);

    useEffect(() => {
        const fetchConfigs = async () => {
            setIsLoadingIdp(true);
            try {
                // Decouple location-level AclConfig (IdP) from engine-level WidgetConfig.
                // Previously, getIdpConfig hit a nonexistent endpoint (.../engines/{id}/idpConfig),
                // throwing a network/CORS error that prevented getWidgetConfig from ever executing.
                const [aclResult, widgetResult] = await Promise.allSettled([
                    api.getAclConfig(config),
                    api.getWidgetConfig(engine.name, config),
                ]);

                if (aclResult.status === 'fulfilled') {
                    const acl = aclResult.value;
                    const idp = acl?.idpConfig;
                    if (idp) {
                        const type = idp.idpType || 'IDP_TYPE_UNSPECIFIED';
                        const poolName = idp.workforcePoolName || idp.externalIdpConfig?.workforcePoolName || '';
                        setIdpData({ idpType: type, workforcePoolName: poolName });
                        setOriginalIdpData({ idpType: type, workforcePoolName: poolName });

                        if (type === 'THIRD_PARTY' && poolName) {
                            try {
                                const providerData = await api.getWorkforcePoolProviders(poolName, config);
                                if (providerData && providerData.workforcePoolProviders) {
                                    setIdpProviders(providerData.workforcePoolProviders);
                                }
                            } catch (err) {
                                console.warn("Failed to fetch workforce pool providers:", err);
                            }
                        }
                    }
                } else {
                    console.warn("Failed to load ACL / IdP config:", aclResult.reason);
                }

                if (widgetResult.status === 'fulfilled') {
                    setWidgetConfigUnavailable(false);
                    const widget = widgetResult.value;
                    if (widget) {
                        setWidgetConfig(widget);
                        setOriginalWidgetConfig(JSON.parse(JSON.stringify(widget)));
                    } else {
                        const newConfig = { name: `${engine.name}/widgetConfigs/default_search_widget_config`, accessSettings: {} };
                        setWidgetConfig(newConfig);
                        setOriginalWidgetConfig(JSON.parse(JSON.stringify(newConfig)));
                    }
                } else {
                    console.warn("Failed to load widget config:", widgetResult.reason);
                    setWidgetConfigUnavailable(true);
                    const newConfig = { name: `${engine.name}/widgetConfigs/default_search_widget_config`, accessSettings: {} };
                    setWidgetConfig(newConfig);
                    setOriginalWidgetConfig(JSON.parse(JSON.stringify(newConfig)));
                }
            } catch (e) {
                console.error("Failed to load configs:", e);
            } finally {
                setIsLoadingIdp(false);
            }
        };
        fetchConfigs();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [config.projectId, config.appLocation, engine.name]);

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
        const value = e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value;
        setFormData(prev => ({ ...prev, [e.target.name]: value }));
    };

    const handleFeatureChange = (feature: string) => {
        if (feature === 'sobi' && isSobiLocked) {
            return;
        }
        setFeatures(prev => ({
            ...prev,
            [feature]: !prev[feature]
        }));
    };

    const handleModelChange = useCallback((model: string) => {
        const matched = activeModels.find(m => m.id === model);
        if (matched?.adminOverridable === false) {
            return;
        }
        setModelConfigs(prev => {
            const nextVal = !prev[model];
            const updated = { ...prev, [model]: nextVal };
            if (categorizeModel(model) === 'Vision & Image' && nextVal) {
                VISION_IMAGE_MODEL_IDS.forEach(imgId => {
                    if (imgId !== model) {
                        updated[imgId] = false;
                    }
                });
                Object.keys(updated).forEach(k => {
                    if (k !== model && categorizeModel(k) === 'Vision & Image') {
                        updated[k] = false;
                    }
                });
            } else if (model === 'gemini-3.1-pro-preview') {
                updated['gemini-3.1-pro'] = nextVal;
            } else if (model === 'gemini-3.1-pro') {
                updated['gemini-3.1-pro-preview'] = nextVal;
            }
            return updated;
        });
    }, [activeModels]);

    const handleAddCustomFeature = useCallback((key: string) => {
        const trimmed = key.trim();
        if (!trimmed) return;
        setCustomFeatures(prev => prev.includes(trimmed) ? prev : [...prev, trimmed]);
        setFeatures(prev => ({
            ...prev,
            [trimmed]: true
        }));
    }, []);

    const handleRemoveCustomFeature = useCallback((key: string) => {
        setCustomFeatures(prev => prev.filter(k => k !== key));
        setFeatures(prev => {
            const next = { ...prev };
            delete next[key];
            return next;
        });
    }, []);

    const handleAddCustomModel = useCallback((id: string) => {
        const trimmed = id.trim();
        if (!trimmed) return;
        setCustomModels(prev => prev.includes(trimmed) ? prev : [...prev, trimmed]);
        setModelConfigs(prev => {
            const updated: Record<string, boolean> = {
                ...prev,
                [trimmed]: true,
            };
            if (categorizeModel(trimmed) === 'Vision & Image') {
                VISION_IMAGE_MODEL_IDS.forEach(imgId => {
                    if (imgId !== trimmed) {
                        updated[imgId] = false;
                    }
                });
                Object.keys(updated).forEach(k => {
                    if (k !== trimmed && categorizeModel(k) === 'Vision & Image') {
                        updated[k] = false;
                    }
                });
            }
            return updated;
        });
    }, []);

    const handleIdpChange = (e: React.ChangeEvent<HTMLSelectElement | HTMLInputElement>) => {
        setIdpData(prev => ({ ...prev, [e.target.name]: e.target.value }));
    };

    const handleSelectProvider = (providerName: string) => {
        setWidgetConfig({
            ...widgetConfig,
            name: widgetConfig?.name || '',
            accessSettings: {
                ...widgetConfig?.accessSettings,
                workforceIdentityPoolProvider: providerName
            }
        });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setIsSubmitting(true);
        setError(null);
        setSuccess(null);

        try {
            const payload: Partial<AppEngine> = {};
            const updateMask: string[] = [];

            if (formData.displayName !== engine.displayName) {
                payload.displayName = formData.displayName;
                updateMask.push('displayName');
            }

            if (formData.disableAnalytics !== (engine.disableAnalytics || false)) {
                payload.disableAnalytics = formData.disableAnalytics;
                updateMask.push('disableAnalytics');
            }

            const baselineCrossDomain = Boolean(
                engine.includeCrossDomainDocuments ??
                (engine.features?.['cross-domain-documents'] === 'FEATURE_STATE_ON')
            );
            if (formData.includeCrossDomainDocuments !== baselineCrossDomain) {
                payload.includeCrossDomainDocuments = formData.includeCrossDomainDocuments;
                updateMask.push('includeCrossDomainDocuments');
            }

            if (formData.marketplaceAgentVisibility !== (engine.marketplaceAgentVisibility || 'MARKETPLACE_AGENT_VISIBILITY_UNSPECIFIED')) {
                payload.marketplaceAgentVisibility = formData.marketplaceAgentVisibility;
                updateMask.push('marketplaceAgentVisibility');
            }

            const parsedProcurementEmails = parseContactEmails(formData.procurementContactEmails);
            const invalidProcurementEmails = parsedProcurementEmails.filter(email => !BASIC_EMAIL_PATTERN.test(email));
            if (invalidProcurementEmails.length > 0) {
                throw new Error(
                    `Invalid procurement contact email(s): ${invalidProcurementEmails.join(', ')}. Provide valid email addresses separated by commas or newlines.`,
                );
            }
            const baselineProcurementEmails = (engine.procurementContactEmails || [])
                .map(email => email.trim())
                .filter(Boolean);
            if (parsedProcurementEmails.join('\n') !== baselineProcurementEmails.join('\n')) {
                payload.procurementContactEmails = parsedProcurementEmails;
                updateMask.push('procurementContactEmails');
            }

            const trimmedGateway = formData.defaultEgressAgentGateway.trim();
            if (trimmedGateway && !AGENT_GATEWAY_RESOURCE_PATTERN.test(trimmedGateway)) {
                throw new Error(
                    'Invalid Egress Agent Gateway resource name. Expected format: projects/{project}/locations/{location}/agentGateways/{id}.',
                );
            }
            const baselineGateway = (engine.agentGatewaySetting?.defaultEgressAgentGateway?.name || '').trim();
            if (trimmedGateway !== baselineGateway) {
                payload.agentGatewaySetting = trimmedGateway
                    ? { defaultEgressAgentGateway: { name: trimmedGateway } }
                    : {};
                updateMask.push('agentGatewaySetting');
            }

            const currentObservability = engine.observabilityConfig?.observabilityEnabled || false;
            const currentSensitive = engine.observabilityConfig?.sensitiveLoggingEnabled || false;

            if (formData.observabilityEnabled !== currentObservability || formData.sensitiveLoggingEnabled !== currentSensitive) {
                payload.observabilityConfig = {
                    observabilityEnabled: formData.observabilityEnabled,
                    sensitiveLoggingEnabled: formData.sensitiveLoggingEnabled
                };
                updateMask.push('observabilityConfig');
            }

            const origSearchTier = engine.searchEngineConfig?.searchTier || 'SEARCH_TIER_STANDARD';
            const origSearchAddOnLlm = engine.searchEngineConfig?.searchAddOns?.includes('SEARCH_ADD_ON_LLM') || false;
            const origRequiredSubscriptionTier = engine.searchEngineConfig?.requiredSubscriptionTier || 'SUBSCRIPTION_TIER_UNSPECIFIED';
            const searchEngineConfigChanged =
                formData.searchTier !== origSearchTier ||
                formData.searchAddOnLlm !== origSearchAddOnLlm ||
                formData.requiredSubscriptionTier !== origRequiredSubscriptionTier;

            if (searchEngineConfigChanged) {
                const preservedAddOns = (engine.searchEngineConfig?.searchAddOns || []).filter(
                    (addon) => addon !== 'SEARCH_ADD_ON_LLM',
                );
                const searchAddOns = formData.searchAddOnLlm
                    ? [...preservedAddOns, 'SEARCH_ADD_ON_LLM']
                    : preservedAddOns;
                payload.searchEngineConfig = {
                    searchTier: formData.searchTier,
                    searchAddOns,
                    requiredSubscriptionTier: formData.requiredSubscriptionTier
                };
                updateMask.push('searchEngineConfig');
            }

            if (engineControlErrors.length > 0) {
                throw new Error(`Advanced Engine Controls: ${engineControlErrors.join(' ')}`);
            }
            const controlsUpdate = buildControlsUpdate(engine, engineControls);
            Object.assign(payload, controlsUpdate.payload);
            updateMask.push(...controlsUpdate.updateMask);

            const newFeaturesMap: Record<string, string> = { ...engine.features };
            let featuresChanged = false;

            const legacyDisableSet = new Set<string>(LEGACY_DISABLE_FEATURE_KEYS);

            allDynamicFeatures.forEach(f => {
                // Never inject or mutate INTERNAL catalog feature flags on verified non-GOOGLE_INTERNAL customer projects.
                if (googleInternalEnrollment === false && f.visibility === 'INTERNAL' && !f.isCustom) {
                    return;
                }

                const isEnabled = f.key === 'sobi' && isSobiLocked ? true : Boolean(features[f.key]);
                let apiState: string;
                if (f.isInverted) {
                    apiState = isEnabled ? 'FEATURE_STATE_OFF' : 'FEATURE_STATE_ON';
                } else {
                    apiState = isEnabled ? 'FEATURE_STATE_ON' : 'FEATURE_STATE_OFF';
                }

                if (newFeaturesMap[f.key] !== apiState) {
                    newFeaturesMap[f.key] = apiState;
                    featuresChanged = true;
                }

                // Keep legacy positive/disable pairs synchronized in newFeaturesMap so backend
                // SynchronizeLegacyFeatureToggles never rejects with INVALID_ARGUMENT, and always
                // write `disable-<key>` for positive-keyed legacy pairs (e.g. `projects`) because
                // backend ResolveEffectiveFeaturesForEngine reads `disable-<key>` on non-SaaS engines.
                if (f.isInverted) {
                    const posKey = f.key.replace(/^disable-/, '');
                    const posState = isEnabled ? 'FEATURE_STATE_ON' : 'FEATURE_STATE_OFF';
                    if (newFeaturesMap[posKey] !== undefined && newFeaturesMap[posKey] !== posState) {
                        newFeaturesMap[posKey] = posState;
                        featuresChanged = true;
                    }
                } else if (legacyDisableSet.has(f.key)) {
                    const disKey = `disable-${f.key}`;
                    const disState = isEnabled ? 'FEATURE_STATE_OFF' : 'FEATURE_STATE_ON';
                    if (newFeaturesMap[disKey] !== disState) {
                        newFeaturesMap[disKey] = disState;
                        featuresChanged = true;
                    }
                }
            });

            // Remove migrated/invalid keys from engine.features if they existed previously
            ['disable-skills', 'disable-canvas-workspace', 'cross-domain-documents'].forEach(obsoleteKey => {
                if (newFeaturesMap[obsoleteKey] !== undefined) {
                    delete newFeaturesMap[obsoleteKey];
                    featuresChanged = true;
                }
            });

            // If any previously existing custom feature was removed from customFeatures, turn it OFF
            const activeCustomKeys = new Set(customFeatures);
            const knownKeys = new Set(FEATURE_DEFS.map(f => f.key));
            if (engine.features) {
                Object.keys(engine.features).forEach(k => {
                    if (!knownKeys.has(k) && !IGNORED_LEGACY_FEATURE_KEYS.has(k)) {
                        if (!activeCustomKeys.has(k) && newFeaturesMap[k] !== 'FEATURE_STATE_OFF') {
                            newFeaturesMap[k] = 'FEATURE_STATE_OFF';
                            featuresChanged = true;
                        }
                    }
                });
            }

            const mobileEnabled = features['mobile-app-access'];
            const disableMobileState = mobileEnabled ? 'FEATURE_STATE_OFF' : 'FEATURE_STATE_ON';
            const mobileState = mobileEnabled ? 'FEATURE_STATE_ON' : 'FEATURE_STATE_OFF';

            if (newFeaturesMap['disable-mobile-app-access'] !== disableMobileState) {
                newFeaturesMap['disable-mobile-app-access'] = disableMobileState;
                featuresChanged = true;
            }

            if (newFeaturesMap['mobile-app-access'] !== mobileState) {
                newFeaturesMap['mobile-app-access'] = mobileState;
                featuresChanged = true;
            }

            const qrCodeEnabled = features['qr-code-widget'];
            const qrState = qrCodeEnabled ? 'FEATURE_STATE_ON' : 'FEATURE_STATE_OFF';
            if (newFeaturesMap['enable-qr-code-widget'] !== qrState) {
                newFeaturesMap['enable-qr-code-widget'] = qrState;
                featuresChanged = true;
            }

            if (featuresChanged) {
                payload.features = newFeaturesMap;
                updateMask.push('features');
            }

            const newModelConfigsMap: Record<string, string> = { ...engine.modelConfigs };
            let modelsChanged = false;
            const internalModelIdSet = new Set(
                dynamicModels
                    .filter(m => (m.visibility ?? (m.isPreview ? 'PREVIEW' : 'GA')) === 'INTERNAL')
                    .map(m => m.id),
            );

            Object.entries(modelConfigs).forEach(([key, isEnabled]) => {
                if (googleInternalEnrollment === false && internalModelIdSet.has(key)) {
                    return;
                }
                const newState = isEnabled ? 'MODEL_ENABLED' : 'MODEL_DISABLED';
                if (newModelConfigsMap[key] !== newState) {
                    newModelConfigsMap[key] = newState;
                    modelsChanged = true;
                }
            });

            if (modelsChanged) {
                payload.modelConfigs = newModelConfigsMap;
                updateMask.push('modelConfigs');
            }

            if (!qrCodeEnabled && engine.mobileDeeplinkUrl) {
                payload.mobileDeeplinkUrl = '';
                updateMask.push('mobileDeeplinkUrl');
            }

            // Fail loudly rather than letting the API layer silently strip GOOGLE_INTERNAL
            // fields (which would report success while saving nothing). Runs before any write.
            const blockedFields = updateMask.filter(isGoogleInternalEngineField);
            if (blockedFields.length > 0 && googleInternalEnrollment === false) {
                throw new Error(
                    `This project is not enrolled in GOOGLE_INTERNAL visibility, so these Engine fields cannot be saved: ${blockedFields.join(', ')}. Revert them to save your other changes.`,
                );
            }

            let idpChanged = false;
            if (idpData.idpType !== originalIdpData.idpType || idpData.workforcePoolName !== originalIdpData.workforcePoolName) {
                await api.updateAclConfig({
                    idpConfig: {
                        idpType: idpData.idpType,
                        ...(idpData.idpType === 'THIRD_PARTY' && idpData.workforcePoolName
                            ? { externalIdpConfig: { workforcePoolName: idpData.workforcePoolName } }
                            : {})
                    }
                }, config);
                idpChanged = true;
            }

            let widgetChanged = false;
            let latestWidgetConfig = widgetConfig;
            if (widgetConfig && originalWidgetConfig) {
                const currentProvider = idpData.idpType === 'THIRD_PARTY'
                    ? (widgetConfig.accessSettings?.workforceIdentityPoolProvider || '')
                    : '';
                const origProvider = originalWidgetConfig.accessSettings?.workforceIdentityPoolProvider || '';
                const currentEnableWebApp = formData.enableWebApp;
                const origEnableWebApp = originalWidgetConfig.accessSettings?.enableWebApp || false;

                const currentAutocomplete = formData.enableAutocomplete;
                const origAutocomplete = originalWidgetConfig.uiSettings?.enableAutocomplete || false;

                const currentFeedback = formData.enableQualityFeedback;
                const origFeedback = originalWidgetConfig.uiSettings?.enableQualityFeedback || false;

                const currentSourceAdminDisplayName = formData.sourceAdminDisplayNameEnabled;
                const origSourceAdminDisplayName = originalWidgetConfig.uiSettings?.sourceAdminDisplayNameEnabled || false;

                const currentPeopleSearch = formData.enablePeopleSearch;
                const origPeopleSearch = originalWidgetConfig.uiSettings?.enablePeopleSearch || false;

                const currentDisableUserEvents = formData.disableUserEventsCollection;
                const origDisableUserEvents = originalWidgetConfig.uiSettings?.disableUserEventsCollection || false;

                const accessSettingsChanged = currentProvider !== origProvider || currentEnableWebApp !== origEnableWebApp;
                const uiSettingsTogglesChanged =
                    currentAutocomplete !== origAutocomplete ||
                    currentFeedback !== origFeedback ||
                    currentSourceAdminDisplayName !== origSourceAdminDisplayName ||
                    currentPeopleSearch !== origPeopleSearch ||
                    currentDisableUserEvents !== origDisableUserEvents;
                const uiSettingsChanged = uiSettingsTogglesChanged || modelsChanged;

                if (widgetConfigUnavailable && uiSettingsTogglesChanged) {
                    throw new Error(
                        'Cannot update Widget UI settings because the existing WidgetConfig could not be loaded (getWidgetConfig failed). Refresh the page before modifying UI settings to avoid overwriting existing configuration.',
                    );
                }

                const canWriteUiSettings = uiSettingsChanged && !widgetConfigUnavailable;

                if (accessSettingsChanged || canWriteUiSettings) {
                    const updatePayload: Record<string, unknown> = {};
                    const widgetMask: string[] = [];

                    if (accessSettingsChanged) {
                        updatePayload.accessSettings = {
                            ...widgetConfig.accessSettings,
                            enableWebApp: currentEnableWebApp,
                            workforceIdentityPoolProvider: currentProvider || null
                        };
                        widgetMask.push('accessSettings');
                    }
                    if (canWriteUiSettings) {
                        updatePayload.uiSettings = {
                            ...widgetConfig.uiSettings,
                            enableAutocomplete: currentAutocomplete,
                            enableQualityFeedback: currentFeedback,
                            sourceAdminDisplayNameEnabled: currentSourceAdminDisplayName,
                            enablePeopleSearch: currentPeopleSearch,
                            disableUserEventsCollection: currentDisableUserEvents,
                            modelConfigs: newModelConfigsMap
                        };
                        widgetMask.push('uiSettings');
                    }

                    const updatedWidget = await api.updateWidgetConfig(engine.name, updatePayload, widgetMask, config);
                    setWidgetConfig(updatedWidget);
                    latestWidgetConfig = updatedWidget;
                    widgetChanged = true;
                }
            }

            if (updateMask.length === 0 && !idpChanged && !widgetChanged) {
                setSuccess("No changes detected.");
                setTimeout(() => setSuccess(null), 3000);
                setIsSubmitting(false);
                return;
            }

            if (updateMask.length > 0) {
                const updatedEngine = await api.updateEngine(engine.name, payload, updateMask, config);
                onUpdateSuccess(updatedEngine);
            }

            if (idpChanged) {
                setOriginalIdpData(idpData);
            }

            if (widgetChanged && latestWidgetConfig) {
                setOriginalWidgetConfig(JSON.parse(JSON.stringify(latestWidgetConfig)));
            }

            setSuccess("Engine updated successfully!");
            setTimeout(() => setSuccess(null), 3000);

        } catch (err: unknown) {
            setError(toErrorMessage(err) || 'Failed to update engine.');
        } finally {
            setIsSubmitting(false);
        }
    };

    const activeMobileLink = engine.mobileDeeplinkUrl || getConstructedDeeplinkUrl();

    return {
        formData,
        features,
        modelConfigs,
        idpData,
        widgetConfig,
        widgetConfigUnavailable,
        isLoadingIdp,
        idpProviders,
        isSubmitting,
        error,
        success,
        showLegacyModels,
        projectLicenseConfigs,
        allDynamicFeatures,
        dynamicModels,
        legacyModels,
        activeMobileLink,
        isSobiLocked,
        engineControls,
        engineControlErrors,
        googleInternalEnrollment,
        handleEngineControlChange,
        handleFeaturePolicyChange,
        isSupportedIdpForQrCode: isSupportedIdpForQrCode(),
        isSubscriptionTierActive,
        handleChange,
        handleFeatureChange,
        handleModelChange,
        handleIdpChange,
        handleSelectProvider,
        handleSubmit,
        handleAddCustomFeature,
        handleRemoveCustomFeature,
        handleAddCustomModel,
        setFeatures,
        setModelConfigs,
        setShowLegacyModels,
    };
}
