# Gemini Enterprise Manager - SWE Expert Reviewer Agents

This document defines the persistent SWE Expert Reviewer Agents configured for forensic code audits of Gemini Enterprise Manager (`GEM`).

These agents are registered globally in `~/.gemini/config/agents/` and backed by the `gem-tab-audit` skill in `~/.gemini/config/skills/gem-tab-audit/SKILL.md`.

---

## Core Operational Directives

### 1. Tabula Rasa (Zero Memory Carryover)
- **Complete Statelessness**: Each agent invocation runs in an isolated, brand-new conversation context.
- **No Reliance on Past Audits**: Agents are strictly forbidden from reading prior audit reports, summaries, or scratch logs. They evaluate the codebase strictly as it exists at the exact moment of invocation.
- **Live Source Verification**: Every claim must be verified by directly reading the live source files (`pages/`, `components/`, `services/`, `App.tsx`, `types.ts`, backend routes) using file inspection tools.
- **Never Assume Fixes**: Agents must never assume an issue was resolved without directly verifying current code lines.

### 2. Radical Honesty & End-User Protection Protocol
- **End-User First**: Gemini Enterprise Manager controls critical enterprise search, agent deployments, access permissions, and data governance. Concealing, downplaying, or sugarcoating defects directly hurts end users and compromises security.
- **Expose All Mocks and Stubs**: If a tab displays hardcoded mock arrays, fake metrics, or in-memory state instead of real GCP APIs (Discovery Engine, Vertex AI, Cloud Logging, BigQuery), it must be prominently exposed as `MOCK / UNCONNECTED`.
- **Zero Hallucinated Passes**: An agent will never declare a feature "production ready" without inspecting its real error handling, authentication, loading states, and edge cases.
- **Flag Swallowed Errors**: Catch blocks that do nothing or log silently to the console without alerting users are classified as critical reliability risks.
- **Strict Separation of Verified vs Inferred**: Clear distinction between verified facts observed in code vs inferences or UI appearances.

---

## Agent Suite Architecture

### Master Auditor
- **`gem-swe-reviewer`**: Master Senior Software Engineer capable of conducting forensic code audits of any individual tab, group of tabs, or the entire application on demand.

### Domain Specialist Reviewers
1. **`gem-agent-management-reviewer`**
   - **Scope**: GE Agent Manager (`/agents` — `Registered Agents`, `Bulk Update`), Skills Registry (`/skills`), ADK Studio (`/builder?tab=adk|a2a`), AI Developer Tools (`/dev-tools`), and Agent Runtimes (`/runtimes`, plus legacy redirects `/cloud-run`, `/dialogflow`, `/a2a-tester`, `/mcp-servers` → `/runtimes`).
   - **Focus**: GCP Discovery Engine Agent APIs (`Suspend`, `Reject`, `SPIFFE Identity`, `Access Proposals`, `Shadow Eval Gate`), Agent Registry `v1` GA Skills (`validateSkillDisplayName` max 64 chars, `validateSkillDescription` max 1,024 chars, Security Findings, Revision Rollback, `skillAgentDefinition`), ADK 2.x / Cloud Run codegen, singleton `DevToolsConfig`, and Vertex AI / Cloud Run runtime lifecycle.

2. **`gem-knowledge-reviewer`**
   - **Scope**: Connectors & Data Stores (`/datastores?tab=datastores|connectors`), Quota & Cost Estimator (`/quota?tab=quota|finops`).
   - **Focus**: Discovery Engine DataStore ingestion pipelines & per-store IAM, **159-connector validation catalog** (`1,352` items, `433` automated probes across 5 `catalog/*.json` files), BYO-MCP configuration (`BYOMCPConfigTab.tsx`, `actionConfig.actionParams`, RFC 6901 `citation_mappings`), GCS Dead-Letter Inspector, Cloud Monitoring Alert Policies, Sync SLA checks, Cloud Monitoring quota polling, Single-User Quota Limit GA simulator, and FinOps BigQuery Billing Export (`5 GiB` guardrail).

3. **`gem-testing-reviewer`**
   - **Scope**: Engines & Assistants (`/assistant`, `/chat`), Latency Testing Lab (`/latency-lab?tab=benchmark|skill-ab|fan-out`), Architecture (`/architecture`).
   - **Focus**: Conversational inference streaming (`:streamAssist`), 5-Pillar Assistant Configuration & Best-Practices Evaluator (`AssistantEvaluationModal.tsx`, `assistantEvaluationService.ts`, `✨ Tailor with Gemini`), BYOMCP Advisor, 1-Click Recommended Query-Routing Skills, Live `:streamAssist` latency waterfalls (`TTFT`, `TTFA`, `TTFB`), Skill A/B Lab (`:disableAgent` prod warning), and React Flow topology graph + WCAG matrix + `Edge Lineage`.

