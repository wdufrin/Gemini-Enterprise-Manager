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
  [key: string]: unknown;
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
