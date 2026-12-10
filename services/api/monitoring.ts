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

import { Config, LogEntry, Operation } from "../../types";
import { gapiRequest, getDiscoveryEngineUrl } from "./core";

export interface LoggingSink {
  name: string;
  destination: string;
  filter?: string;
  writerIdentity?: string;
  createTime?: string;
  updateTime?: string;
  /** True when synthesized from a Cloud Logging Log Analytics BigQuery linked dataset (`_AllLogs`). */
  isLogAnalyticsLink?: boolean;
  bucketName?: string;
  [key: string]: unknown;
}

export interface LogAnalyticsLink {
  name: string;
  description?: string;
  createTime?: string;
  lifecycleState?: string;
  bigqueryDataset?: {
    datasetId?: string;
  };
  [key: string]: unknown;
}

export interface EngineMonitoringSummary {
  totalRequests: number;
  errorRequests: number;
  p50LatencyMs?: number;
  p95LatencyMs?: number;
  p50TtftMs?: number;
  p95TtftMs?: number;
  p50TtfaMs?: number;
  p95TtfaMs?: number;
  modelBreakdown: Array<{ model: string; count: number }>;
  hasData: boolean;
}

export interface TimeSeriesPoint {
  interval?: {
    startTime?: string;
    endTime?: string;
  };
  value?: {
    int64Value?: string;
    doubleValue?: number;
    stringValue?: string;
    boolValue?: boolean;
    distributionValue?: Record<string, unknown>;
  };
}

export interface TimeSeries {
  metric?: {
    type?: string;
    labels?: Record<string, string>;
  };
  resource?: {
    type?: string;
    labels?: Record<string, string>;
  };
  metricKind?: string;
  valueType?: string;
  points?: TimeSeriesPoint[];
  [key: string]: unknown;
}

