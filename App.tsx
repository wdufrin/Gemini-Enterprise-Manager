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

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { HashRouter, useLocation, useNavigate } from 'react-router-dom';
import { GlobalDebugProvider } from './context/GlobalDebugContext';
import { ToastProvider } from './context/ToastContext';
import Sidebar from './components/Sidebar';
import ErrorBoundary from './components/ErrorBoundary';
import Spinner from './components/Spinner';
import { pageToRoute, routeToPage } from './utils/routeUtils';
import { Page, ReasoningEngine, UserProfile, ServiceAgentValidation, UserPermissionsValidation, ProjectEnrollmentStatus } from './types';
import { ProjectEnrollmentProvider, useProjectEnrollment } from './context/ProjectEnrollmentContext';
import { WorkspaceScopeProvider } from './context/WorkspaceScopeContext';
import SaasAppShell from './components/saas/SaasAppShell';
import AccessTokenInput from './components/AccessTokenInput';
import { initGapiClient } from './services/gapiService';
import * as api from './services/apiService';
import { probeProjectEnrollment, clearCachedProjectEnrollment } from './services/api/project';
import Breadcrumbs from './components/Breadcrumbs';
import HeaderProjectInput from './components/HeaderProjectInput';
import HelpButton from './components/HelpButton';
import { AppRoutes } from './components/layout/AppRoutes';
import { AppModals } from './components/layout/AppModals';
import { AuthWelcomeScreen, DEFAULT_GOOGLE_CLIENT_ID } from './components/auth/AuthWelcomeScreen';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { FeedbackModal } from './components/FeedbackModal';

import { toErrorMessage } from './utils/errors';

interface GoogleTokenResponse {
  access_token: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken: (options?: { prompt?: string; hint?: string }) => void;
  callback?: (response: GoogleTokenResponse) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (response: GoogleTokenResponse) => void;
          }) => GoogleTokenClient;
        };
      };
    };
  }
}

const SaasShellGate: React.FC<{
  projectId: string;
  projectNumber: string;
  accessToken: string;
  userProfile: UserProfile | null;
  onSetProjectNumber: (projectNumber: string) => void;
  onSetAccessToken: (token: string) => void;
  onSignOut: () => void;
  onNavigateStandardPage: (page: Page, context?: unknown) => void;
  children: React.ReactNode;
}> = ({
  projectId,
  projectNumber,
  accessToken,
  userProfile,
  onSetProjectNumber,
  onSetAccessToken,
  onSignOut,
  onNavigateStandardPage,
  children,
}) => {
  const { isGeminiAgentSaas, showAllSidebarTabs, setShowAllSidebarTabs } = useProjectEnrollment();

  if (isGeminiAgentSaas && !showAllSidebarTabs) {
    return (
      <SaasAppShell
        projectId={projectId}
        projectNumber={projectNumber}
        accessToken={accessToken}
        userProfile={userProfile}
        onSetProjectNumber={onSetProjectNumber}
        onSetAccessToken={onSetAccessToken}
        onSignOut={onSignOut}
        onSwitchToStandardUi={() => setShowAllSidebarTabs(true)}
        onNavigateStandardPage={(page, ctx) => {
          setShowAllSidebarTabs(true);
          onNavigateStandardPage(page, ctx);
        }}
      />
    );
  }

  return <>{children}</>;
};

