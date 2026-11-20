# Connectors Authentication Guide

This guide explains how to obtain the necessary refresh tokens for setting up third-party data connectors in Discovery Engine using `curl`.

## Atlassian Connectors (Jira / Confluence)

To get a long-lived refresh token for non-interactive authentication:
1. Ensure your app in the [Atlassian Developer Console](https://developer.atlassian.com/console/myapps/) has the **`offline_access`** scope enabled.
2. Visit the authorization URL in your browser to get a code (ensure you use a valid redirect URI configured in your app):
   ```text
   https://auth.atlassian.com/authorize?audience=api.atlassian.com&client_id=YOUR_CLIENT_ID&scope=read%3Ajira-work%20offline_access&redirect_uri=YOUR_REDIRECT_URI&state=random_string&response_type=code&prompt=consent
   ```
3. Exchange the code for tokens using a `curl` command:
   ```bash
   curl --request POST \
     --url 'https://auth.atlassian.com/oauth/token' \
     --header 'Content-Type: application/json' \
     --data '{
       "grant_type": "authorization_code",
       "client_id": "YOUR_CLIENT_ID",
       "client_secret": "YOUR_CLIENT_SECRET",
       "code": "THE_CODE",
       "redirect_uri": "YOUR_REDIRECT_URI"
     }'
   ```
4. The response will contain the `refresh_token`.

## Microsoft Connectors (SharePoint / Teams / Outlook)

To get a refresh token for Microsoft connectors:
1. **Ensure `offline_access` scope**: When registering the app or constructing the authorization URL, ensure the `offline_access` scope is included.
2. **Get Authorization Code**: Visit the following URL in your browser:
   ```text
   https://login.microsoftonline.com/{YOUR_TENANT_ID}/oauth2/v2.0/authorize?client_id=YOUR_CLIENT_ID&response_type=code&redirect_uri=YOUR_REDIRECT_URI&response_mode=query&scope=offline_access%20https%3A%2F%2Fgraph.microsoft.com%2F.default&state=12345
   ```
   *Note: Replace `{YOUR_TENANT_ID}` in the path with your actual Tenant ID.*
3. **Exchange Code for Tokens**:
   ```bash
   curl -X POST https://login.microsoftonline.com/{YOUR_TENANT_ID}/oauth2/v2.0/token \
     -d "client_id=YOUR_CLIENT_ID" \
     -d "scope=offline_access https://graph.microsoft.com/.default" \
     -d "code=THE_CODE_FROM_STEP_2" \
     -d "redirect_uri=YOUR_REDIRECT_URI" \
     -d "grant_type=authorization_code" \
     -d "client_secret=YOUR_CLIENT_SECRET"
   ```
4. The response will contain the `refresh_token`.

## BYO-MCP (`custom_mcp`) Connectors & RFC 6901 Citation Mappings

For custom Model Context Protocol (`custom_mcp`) connectors managed in **Connectors & Data Stores → Enterprise Connectors → Details → Configuration (`BYOMCP Settings & JSON`)** (`BYOMCPConfigTab.tsx`):

1. **Authentication & Private Networking (`AuthSettingsSection.tsx`)**:
   - Configure OAuth 2.0 credentials (`client_id`, `client_secret`, `auth_uri`, `token_uri`, optional **PKCE** `pkce_support_enabled` and **HTTP Basic Secret Override** `client_secret_basic_override`), Bearer Token, or IAM auth (`roles/run.invoker` granted to `service-{PROJECT_NUMBER}@gcp-sa-discoveryengine.iam.gserviceaccount.com`).
   - Optionally configure **Agent Gateway Private Egress** (`use_agent_gateway_egress`, `agent_gateway_engine`, `egress_fqdns`), **Service Directory** (`actionConfig.serviceName`), or **Static IP Routing** in `AdvancedParamsSection.tsx`.
   - Click **Fetch Tools** (or **Refresh Tools from MCP** on Diagnostics) to invoke JSON-RPC 2.0 `tools/list` (or native `:refreshDataConnectorTools` when enrolled) against your MCP endpoint and populate `dynamicTools` and `bapConfig.enabledActions`.
2. **Agent Guidelines & Domain Presets (`actionConfig.actionParams`)**:
   - Use **Agent Guidelines** (`AgentGuidelinesSection.tsx`) — with **`✨ Auto-Generate from Tools`** and **4 domain Templates** — or the **BYOMCP Descriptions & Instructions Advisor** in `AssistantEvaluationModal.tsx` (`✨ Tailor with Gemini`) to configure `mcp_server_description` and `mcp_agent_instructions`.
   - Saving routing metadata executes a credential-safe `PATCH` targeting **`actionConfig.actionParams`** (`updateMask=action_config.action_params`) via `sanitizeByomcpActionParamsForPatch`, stripping write-only/masked OAuth credentials (`client_id`, `client_secret`, `refresh_token`, `access_token`) so masked `"*****"` secrets are never overwritten.
3. **Discovered Tools & RFC 6901 Citation Mappings**:
   - **Discovered Tools (`DiscoveredToolsSection.tsx`)**: Inspect MCP tool annotations (`Read-Only`, `Destructive`, `Idempotent`, `Open-World`, `HITL`), toggle enabled tools (`Enable All` / `Disable All` / per-tool switch), and launch inline citation rules (`+ Citations` / `Edit Citations`).
   - **RFC 6901 JSON Pointer Citation Mappings (`actionConfig.actionParams.citation_mappings`)**: Configure up to 101 per-tool or default (`""`) rules in `CitationMappingsSection.tsx` with `items` (with `Root ("")` toggle), **`uri`** (required), `title`, `snippet`, and `id` pointers, plus **Auto-Discover from Live Tool** and **Test in Preview**.

## 159-Connector Validation & Readiness Checklist

For all **159 enterprise connector profiles** (`1,352` validation items and `433` automated diagnostic probes across 5 JSON catalog files under `components/connectors/checklist/catalog/`), open **Connectors & Data Stores (`/datastores?tab=connectors`) → Details → Validation Checklist**, or see [CONNECTOR_VALIDATION_CATALOG.md](./CONNECTOR_VALIDATION_CATALOG.md) and [CONNECTOR_VALIDATION_REVIEW.md](./CONNECTOR_VALIDATION_REVIEW.md).