const MAX_MONITORING_PAGES = 20;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const escapeLoggingQuotedValue = (value: string): string =>
  String(value ?? "")
    .replace(/[\r\n\0]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"');

export const createLoggingSink = async (
  projectId: string,
  sinkName: string,
  destination: string,
  filter: string,
): Promise<LoggingSink> => {
  const url = `https://logging.googleapis.com/v2/projects/${encodeURIComponent(projectId)}/sinks`;
  const body: Record<string, unknown> = {
    name: sinkName,
    destination: destination,
    filter: filter,
  };
  if (destination.startsWith("bigquery.googleapis.com/")) {
    body.bigqueryOptions = {
      usePartitionedTables: true,
    };
  }
  const params = { uniqueWriterIdentity: true };
  return gapiRequest<LoggingSink>(url, "POST", projectId, params, body);
};

export const updateLoggingSink = async (
  projectId: string,
  sinkName: string,
  destination: string,
  filter: string,
): Promise<LoggingSink> => {
  const url = `https://logging.googleapis.com/v2/projects/${encodeURIComponent(projectId)}/sinks/${encodeURIComponent(sinkName)}`;
  const isBigQuery = destination.startsWith("bigquery.googleapis.com/");
  const body: Record<string, unknown> = {
    name: sinkName,
    destination,
    filter,
  };
  if (isBigQuery) {
    body.bigqueryOptions = {
      usePartitionedTables: true,
    };
  }
  const params = {
    uniqueWriterIdentity: true,
    updateMask: isBigQuery
      ? "destination,filter,bigqueryOptions"
      : "destination,filter",
  };
  return gapiRequest<LoggingSink>(url, "PUT", projectId, params, body);
};

export const getLoggingSink = async (
  projectId: string,
  sinkName: string,
): Promise<LoggingSink> => {
  const url = `https://logging.googleapis.com/v2/projects/${encodeURIComponent(projectId)}/sinks/${encodeURIComponent(sinkName)}`;
  return gapiRequest<LoggingSink>(url, "GET", projectId);
};

export const listLoggingSinks = async (
  projectId: string,
): Promise<{ sinks?: LoggingSink[]; nextPageToken?: string }> => {
  const url = `https://logging.googleapis.com/v2/projects/${encodeURIComponent(projectId)}/sinks`;
  const allSinks: LoggingSink[] = [];
  let pageToken: string | undefined;
  let pageCount = 0;

  do {
    const params: Record<string, string | number> = { pageSize: 100 };
    if (pageToken) {
      params.pageToken = pageToken;
    }
    const res = await gapiRequest<{ sinks?: LoggingSink[]; nextPageToken?: string }>(
      url,
      "GET",
      projectId,
      params,
    );
    if (Array.isArray(res?.sinks)) {
      allSinks.push(...res.sinks);
    }
    pageToken = res?.nextPageToken;
    pageCount++;
  } while (pageToken && pageCount < MAX_MONITORING_PAGES);

  return {
    sinks: allSinks,
    ...(pageToken ? { nextPageToken: pageToken } : {}),
  };
};

export const fetchViolationLogs = async (
  config: Config,
  customFilter: string = "",
): Promise<{ entries?: LogEntry[]; nextPageToken?: string }> => {
  const trimmedCustom = customFilter.trim();
  const filter = trimmedCustom
    ? `resource.type="modelarmor.googleapis.com/SanitizeOperation" AND (${trimmedCustom})`
    : `resource.type="modelarmor.googleapis.com/SanitizeOperation"`;
  return gapiRequest<{ entries?: LogEntry[]; nextPageToken?: string }>(
    `https://logging.googleapis.com/v2/entries:list`,
    "POST",
    config.projectId,
    undefined,
    {
      resourceNames: [`projects/${config.projectId}`],
      filter: filter,
      orderBy: "timestamp desc",
      pageSize: 50,
    },
  );
};

const extractCloudRunServiceName = (url: string): string | null => {
  try {
    const parsed = new URL(url);
    if (!parsed.hostname.endsWith(".run.app")) return null;
    const subdomains = parsed.hostname.split(".");
    const firstPart = subdomains[0]; // e.g., "oracle-mcp-server-123456789012" or "multi-mcp-vpaohjgvxq-uc"
    const parts = firstPart.split("-");

    if (parts.length <= 1) return firstPart;

    // Check new format: ends with -[10-char-hash]-[region-abbr]
    // e.g. parts = ['multi', 'mcp', 'vpaohjgvxq', 'uc']
    if (parts.length >= 3) {
      const secondToLast = parts[parts.length - 2];
      const lastPart = parts[parts.length - 1];
      const isNewFormat =
        /^[a-z0-9]{10}$/.test(secondToLast) && lastPart.length <= 4;
      if (isNewFormat) {
        parts.splice(-2, 2);
        return parts.join("-");
      }
    }

    // Check old format: ends with -[numeric-project-id-or-hash]
    const lastPart = parts[parts.length - 1];
    if (/^\d+$/.test(lastPart) || lastPart.length >= 8) {
      parts.pop();
    }
    return parts.join("-");
  } catch {
    return null;
  }
};

export const extractConnectorCollectionId = (
  connectorName: string,
  fallbackCollectionId?: string,
): string => {
  if (!connectorName) return fallbackCollectionId || "";
  const collectionMatch = connectorName.match(/\/collections\/([^/]+)/);
  if (collectionMatch?.[1]) {
    return collectionMatch[1];
  }
  const segments = connectorName.split("/").filter(Boolean);
  const last = segments[segments.length - 1];
  if (last === "dataConnector" && segments.length >= 2) {
    return segments[segments.length - 2];
  }
  return last || fallbackCollectionId || "";
};

export const fetchConnectorLogs = async (
  config: Config,
  connectorName: string,
  hoursAgo: number = 24,
  instanceUri?: string,
): Promise<{ entries?: LogEntry[]; nextPageToken?: string }> => {
  const connectorId = extractConnectorCollectionId(
    connectorName,
    config.collectionId,
  );
  const safeConnectorId = escapeLoggingQuotedValue(connectorId);
  const safeConnectorName = escapeLoggingQuotedValue(connectorName);
  const startTime = new Date(
    Date.now() - hoursAgo * 60 * 60 * 1000,
  ).toISOString();

  let filter = `((resource.type="vertex_ai_search_connector" AND resource.labels.connector_id="${safeConnectorId}") OR (jsonPayload.connectorRunPayload.dataConnector="${safeConnectorName}")) AND severity>=ERROR`;

  if (instanceUri) {
    const serviceName = extractCloudRunServiceName(instanceUri);
    if (serviceName) {
      const safeServiceName = escapeLoggingQuotedValue(serviceName);
      filter = `(${filter}) OR (resource.type="cloud_run_revision" AND resource.labels.service_name="${safeServiceName}" AND (severity>=ERROR OR httpRequest.status>=500))`;
    }
  }

  filter = `(${filter}) AND timestamp>="${startTime}"`;

  return gapiRequest<{ entries?: LogEntry[]; nextPageToken?: string }>(
    `https://logging.googleapis.com/v2/entries:list`,
    "POST",
    config.projectId,
    undefined,
    {
      resourceNames: [`projects/${config.projectId}`],
      filter: filter,
      orderBy: "timestamp desc",
      pageSize: 50,
    },
  );
};

export const fetchLastRunLog = async (
  config: Config,
  serviceName: string,
): Promise<{ entries?: LogEntry[] }> => {
  const safeServiceName = escapeLoggingQuotedValue(serviceName);
  const filter = `resource.type="cloud_run_revision" AND resource.labels.service_name="${safeServiceName}"`;
  return gapiRequest<{ entries?: LogEntry[] }>(
    "https://logging.googleapis.com/v2/entries:list",
    "POST",
    config.projectId,
    undefined,
    {
      resourceNames: [`projects/${config.projectId}`],
      filter: filter,
      orderBy: "timestamp desc",
      pageSize: 1,
    },
  );
};

export const exportAnalyticsMetrics = async (
  config: Config,
  datasetId: string,
  tableId: string,
): Promise<Operation> => {
  const { projectId, appLocation, collectionId, appId } = config;
  const effectiveCollectionId = collectionId || "default_collection";
  const baseUrl = getDiscoveryEngineUrl(appLocation);
  const url = `${baseUrl}/v1alpha/projects/${projectId}/locations/${appLocation}/collections/${effectiveCollectionId}/engines/${appId}/analytics:exportMetrics`;
  const payload = {
    outputConfig: {
      bigqueryDestination: {
        datasetId: datasetId,
        tableId: tableId,
      },
    },
  };
  // Note: The v1alpha exportMetrics API currently strictly limits to the last 30 days.
  return gapiRequest<Operation>(url, "POST", projectId, undefined, payload);
};

export const getAgentEngineToolLatencies = async (
  config: Config,
  resourceId: string,
  startTime: string,
  endTime: string,
  filterBy: "engine_id" | "tool_id" = "engine_id",
): Promise<{ timeSeries?: TimeSeries[] }> => {
  const safeId = escapeLoggingQuotedValue(resourceId);
  let filter = "";
  if (filterBy === "engine_id") {
    filter = `metric.type="discoveryengine.googleapis.com/tool_total_latencies" AND resource.labels.engine_id="${safeId}"`;
  } else {
    filter = `metric.type="discoveryengine.googleapis.com/tool_total_latencies" AND resource.labels.tool_id=has_substring("${safeId}")`;
  }

  const durationMs = Date.parse(endTime) - Date.parse(startTime);
  const alignmentPeriod =
    Number.isFinite(durationMs) && durationMs > SEVEN_DAYS_MS ? "21600s" : "3600s";

  const baseUrl = `https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(config.projectId)}/timeSeries`;
  const allTimeSeries: TimeSeries[] = [];
  let pageToken: string | undefined;
  let pageCount = 0;

  do {
    const params = new URLSearchParams({
      filter,
      "interval.startTime": startTime,
      "interval.endTime": endTime,
      "aggregation.perSeriesAligner": "ALIGN_DELTA",
      "aggregation.alignmentPeriod": alignmentPeriod,
    });
    if (pageToken) {
      params.set("pageToken", pageToken);
    }

    const res = await gapiRequest<{ timeSeries?: TimeSeries[]; nextPageToken?: string }>(
      `${baseUrl}?${params.toString()}`,
      "GET",
      config.projectId,
    );
    if (Array.isArray(res?.timeSeries)) {
      allTimeSeries.push(...res.timeSeries);
    }
    pageToken = res?.nextPageToken;
    pageCount++;
  } while (pageToken && pageCount < MAX_MONITORING_PAGES);

  return { timeSeries: allTimeSeries };
};

export const getCloudMonitoringMetrics = async (
  projectId: string,
  metricFilter: string,
  startTime: string,
  endTime: string,
  aligner: string = "ALIGN_SUM",
  alignmentPeriod: string = "86400s",
  crossSeriesReducer?: string,
  groupByFields?: string[],
): Promise<{ timeSeries?: TimeSeries[] }> => {
  const baseUrl = `https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(projectId)}/timeSeries`;
  const allTimeSeries: TimeSeries[] = [];
  let pageToken: string | undefined;
  let pageCount = 0;

  do {
    const params = new URLSearchParams({
      filter: metricFilter,
      "interval.startTime": startTime,
      "interval.endTime": endTime,
      "aggregation.perSeriesAligner": aligner,
      "aggregation.alignmentPeriod": alignmentPeriod,
    });
    if (crossSeriesReducer) {
      params.set("aggregation.crossSeriesReducer", crossSeriesReducer);
    }
    if (Array.isArray(groupByFields)) {
      for (const field of groupByFields) {
        params.append("aggregation.groupByFields", field);
      }
    }
    if (pageToken) {
      params.set("pageToken", pageToken);
    }

    const res = await gapiRequest<{ timeSeries?: TimeSeries[]; nextPageToken?: string }>(
      `${baseUrl}?${params.toString()}`,
      "GET",
      projectId,
    );
    if (Array.isArray(res?.timeSeries)) {
      allTimeSeries.push(...res.timeSeries);
    }
    pageToken = res?.nextPageToken;
    pageCount++;
  } while (pageToken && pageCount < MAX_MONITORING_PAGES);

  return { timeSeries: allTimeSeries };
};

interface LoggingBucket {
  name: string;
  analyticsEnabled?: boolean;
  lifecycleState?: string;
}

/**
 * Lists Cloud Logging Log Analytics BigQuery linked datasets across all locations and buckets.
 * Cloud Logging rejects wildcard `locations/-/buckets/-/links` with HTTP 404, so we first list
 * buckets via `GET /v2/projects/{project}/locations/-/buckets` (which supports `locations/-`),
 * filter to `analyticsEnabled === true` buckets, and list `GET /v2/{bucket.name}/links` per bucket.
 */
export const listLogAnalyticsLinks = async (
  projectId: string,
): Promise<{ links?: LogAnalyticsLink[]; nextPageToken?: string }> => {
  const bucketsUrl = `https://logging.googleapis.com/v2/projects/${encodeURIComponent(projectId)}/locations/-/buckets`;
  const analyticsBuckets: LoggingBucket[] = [];
  let bucketPageToken: string | undefined;
  let bucketPageCount = 0;

  do {
    const params: Record<string, string | number> = { pageSize: 100 };
    if (bucketPageToken) {
      params.pageToken = bucketPageToken;
    }
    const res = await gapiRequest<{ buckets?: LoggingBucket[]; nextPageToken?: string }>(
      bucketsUrl,
      "GET",
      projectId,
      params,
      undefined,
      undefined,
      true,
    );
    for (const bucket of res?.buckets || []) {
      if (bucket?.analyticsEnabled && bucket?.name) {
        analyticsBuckets.push(bucket);
      }
    }
    bucketPageToken = res?.nextPageToken;
    bucketPageCount++;
  } while (bucketPageToken && bucketPageCount < MAX_MONITORING_PAGES);

  const allLinks: LogAnalyticsLink[] = [];
  for (const bucket of analyticsBuckets) {
    const linksUrl = `https://logging.googleapis.com/v2/${bucket.name}/links`;
    let linkPageToken: string | undefined;
    let linkPageCount = 0;
    do {
      const params: Record<string, string | number> = { pageSize: 100 };
      if (linkPageToken) {
        params.pageToken = linkPageToken;
      }
      const res = await gapiRequest<{ links?: LogAnalyticsLink[]; nextPageToken?: string }>(
        linksUrl,
        "GET",
        projectId,
        params,
        undefined,
        undefined,
        true,
      );
      if (Array.isArray(res?.links)) {
        allLinks.push(...res.links);
      }
      linkPageToken = res?.nextPageToken;
      linkPageCount++;
    } while (linkPageToken && linkPageCount < MAX_MONITORING_PAGES);
  }

  return { links: allLinks };
};

/**
 * Converts a Cloud Logging Log Analytics BigQuery Link (`bigqueryDataset.datasetId = "projects/{p}/datasets/{d}"`)
 * into a `LoggingSink`-compatible object for unified dataset discovery in ObservabilityPage.
 */
export const logAnalyticsLinkToSink = (link: LogAnalyticsLink): LoggingSink | null => {
  const rawDatasetId = link.bigqueryDataset?.datasetId?.trim();
  if (!rawDatasetId) return null;

  const match = rawDatasetId.match(/projects\/([^/]+)\/datasets\/([^/?#]+)/);
  if (!match) return null;

  const [, linkProject, linkDataset] = match;
  const bucketMatch = String(link.name || "").match(/\/buckets\/([^/]+)\/links\/([^/]+)$/);
  const bucketName = bucketMatch?.[1];
  const linkShortName = bucketMatch?.[2] || linkDataset;

  return {
    name: `${linkShortName} (Log Analytics)`,
    destination: `bigquery.googleapis.com/projects/${linkProject}/datasets/${linkDataset}`,
    filter: "",
    createTime: link.createTime,
    isLogAnalyticsLink: true,
    bucketName,
  };
};

const extractLatestNumericPoint = (series?: TimeSeries[]): number | undefined => {
  if (!Array.isArray(series) || series.length === 0) return undefined;
  for (const ts of series) {
    const pts = ts.points;
    if (!Array.isArray(pts) || pts.length === 0) continue;
    for (const pt of pts) {
      const val = pt.value;
      if (typeof val?.doubleValue === "number" && Number.isFinite(val.doubleValue)) {
        return Math.round(val.doubleValue);
      }
      if (val?.int64Value !== undefined) {
        const parsed = Number(val.int64Value);
        if (Number.isFinite(parsed)) return Math.round(parsed);
      }
    }
  }
  return undefined;
};

/**
 * Queries native Gemini Enterprise Engine metrics from Cloud Monitoring
 * (`discoveryengine.googleapis.com/engine/*`, default ON with 6-week retention).
 * Never swallows IAM/API errors: callers surface failures honestly.
 */
export const getEngineObservabilityMetrics = async (
  projectId: string,
  startTime: string,
  endTime: string,
): Promise<EngineMonitoringSummary> => {
  const durationSec = Math.max(
    3600,
    Math.min(
      30 * 86400,
      Math.round((Date.parse(endTime) - Date.parse(startTime)) / 1000) || 86400,
    ),
  );
  const alignmentPeriod = `${durationSec}s`;

  const baseResource = `resource.type="discoveryengine.googleapis.com/Engine"`;
  const reqCountFilter = `metric.type="discoveryengine.googleapis.com/engine/request_count" AND ${baseResource}`;
  const totalLatFilter = `metric.type="discoveryengine.googleapis.com/engine/request_total_latency" AND ${baseResource}`;
  const ttftFilter = `metric.type="discoveryengine.googleapis.com/engine/time_to_first_token_latency" AND ${baseResource}`;
  const ttfaFilter = `metric.type="discoveryengine.googleapis.com/engine/time_to_first_answer_latency" AND ${baseResource}`;

  const [
    reqCountRes,
    p50TotalRes,
    p95TotalRes,
    p50TtftRes,
    p95TtftRes,
    p50TtfaRes,
    p95TtfaRes,
  ] = await Promise.all([
    getCloudMonitoringMetrics(
      projectId,
      reqCountFilter,
      startTime,
      endTime,
      "ALIGN_DELTA",
      alignmentPeriod,
      "REDUCE_SUM",
      ["metric.label.response_code_class", "metric.label.model_id"],
    ),
    getCloudMonitoringMetrics(
      projectId,
      totalLatFilter,
      startTime,
      endTime,
      "ALIGN_DELTA",
      alignmentPeriod,
      "REDUCE_PERCENTILE_50",
    ),
    getCloudMonitoringMetrics(
      projectId,
      totalLatFilter,
      startTime,
      endTime,
      "ALIGN_DELTA",
      alignmentPeriod,
      "REDUCE_PERCENTILE_95",
    ),
    getCloudMonitoringMetrics(
      projectId,
      ttftFilter,
      startTime,
      endTime,
      "ALIGN_DELTA",
      alignmentPeriod,
      "REDUCE_PERCENTILE_50",
    ),
    getCloudMonitoringMetrics(
      projectId,
      ttftFilter,
      startTime,
      endTime,
      "ALIGN_DELTA",
      alignmentPeriod,
      "REDUCE_PERCENTILE_95",
    ),
    getCloudMonitoringMetrics(
      projectId,
      ttfaFilter,
      startTime,
      endTime,
      "ALIGN_DELTA",
      alignmentPeriod,
      "REDUCE_PERCENTILE_50",
    ),
    getCloudMonitoringMetrics(
      projectId,
      ttfaFilter,
      startTime,
      endTime,
      "ALIGN_DELTA",
      alignmentPeriod,
      "REDUCE_PERCENTILE_95",
    ),
  ]);

  let totalRequests = 0;
  let errorRequests = 0;
  const modelTotals = new Map<string, number>();

  for (const ts of reqCountRes.timeSeries || []) {
    const codeClass = String(ts.metric?.labels?.response_code_class || "");
    const modelId = String(ts.metric?.labels?.model_id || "").trim();
    let seriesSum = 0;
    for (const pt of ts.points || []) {
      const n = Number(pt.value?.int64Value ?? pt.value?.doubleValue ?? 0);
      if (Number.isFinite(n)) seriesSum += n;
    }
    totalRequests += seriesSum;
    if (codeClass && codeClass !== "2xx") {
      errorRequests += seriesSum;
    }
    if (modelId && seriesSum > 0) {
      modelTotals.set(modelId, (modelTotals.get(modelId) || 0) + seriesSum);
    }
  }

  const p50LatencyMs = extractLatestNumericPoint(p50TotalRes.timeSeries);
  const p95LatencyMs = extractLatestNumericPoint(p95TotalRes.timeSeries);
  const p50TtftMs = extractLatestNumericPoint(p50TtftRes.timeSeries);
  const p95TtftMs = extractLatestNumericPoint(p95TtftRes.timeSeries);
  const p50TtfaMs = extractLatestNumericPoint(p50TtfaRes.timeSeries);
  const p95TtfaMs = extractLatestNumericPoint(p95TtfaRes.timeSeries);

  const modelBreakdown = Array.from(modelTotals.entries())
    .map(([model, count]) => ({ model, count: Math.round(count) }))
    .sort((a, b) => b.count - a.count);

  const hasData =
    totalRequests > 0 ||
    p50LatencyMs !== undefined ||
    p95LatencyMs !== undefined ||
    p50TtftMs !== undefined ||
    p50TtfaMs !== undefined;

  return {
    totalRequests: Math.round(totalRequests),
    errorRequests: Math.round(errorRequests),
    p50LatencyMs,
    p95LatencyMs,
    p50TtftMs,
    p95TtftMs,
    p50TtfaMs,
    p95TtfaMs,
    modelBreakdown,
    hasData,
  };
};