4. **`gem-security-reviewer`**
   - **Scope**: Authorizations (`/authorizations?tab=credentials|wif-validator`), Agent Permissions (`/permissions`), Model Armor (`/model-armor?tab=logs|policies|floor_and_tester`), App Config Audit (`/config-audit?tab=parity|promotion|audit-logs`), Observability (`/observability?tab=live|operational|policy`).
   - **Focus**: Google Cloud Secret Manager loading, Workforce Pool validation, tri-region IAM scanning, Model Armor Floor Settings, Live Sanitize Tester (`:sanitizeUserPrompt` / `:sanitizeModelResponse`), Exclusion Rules (`filterConfig.filterRuleSettings`), inline Log Evaluator (`LogEntryCard.tsx`) & `✨ Smart Analyze with Gemini`, BigQuery High-Scale Acceleration (`gem_accel_user_activity`), `Views (v_*)` vs. `Main Tables` query modes, Trace Latency percentiles, and `cloudaudit.googleapis.com` Admin Trail.

5. **`gem-system-reviewer`**
   - **Scope**: Backup & Recovery (`/backup`), App Config Audit (`/config-audit`), Licenses (`/licenses?tab=user_licenses|allocations|user_store_policy|group_assignments|automated_pruner`), Domains & Vanity URLs (`/assistant?tab=customize`).
   - **Focus**: GCS backup snapshot integrity & `backupSchemaValidator.ts`, 5-pillar drift diffing & `Export Project as Terraform (.tf)`, Cross-Project Agent Promotion (`dev → prod`), Cloud Identity / UserStore Auto-Licensing & Overage Policy, CSV batch seat assignment, 4-region Group Licensing + HTTP 412 safety guard, Automated Pruner, and Global LB / Private PSC + `Export Terraform (main.tf)` with Cloud Build IAM pre-flight and `dnsProjectId`.

---

## How to Invoke the Reviewers

### 1. Command Shorthand (Instant Execution)
You can simply type:
- `/gemfullaudit`
  - Instantly launches all 5 domain reviewer subagents across all **17 active sidebar modules (5 groups)** and generates the consolidated master audit report.
- `/gemaudit [tab-name]`
  - Runs an audit on a specific tab (e.g. `/gemaudit assistant`, `/gemaudit observability`).

### 2. Natural Language Requests
You can also ask in plain English:
- *"Run a full forensic review of the Assistant tab."*
- *"Audit the Observability tab with the security reviewer."*
- *"Run a full forensic audit across all 17 active sidebar tabs with the SWE reviewer agents."*

### 2. Programmatic Invocation (via `invoke_subagent`)
```json
{
  "Subagents": [
    {
      "TypeName": "gem-swe-reviewer",
      "Role": "Master SWE Tab Auditor",
      "Prompt": "Perform a forensic code audit of the Observability tab (`pages/ObservabilityPage.tsx` and `components/dashboard/OperationalAnalyticsDashboard.tsx`). Verify BigQuery queries, log sinks, High-Scale Acceleration, and filter behaviors. Enforce zero memory and radical honesty."
    }
  ]
}
```

### 3. Parallel Full-App Audit
To audit the entire application simultaneously:
```json
{
  "Subagents": [
    { "TypeName": "gem-agent-management-reviewer", "Role": "Agent Management Auditor", "Prompt": "Audit GE Agent Manager, Skills Registry, ADK Studio, AI Developer Tools, and Agent Runtimes." },
    { "TypeName": "gem-knowledge-reviewer", "Role": "Knowledge Auditor", "Prompt": "Audit Connectors & Data Stores and Quota & Cost Estimator (including FinOps Billing)." },
    { "TypeName": "gem-testing-reviewer", "Role": "Testing Auditor", "Prompt": "Audit Engines & Assistants, Latency Testing Lab, and Architecture." },
    { "TypeName": "gem-security-reviewer", "Role": "Security Auditor", "Prompt": "Audit Authorizations, Agent Permissions, Model Armor, App Config Audit, and Observability." },
    { "TypeName": "gem-system-reviewer", "Role": "System Auditor", "Prompt": "Audit Backup & Recovery, App Config Audit (Promotion & Terraform), Licenses, and Domains & Vanity URLs." }
  ]
}
```

---

## Standard Report Format

Every review generated by these agents adheres to the following structure:
```markdown
### Tab: [Tab Name] (`[Route]`)
- **Primary Component**: `[path/to/Component.tsx]`
- **Integrations & Services**: `[services/apiService.ts, etc.]`
- **Maturity Rating**: [Production Ready | Functional with Caveats | Stubbed Mock | Broken]

#### 1. Verified What's Good
- [Specific item with exact file:line citation]

#### 2. Verified What's Bad & Gaps
- [Specific code smell, missing loading/empty state, mock masquerading]

#### 3. Critical Issues & Prioritized Bugs
- **[P0/P1/P2] [Title]**: [Description, blast radius on end users, file:line]

#### 4. Actionable Improvements & MCP Integrations
- [Concrete code refactoring recommendation]
- [MCP tool integration opportunity]
```