const InnerApp: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const currentPage = useMemo(() => routeToPage(location.pathname), [location.pathname]);
  const [pageContext, setPageContext] = useState<unknown>(null);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isFeedbackModalOpen, setIsFeedbackModalOpen] = useState(false);

  // Global Cmd+K / Ctrl+K shortcut for Command Palette
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Auto-redirect root or unrecognized route to /agents, or normalize legacy /v_* views to /observability?view=*
  useEffect(() => {
    if (location.pathname === '/' || !location.pathname) {
      navigate('/agents', { replace: true });
    } else if (location.pathname.startsWith('/v_')) {
      const viewId = location.pathname.slice(1);
      navigate(`/observability?view=${encodeURIComponent(viewId)}`, { replace: true });
    } else if (location.pathname === '/catalog') {
      navigate('/agents', { replace: true });
    } else if (location.pathname === '/connectors') {
      navigate('/datastores?tab=connectors', { replace: true });
    } else if (location.pathname === '/vanity-urls' || location.pathname === '/domains' || location.pathname === '/custom-domains') {
      navigate('/assistant?tab=customize', { replace: true });
    }
  }, [location.pathname, navigate]);

  const [accessToken, setAccessToken] = useState<string>('');
  const [projectNumber, setProjectNumber] = useState<string>(() => sessionStorage.getItem('agentspace-projectNumber') || '');
  const [projectId, setProjectId] = useState<string>(() => sessionStorage.getItem('agentspace-projectId') || '');

  // SSO State
  const [googleClientId, setGoogleClientId] = useState<string>('');
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const userEmailRef = useRef<string | null>(null);
  const accessTokenRef = useRef<string>('');
  const projectNumberRef = useRef<string>(projectNumber);
  const projectIdRef = useRef<string>(projectId);
  const tokenClient = useRef<GoogleTokenClient | null>(null);
  const tokenExpiryRef = useRef<number | null>(null);
  const isRenewingRef = useRef<boolean>(false);

  useEffect(() => {
    accessTokenRef.current = accessToken;
  }, [accessToken]);

  useEffect(() => {
    projectNumberRef.current = projectNumber;
    projectIdRef.current = projectId;
  }, [projectNumber, projectId]);

  // Load client ID from storage, env variables, or config.json
  useEffect(() => {
    const storedClientId = localStorage.getItem('custom-google-client-id');
    if (storedClientId) {
      setGoogleClientId(storedClientId);
      return;
    }

    const viteEnvClientId = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_GOOGLE_CLIENT_ID;
    if (viteEnvClientId) {
      setGoogleClientId(viteEnvClientId);
      return;
    }

    fetch('/config.json')
      .then((res) => res.json())
      .then((data) => {
        if (data && data.GOOGLE_CLIENT_ID) {
          setGoogleClientId(data.GOOGLE_CLIENT_ID);
        } else {
          setGoogleClientId(DEFAULT_GOOGLE_CLIENT_ID);
        }
      })
      .catch(() => {
        setGoogleClientId(DEFAULT_GOOGLE_CLIENT_ID);
      });
  }, []);

  // State for the initialization and login flow
  const [isGapiInitialized, setIsGapiInitialized] = useState(false);
  const [isGapiReady, setIsGapiReady] = useState(false);
  const [isGapiLoading, setIsGapiLoading] = useState(false);
  const [isTokenValidating, setIsTokenValidating] = useState(false);
  const [gapiError, setGapiError] = useState<string | null>(null);

  // State for API validation check
  const [isApiValidationLoading, setIsApiValidationLoading] = useState(false);
  const [apiValidationResult, setApiValidationResult] = useState<{ enabled: string[]; disabled: string[] } | null>(null);
  const [serviceAgentValidation, setServiceAgentValidation] = useState<ServiceAgentValidation | null>(null);
  const [userPermissionsValidation, setUserPermissionsValidation] = useState<UserPermissionsValidation | null>(null);
  const [projectEnrollment, setProjectEnrollment] = useState<ProjectEnrollmentStatus | null>(null);
  const [isGrantingServiceAgent, setIsGrantingServiceAgent] = useState(false);
  const [serviceAgentActionFeedback, setServiceAgentActionFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // State for enabling APIs
  const [apisToEnable, setApisToEnable] = useState<Set<string>>(new Set());
  const [isApiEnablingLoading, setIsApiEnablingLoading] = useState(false);
  const [apiEnablementLogs, setApiEnablementLogs] = useState<string[]>([]);

  // State for modals
  const [infoModalKey, setInfoModalKey] = useState<string | null>(null);
  const [directQueryEngine, setDirectQueryEngine] = useState<ReasoningEngine | null>(null);

  // State for in-flight re-authentication
  const [showReauthModal, setShowReauthModal] = useState(false);

  // Global Build Monitoring State
  const [activeBuilds, setActiveBuilds] = useState<{ id: string; projectId: string }[]>(() => {
    try {
      const saved = sessionStorage.getItem('active_cloud_builds');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const handleBuildTriggered = useCallback((buildId: string, buildProjectId?: string) => {
    const targetProject = buildProjectId || projectId || projectNumber;
    setActiveBuilds((prev) => {
      if (prev.some((b) => b.id === buildId)) return prev;
      const updated = [...prev, { id: buildId, projectId: targetProject }];
      sessionStorage.setItem('active_cloud_builds', JSON.stringify(updated));
      return updated;
    });
  }, [projectId, projectNumber]);

  const handleRemoveBuild = useCallback((buildId: string) => {
    setActiveBuilds((prev) => {
      const updated = prev.filter((b) => b.id !== buildId);
      sessionStorage.setItem('active_cloud_builds', JSON.stringify(updated));
      return updated;
    });
  }, []);

  const handleSignOut = useCallback(() => {
    accessTokenRef.current = '';
    setAccessToken('');
    setUserProfile(null);
    userEmailRef.current = null;
    tokenExpiryRef.current = null;
    setIsGapiReady(false);
    setIsGapiInitialized(false);
    setApiValidationResult(null);
    setServiceAgentValidation(null);
    setUserPermissionsValidation(null);
    setProjectEnrollment(null);
    clearCachedProjectEnrollment();
    sessionStorage.removeItem('agentspace-accessToken');
    sessionStorage.removeItem('agentspace-userProfile');
  }, []);

  const renewTokenSilently = useCallback(async (): Promise<string | null> => {
    if (isRenewingRef.current) return null;
    const client = tokenClient.current;
    if (!client) return null;
    isRenewingRef.current = true;

    return new Promise<string | null>((resolve) => {
      try {
        const originalCallback = client.callback;
        client.callback = (response: GoogleTokenResponse) => {
          client.callback = originalCallback;
          isRenewingRef.current = false;
          if (response.error) {
            console.warn('[SSO] Silent token renewal failed:', response.error);
            resolve(null);
          } else if (response.access_token) {
            const expiresIn = response.expires_in ? Number(response.expires_in) : 3600;
            tokenExpiryRef.current = Date.now() + expiresIn * 1000;
            accessTokenRef.current = response.access_token;
            setAccessToken(response.access_token);
            // Pure in-memory storage: Never write access token to sessionStorage!
            initGapiClient(response.access_token).catch((err) => {
              console.warn('[SSO] Reinitializing gapi client with refreshed token failed:', err);
            });
            setIsGapiReady(true);
            resolve(response.access_token);
          } else {
            resolve(null);
          }
        };
        client.requestAccessToken({
          prompt: '',
          hint: userEmailRef.current || undefined,
        });
      } catch (err) {
        console.warn('[SSO] Error requesting silent token:', err);
        isRenewingRef.current = false;
        resolve(null);
      }
    });
  }, []);

  useEffect(() => {
    const unsubscribe = api.onAuthExpired(async () => {
      // If we have a Google Identity Services token client, attempt silent refresh first
      if (tokenClient.current) {
        try {
          const freshToken = await renewTokenSilently();
          if (freshToken) {
            return;
          }
        } catch (err) {
          console.warn('[SSO] Silent renewal attempt threw:', err);
        }
      }
      setShowReauthModal(true);
    });
    return unsubscribe;
  }, [renewTokenSilently]);

  const handleSetAccessToken = useCallback(async (token: string) => {
    accessTokenRef.current = token;
    setAccessToken(token);
    // Pure in-memory storage: Never write access token to sessionStorage!
    // Defensively purge any legacy token that may exist in storage
    sessionStorage.removeItem('agentspace-accessToken');

    if (token) {
      setIsTokenValidating(true);
      setGapiError(null);
      try {
        await initGapiClient(token);
        setIsGapiReady(true);
      } catch (err: unknown) {
        setGapiError(`Token configuration failed: ${toErrorMessage(err)}`);
        setIsGapiReady(false);
      } finally {
        setIsTokenValidating(false);
      }
    } else {
      setIsGapiReady(false);
    }
  }, []);

  const handleGoogleSignIn = useCallback(() => {
    if (tokenClient.current) {
      setGapiError(null);
      setIsGapiLoading(true);
      tokenClient.current.requestAccessToken({ prompt: 'consent' });
    } else {
      setGapiError('Google Identity Services client is not initialized. Please check your OAuth Client ID.');
    }
  }, []);

  const initGoogleClient = useCallback(() => {
    if (!googleClientId) return;
    if (typeof window.google === 'undefined' || !window.google.accounts || !window.google.accounts.oauth2) {
      setGapiError('Google Identity Services script not loaded. Refresh or check network connectivity.');
      return;
    }

    try {
      tokenClient.current = window.google.accounts.oauth2.initTokenClient({
        client_id: googleClientId,
        scope:
          'https://www.googleapis.com/auth/cloud-platform ' +
          'https://www.googleapis.com/auth/userinfo.profile ' +
          'https://www.googleapis.com/auth/userinfo.email',
        callback: async (tokenResponse: GoogleTokenResponse) => {
          setIsGapiLoading(false);
          if (tokenResponse.error !== undefined) {
            setGapiError(`Sign-in failed: ${tokenResponse.error}`);
            return;
          }

          const token = tokenResponse.access_token;
          const expiresIn = tokenResponse.expires_in ? Number(tokenResponse.expires_in) : 3600;
          tokenExpiryRef.current = Date.now() + expiresIn * 1000;

          handleSetAccessToken(token);

          try {
            const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
              headers: { Authorization: `Bearer ${token}` },
            });
            const profile = await res.json();
            setUserProfile({
              name: profile.name,
              email: profile.email,
              picture: profile.picture,
            });
            userEmailRef.current = profile.email || null;
            sessionStorage.setItem('agentspace-userProfile', JSON.stringify(profile));
          } catch (e) {
            console.warn('Failed to fetch user profile:', e);
          }
        },
      });

      // On initial load or page reload, if user was previously signed in via SSO,
      // silently request a fresh access token directly into memory
      if (userEmailRef.current && !accessTokenRef.current) {
        setIsGapiLoading(true);
        renewTokenSilently()
          .then((freshToken) => {
            setIsGapiLoading(false);
            if (freshToken) {
              const savedProject = sessionStorage.getItem('agentspace-projectNumber');
              if (savedProject) {
                setIsGapiInitialized(true);
              }
            }
          })
          .catch((err) => {
            setIsGapiLoading(false);
            console.warn('[SSO] Initial silent token restoration failed:', err);
          });
      }
    } catch (e: unknown) {
      setGapiError(`Failed to initialize Google Sign-In client: ${toErrorMessage(e)}`);
    }
  }, [googleClientId, handleSetAccessToken, renewTokenSilently]);

  useEffect(() => {
    if (!googleClientId) return;
    if (typeof window.google !== 'undefined' && window.google.accounts) {
      initGoogleClient();
      return;
    }
    const checkGsi = setInterval(() => {
      if (typeof window.google !== 'undefined' && window.google.accounts) {
        clearInterval(checkGsi);
        initGoogleClient();
      }
    }, 100);
    return () => clearInterval(checkGsi);
  }, [initGoogleClient, googleClientId]);

  // Restore user profile and purge any legacy tokens on initial load
  useEffect(() => {
    // Defensively purge any legacy access tokens from sessionStorage
    sessionStorage.removeItem('agentspace-accessToken');

    const savedProfile = sessionStorage.getItem('agentspace-userProfile');
    if (savedProfile) {
      try {
        const parsed = JSON.parse(savedProfile);
        setUserProfile(parsed);
        userEmailRef.current = parsed.email || null;
      } catch (e) {
        console.warn('Failed to parse saved user profile', e);
      }
    }
  }, []);

  // Dev-only in-memory tab sync (never persisted to storage, tree-shaken out of production builds):
  // allows fresh local-dev tabs in the same browser profile to inherit an active signed-in session.
  useEffect(() => {
    const isDev = Boolean((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV);
    if (!isDev || typeof BroadcastChannel === 'undefined') return;

    const channel = new BroadcastChannel('gem-dev-session-sync');
    channel.onmessage = (event: MessageEvent) => {
      const data = event.data as
        | { type?: string; accessToken?: string; projectNumber?: string; projectId?: string }
        | undefined;
      if (!data?.type) return;
      if (data.type === 'REQUEST_DEV_SESSION' && accessTokenRef.current) {
        channel.postMessage({
          type: 'DEV_SESSION',
          accessToken: accessTokenRef.current,
          projectNumber: projectNumberRef.current,
          projectId: projectIdRef.current,
        });
      } else if (data.type === 'DEV_SESSION' && data.accessToken && !accessTokenRef.current) {
        void handleSetAccessToken(data.accessToken);
        if (data.projectNumber) {
          setProjectNumber(data.projectNumber);
          sessionStorage.setItem('agentspace-projectNumber', data.projectNumber);
        }
        if (data.projectId) {
          setProjectId(data.projectId);
          sessionStorage.setItem('agentspace-projectId', data.projectId);
        }
      }
    };

    if (!accessTokenRef.current) {
      channel.postMessage({ type: 'REQUEST_DEV_SESSION' });
    }

    return () => channel.close();
  }, [handleSetAccessToken]);

  // Proactive background token renewal before expiration (within 5 minutes)
  useEffect(() => {
    if (!accessToken || !tokenClient.current || !userEmailRef.current) return;
    const interval = setInterval(() => {
      if (tokenExpiryRef.current && Date.now() > tokenExpiryRef.current - 5 * 60 * 1000) {
        console.log('[SSO] Proactively renewing access token in background...');
        renewTokenSilently().catch((err) => {
          console.warn('[SSO] Proactive background renewal failed:', err);
        });
      }
    }, 60 * 1000);
    return () => clearInterval(interval);
  }, [accessToken, renewTokenSilently]);

  const handleSetProjectNumber = async (identifier: string) => {
    setProjectNumber(identifier);
    sessionStorage.setItem('agentspace-projectNumber', identifier);

    if (!identifier) {
      setProjectId('');
      setProjectEnrollment(null);
      clearCachedProjectEnrollment();
      sessionStorage.removeItem('agentspace-projectId');
      return;
    }

    try {
      const projectDetails = await api.getProject(identifier);
      setProjectNumber(projectDetails.projectNumber);
      setProjectId(projectDetails.projectId);
      sessionStorage.setItem('agentspace-projectId', projectDetails.projectId);
      setApiValidationResult(null);
      if (isGapiReady) {
        probeProjectEnrollment(projectDetails.projectId || projectDetails.projectNumber)
          .then((enrollmentStatus) => setProjectEnrollment(enrollmentStatus))
          .catch(() => {
            // probeProjectEnrollment handles per-probe errors internally
          });
      }
    } catch (e) {
      console.error('Failed to resolve project details', e);
      if (/^\d+$/.test(identifier)) {
        setProjectNumber(identifier);
      }
      if (isGapiReady) {
        probeProjectEnrollment(identifier)
          .then((enrollmentStatus) => setProjectEnrollment(enrollmentStatus))
          .catch(() => {
            // probeProjectEnrollment handles per-probe errors internally
          });
      }
    }
  };

  const handleValidateApis = async () => {
    const targetProject = projectId || projectNumber;
    if (!targetProject) return;
    setIsApiValidationLoading(true);
    setApiValidationResult(null);
    setServiceAgentValidation(null);
    setUserPermissionsValidation(null);
    setProjectEnrollment(null);
    setServiceAgentActionFeedback(null);
    setApisToEnable(new Set());
    setApiEnablementLogs([]);
    setGapiError(null);
    try {
      const result = await api.runComprehensiveProjectValidation(
        targetProject,
        projectNumber || targetProject,
      );
      setApiValidationResult(result.apis);
      setServiceAgentValidation(result.serviceAgent);
      setUserPermissionsValidation(result.userPermissions);
      if (result.enrollment) {
        setProjectEnrollment(result.enrollment);
      }
    } catch (err: unknown) {
      setGapiError(`Validation check failed: ${toErrorMessage(err)}. Ensure the Service Usage API is enabled.`);
    } finally {
      setIsApiValidationLoading(false);
    }
  };

  const handleGrantServiceAgent = async () => {
    const targetProject = projectId || projectNumber;
    if (!targetProject || !projectNumber) return;
    setIsGrantingServiceAgent(true);
    setServiceAgentActionFeedback(null);
    try {
      await api.grantDiscoveryEngineServiceAgentRole(targetProject, projectNumber, [
        'roles/aiplatform.user',
      ]);
      setServiceAgentActionFeedback({
        type: 'success',
        message:
          'Successfully assigned roles/discoveryengine.serviceAgent and roles/aiplatform.user to Discovery Engine Service Agent!',
      });
      const updatedSA = await api.checkDiscoveryEngineServiceAgent(targetProject, projectNumber);
      setServiceAgentValidation(updatedSA);
    } catch (err: unknown) {
      setServiceAgentActionFeedback({
        type: 'error',
        message: `Failed to grant Service Agent role: ${toErrorMessage(err)}. You need roles/resourcemanager.projectIamAdmin or Project Owner privileges.`,
      });
    } finally {
      setIsGrantingServiceAgent(false);
    }
  };

  const handleToggleApiToEnable = (apiName: string) => {
    setApisToEnable((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(apiName)) newSet.delete(apiName);
      else newSet.add(apiName);
      return newSet;
    });
  };

  const handleToggleAllApisToEnable = () => {
    if (apiValidationResult?.disabled) {
      if (apisToEnable.size === apiValidationResult.disabled.length) {
        setApisToEnable(new Set());
      } else {
        setApisToEnable(new Set(apiValidationResult.disabled));
      }
    }
  };

  const addEnablementLog = (log: string) => {
    setApiEnablementLogs((prev) => [...prev, `[${new Date().toLocaleTimeString()}] ${log}`]);
  };

  const handleEnableApis = async () => {
    if (apisToEnable.size === 0) return;
    setIsApiEnablingLoading(true);
    setApiEnablementLogs([]);
    setGapiError(null);

    addEnablementLog(`Starting to enable ${apisToEnable.size} API(s)...`);
    try {
      const operation = await api.batchEnableApis(projectNumber, Array.from(apisToEnable));
      addEnablementLog(`Enablement operation started: ${operation.name}`);

      let currentOperation = operation;
      while (!currentOperation.done) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        currentOperation = await api.getServiceUsageOperation(operation.name);
        addEnablementLog('Polling for operation status...');
      }

      if (currentOperation.error) {
        throw new Error(`Operation failed: ${currentOperation.error.message}`);
      }

      addEnablementLog('API enablement successful! Re-validating...');
      setApisToEnable(new Set());
      await handleValidateApis();
    } catch (err: unknown) {
      const message = `API enablement failed: ${toErrorMessage(err)}`;
      setGapiError(message);
      addEnablementLog(`ERROR: ${message}`);
    } finally {
      setIsApiEnablingLoading(false);
    }
  };

  const handleEnterApp = () => {
    if (isGapiReady && projectNumber) {
      setIsGapiInitialized(true);
    } else {
      setGapiError('Cannot enter application. Ensure the API client is initialized and a project is set.');
    }
  };

  const handleShowInfo = (infoKey: string) => {
    setInfoModalKey(infoKey);
  };

  const handleCloseInfoModal = () => {
    setInfoModalKey(null);
  };

  const handleNavigation = (page: Page, context: unknown = null) => {
    setPageContext(context);
    navigate(pageToRoute(page));
  };

  const handleMenuClick = (page: Page) => {
    setPageContext(null);
    navigate(pageToRoute(page));
  };

  const handleNavigateRoute = useCallback(
    (routeWithQuery: string) => {
      setPageContext(null);
      navigate(routeWithQuery);
    },
    [navigate]
  );

  const handleDirectQuery = (engine: ReasoningEngine) => {
    setDirectQueryEngine(engine);
  };

  if (!isGapiInitialized) {
    return (
      <AuthWelcomeScreen
        isGapiReady={isGapiReady}
        isGapiLoading={isGapiLoading}
        isTokenValidating={isTokenValidating}
        gapiError={gapiError}
        accessToken={accessToken}
        googleClientId={googleClientId}
        setGoogleClientId={setGoogleClientId}
        userProfile={userProfile}
        projectNumber={projectNumber}
        onGoogleSignIn={handleGoogleSignIn}
        onSetAccessToken={handleSetAccessToken}
        onSignOut={handleSignOut}
        onSetProjectNumber={handleSetProjectNumber}
        onValidateApis={handleValidateApis}
        onEnterApp={handleEnterApp}
        isApiValidationLoading={isApiValidationLoading}
        apiValidationResult={apiValidationResult}
        serviceAgentValidation={serviceAgentValidation}
        userPermissionsValidation={userPermissionsValidation}
        projectEnrollment={projectEnrollment}
        isGrantingServiceAgent={isGrantingServiceAgent}
        serviceAgentActionFeedback={serviceAgentActionFeedback}
        onGrantServiceAgent={handleGrantServiceAgent}
        apisToEnable={apisToEnable}
        onToggleApiToEnable={handleToggleApiToEnable}
        onToggleAllApisToEnable={handleToggleAllApisToEnable}
        isApiEnablingLoading={isApiEnablingLoading}
        onEnableApis={handleEnableApis}
        apiEnablementLogs={apiEnablementLogs}
      />
    );
  }

  return (
    <ProjectEnrollmentProvider
      projectId={projectId}
      projectNumber={projectNumber}
      isGapiReady={isGapiReady}
      initialEnrollment={projectEnrollment}
    >
      <WorkspaceScopeProvider projectKey={projectId || projectNumber}>
      <SaasShellGate
        projectId={projectId}
        projectNumber={projectNumber}
        accessToken={accessToken}
        userProfile={userProfile}
        onSetProjectNumber={handleSetProjectNumber}
        onSetAccessToken={handleSetAccessToken}
        onSignOut={handleSignOut}
        onNavigateStandardPage={handleNavigation}
      >
      <div className="flex h-screen w-full overflow-hidden bg-[#0b0f19] text-gray-100 font-sans">
        <a
          href="#main-workspace"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[200] focus:px-4 focus:py-2 focus:bg-blue-600 focus:text-white focus:text-xs focus:font-semibold focus:rounded-lg focus:shadow-2xl"
        >
          Skip to main content
        </a>
        <Sidebar
          currentPage={currentPage}
          setCurrentPage={handleMenuClick}
          onNavigateRoute={handleNavigateRoute}
          activeSearch={location.search}
          onShowInfo={handleShowInfo}
          isCollapsed={isSidebarCollapsed}
          onToggleCollapse={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
          onOpenFeedback={() => setIsFeedbackModalOpen(true)}
          isMobileOpen={isMobileSidebarOpen}
          onCloseMobile={() => setIsMobileSidebarOpen(false)}
          userProfile={userProfile}
          hasAccessToken={Boolean(accessToken)}
          onSignOut={handleSignOut}
        />
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          <header className="bg-gray-900/95 border-b border-gray-800 px-3 sm:px-4 h-14 flex items-center justify-between gap-2 sm:gap-3 shrink-0">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setIsMobileSidebarOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden p-1.5 rounded-lg text-gray-300 hover:text-white hover:bg-gray-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 shrink-0"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
              <Breadcrumbs currentPage={currentPage} context={pageContext} onSelectPage={handleMenuClick} />
              <div className="h-4 w-px bg-gray-800 hidden md:block shrink-0" aria-hidden="true" />
              <HeaderProjectInput
                projectId={projectId}
                projectNumber={projectNumber}
                onChange={handleSetProjectNumber}
              />
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setIsCommandPaletteOpen(true)}
                aria-label="Open Command Palette"
                title="Quick Switcher (⌘K / Ctrl+K)"
                className="flex items-center gap-2 px-2.5 py-1.5 bg-gray-800/80 hover:bg-gray-750 border border-gray-700 hover:border-gray-600 rounded-lg text-xs text-gray-300 hover:text-white transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap shrink-0"
              >
                <svg className="w-3.5 h-3.5 text-blue-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                <span className="hidden md:inline">Jump to...</span>
                <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono bg-gray-900 border border-gray-700 rounded text-gray-400">
                  ⌘K
                </kbd>
              </button>
              <button
                type="button"
                onClick={() => setIsFeedbackModalOpen(true)}
                aria-label="Report Issue or Feedback"
                title="Report Issue or Feedback (PII-Sanitized GitHub Issue)"
                className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 text-gray-400 hover:text-white rounded-lg hover:bg-gray-800 transition-colors border border-transparent hover:border-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap shrink-0"
              >
                <svg className="w-4 h-4 text-blue-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M7 8h10M7 12h4m1 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-3l-4 4z"
                  />
                </svg>
                <span className="hidden 2xl:inline text-xs font-medium text-gray-300">Feedback</span>
              </button>
              <HelpButton onNavigateToPage={handleMenuClick} />
              <div className="h-5 w-px bg-gray-800 mx-0.5 hidden md:block" aria-hidden="true"></div>
              <div className="hidden sm:block">
                <AccessTokenInput
                  accessToken={accessToken}
                  setAccessToken={handleSetAccessToken}
                  userProfile={userProfile}
                  onSignOut={handleSignOut}
                />
              </div>
            </div>
          </header>
          <main id="main-workspace" tabIndex={-1} key={currentPage} className="flex-1 overflow-y-auto overflow-x-hidden custom-scrollbar p-3 sm:p-4 xl:p-6 relative focus:outline-none">
            <ErrorBoundary boundaryName={currentPage} resetKey={currentPage}>
              <React.Suspense
                fallback={
                  <div className="flex flex-col items-center justify-center p-16 text-gray-400 gap-3">
                    <Spinner className="h-10 w-10" />
                    <span className="text-sm font-medium text-gray-300">
                      Loading module...
                    </span>
                  </div>
                }
              >
                <AppRoutes
                  currentPage={currentPage}
                  pageContext={pageContext}
                  projectNumber={projectNumber}
                  projectId={projectId}
                  accessToken={accessToken}
                  userProfile={userProfile}
                  onSetProjectNumber={handleSetProjectNumber}
                  onNavigate={handleNavigation}
                  onDirectQuery={handleDirectQuery}
                  onBuildTriggered={handleBuildTriggered}
                />
              </React.Suspense>
            </ErrorBoundary>
          </main>
        </div>
      </div>
      </SaasShellGate>

      <CommandPaletteModal
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        currentPage={currentPage}
        onNavigate={handleMenuClick}
        onNavigateRoute={handleNavigateRoute}
        isSidebarCollapsed={isSidebarCollapsed}
        onToggleSidebar={() => setIsSidebarCollapsed((prev) => !prev)}
        onOpenFeedback={() => setIsFeedbackModalOpen(true)}
      />

      <FeedbackModal
        isOpen={isFeedbackModalOpen}
        onClose={() => setIsFeedbackModalOpen(false)}
        currentPage={currentPage}
        projectId={projectId}
        projectNumber={projectNumber}
      />

      <AppModals
        activeBuilds={activeBuilds}
        onRemoveBuild={handleRemoveBuild}
        infoModalKey={infoModalKey}
        onCloseInfoModal={handleCloseInfoModal}
        directQueryEngine={directQueryEngine}
        onCloseDirectQuery={() => setDirectQueryEngine(null)}
        projectNumber={projectNumber}
        accessToken={accessToken}
        userProfile={userProfile}
        showReauthModal={showReauthModal}
        onCloseReauthModal={() => setShowReauthModal(false)}
        hasTokenClient={!!tokenClient.current}
        onGoogleSignIn={handleGoogleSignIn}
        onSetAccessToken={handleSetAccessToken}
      />
      </WorkspaceScopeProvider>
    </ProjectEnrollmentProvider>
  );
};

const App: React.FC = () => {
  return (
    <GlobalDebugProvider>
      <ToastProvider>
        <HashRouter>
          <InnerApp />
        </HashRouter>
      </ToastProvider>
    </GlobalDebugProvider>
  );
};

export default App;
