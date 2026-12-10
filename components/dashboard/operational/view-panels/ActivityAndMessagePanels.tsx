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

import React from 'react';
import {
    AreaChart,
    Area,
    BarChart,
    Bar,
    PieChart,
    Pie,
    Cell,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    Legend,
    ResponsiveContainer
} from 'recharts';

interface ActivityAndMessagePanelsProps {
    viewId: string;
    data: any[];
    overviewLiveData?: any;
    isSimulated?: boolean;
}

const COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899', '#06B6D4', '#84CC16', '#F97316'];

interface DateParts {
    sortKey: string;
    label: string;
}

/**
 * Extracts a sortable UTC calendar day (`YYYY-MM-DD`) and display label (`MM-DD`) from
 * BigQuery epoch-second strings (`1.787851532E9`), millisecond numbers, `YYYYMMDD` shard
 * suffixes, or ISO/SQL timestamp strings.
 */
function extractDateParts(raw: unknown): DateParts | null {
    if (raw === null || raw === undefined) return null;
    const str = String(raw).trim();
    if (!str) return null;

    if (/^\d{8}$/.test(str)) {
        const y = str.slice(0, 4);
        const m = str.slice(4, 6);
        const d = str.slice(6, 8);
        return { sortKey: `${y}-${m}-${d}`, label: `${m}-${d}` };
    }

    const num = Number(str);
    if (!Number.isNaN(num) && Number.isFinite(num) && num > 1e9 && !str.includes('-')) {
        const ms = num > 1e11 ? num : num * 1000;
        const dt = new Date(ms);
        if (!Number.isNaN(dt.getTime())) {
            const iso = dt.toISOString().slice(0, 10);
            return { sortKey: iso, label: iso.slice(5) };
        }
    }

    const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
        const [, y, m, d] = isoMatch;
        return { sortKey: `${y}-${m}-${d}`, label: `${m}-${d}` };
    }

    const parsedMs = Date.parse(str);
    if (!Number.isNaN(parsedMs)) {
        const iso = new Date(parsedMs).toISOString().slice(0, 10);
        return { sortKey: iso, label: iso.slice(5) };
    }

    return null;
}

const EmptyPanelChart: React.FC<{ message?: string }> = ({
    message = 'No records available in this view.'
}) => (
    <div className="h-64 w-full flex items-center justify-center rounded-lg border border-gray-800 bg-gray-950/40 text-xs text-gray-500">
        {message}
    </div>
);

export const ActivityAndMessagePanels: React.FC<ActivityAndMessagePanelsProps> = ({
    viewId,
    data,
    overviewLiveData,
    isSimulated = false
}) => {
    switch (viewId) {
        case 'v_consolidated_user_activity': {
            let totalInteractions = data.length;
            const hasFullActivitySummary = Boolean(overviewLiveData?.activitySummary);
            const uniqueSessions = hasFullActivitySummary
                ? Number(overviewLiveData.activitySummary.uniqueSessions || 0)
                : new Set(
                      data
                          .map((d) => d.session_id)
                          .filter((s) => s !== null && s !== undefined && String(s).trim() !== '')
                  ).size;
            const uniqueUsers = hasFullActivitySummary
                ? Number(overviewLiveData.activitySummary.uniqueUsers || 0)
                : new Set(
                      data
                          .map((d) => d.user_email)
                          .filter((u) => u !== null && u !== undefined && String(u).trim() !== '')
                  ).size;

            const dateMap: Record<string, { sortKey: string; date: string; count: number }> = {};
            const agentMap: Record<string, number> = {};

            data.forEach((d) => {
                const parts = extractDateParts(d.event_time ?? d.timestamp);
                if (parts) {
                    if (!dateMap[parts.sortKey]) {
                        dateMap[parts.sortKey] = { sortKey: parts.sortKey, date: parts.label, count: 0 };
                    }
                    dateMap[parts.sortKey].count += 1;
                }

                let agent = d.agent_name ? String(d.agent_name).trim() : 'General';
                const clean = agent.match(/^([a-zA-Z0-9_-]+?)(?:[-_][0-9]{10,})/);
                if (clean) agent = clean[1];
                agentMap[agent] = (agentMap[agent] || 0) + 1;
            });

            if (hasFullActivitySummary) {
                totalInteractions = Number(overviewLiveData.activitySummary.totalInteractions || 0);
            } else if (overviewLiveData?.dailyActivity && overviewLiveData.dailyActivity.length > 0) {
                totalInteractions = overviewLiveData.dailyActivity.reduce(
                    (acc: number, d: any) => acc + (d.count || 0),
                    0
                );
            }

            const timeline =
                overviewLiveData?.dailyActivity && overviewLiveData.dailyActivity.length > 0
                    ? overviewLiveData.dailyActivity
                    : Object.values(dateMap)
                          .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
                          .map(({ date, count }) => ({ date, count }));

            const agentShare =
                overviewLiveData?.agentPopularity && overviewLiveData.agentPopularity.length > 0
                    ? overviewLiveData.agentPopularity
                    : Object.entries(agentMap)
                          .map(([name, value]) => ({ name, value }))
                          .sort((a, b) => b.value - a.value)
                          .slice(0, 6);

            const topAgent = agentShare[0]?.name || '—';

            return (
                <div className="space-y-6">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Total Interactions</div>
                            <div className="text-2xl font-light text-white mt-1">
                                {totalInteractions.toLocaleString()}
                            </div>
                            <div className="text-[11px] text-emerald-400 mt-1">
                                {isSimulated ? 'Simulated sample rows' : totalInteractions > 0 ? 'Agent attributed' : 'No records in window'}
                            </div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Unique Sessions</div>
                            <div className="text-2xl font-light text-blue-400 mt-1">
                                {uniqueSessions.toLocaleString()}
                            </div>
                            <div className="text-[11px] text-gray-400 mt-1">
                                {hasFullActivitySummary ? '30d active conversation threads' : 'In latest 100 rows'}
                            </div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Unique Employees</div>
                            <div className="text-2xl font-light text-purple-400 mt-1">
                                {uniqueUsers.toLocaleString()}
                            </div>
                            <div className="text-[11px] text-gray-400 mt-1">
                                {hasFullActivitySummary ? '30d enterprise users' : 'In latest 100 rows'}
                            </div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Top Agent</div>
                            <div className="text-xl font-light text-emerald-400 mt-1 truncate">
                                {topAgent}
                            </div>
                            <div className="text-[11px] text-gray-400 mt-1">Most consulted agent</div>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-5">
                            <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                                Daily User Interaction Volume
                            </h4>
                            {timeline.length === 0 ? (
                                <EmptyPanelChart message="No user interaction timeline records in this view." />
                            ) : (
                                <div className="h-64 w-full">
                                    <ResponsiveContainer width="100%" height={256}>
                                        <AreaChart data={timeline}>
                                            <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                                            <XAxis dataKey="date" stroke="#9CA3AF" fontSize={11} />
                                            <YAxis stroke="#9CA3AF" fontSize={11} />
                                            <Tooltip contentStyle={{ backgroundColor: '#1F2937', borderColor: '#4B5563', color: '#F3F4F6' }} />
                                            <Area type="monotone" dataKey="count" name="Queries" stroke="#3B82F6" fill="#3B82F6" fillOpacity={0.2} isAnimationActive={false} />
                                        </AreaChart>
                                    </ResponsiveContainer>
                                </div>
                            )}
                        </div>

                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-5">
                            <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                                Agent Popularity Distribution
                            </h4>
                            {agentShare.length === 0 ? (
                                <EmptyPanelChart message="No agent popularity records in this view." />
                            ) : (
                                <div className="h-64 w-full">
                                    <ResponsiveContainer width="100%" height={256}>
                                        <PieChart>
                                            <Pie
                                                data={agentShare}
                                                innerRadius={50}
                                                outerRadius={80}
                                                paddingAngle={3}
                                                dataKey="value"
                                                nameKey="name"
                                                isAnimationActive={false}
                                            >
                                                {agentShare.map((_: unknown, idx: number) => (
                                                    <Cell key={`ag-${idx}`} fill={COLORS[idx % COLORS.length]} />
                                                ))}
                                            </Pie>
                                            <Tooltip contentStyle={{ backgroundColor: '#1F2937', borderColor: '#4B5563', color: '#F3F4F6' }} />
                                            <Legend wrapperStyle={{ fontSize: '11px', color: '#9CA3AF' }} />
                                        </PieChart>
                                    </ResponsiveContainer>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            );
        }

        case 'v_consolidated_user_messages': {
            const shardMap: Record<string, { sortKey: string; shard: string; count: number }> = {};
            const severityMap: Record<string, number> = {};
            const roleSet = new Set<string>();
            let healthyCount = 0;

            data.forEach((d) => {
                const parts = extractDateParts(d.table_date ?? d.timestamp);
                if (parts) {
                    if (!shardMap[parts.sortKey]) {
                        shardMap[parts.sortKey] = { sortKey: parts.sortKey, shard: parts.label, count: 0 };
                    }
                    shardMap[parts.sortKey].count += 1;
                }

                const sev = d.severity ? String(d.severity).trim().toUpperCase() : 'DEFAULT';
                severityMap[sev] = (severityMap[sev] || 0) + 1;
                if (
                    !sev.includes('ERROR') &&
                    !sev.includes('CRITICAL') &&
                    !sev.includes('ALERT') &&
                    !sev.includes('EMERGENCY')
                ) {
                    healthyCount += 1;
                }

                if (d.role !== null && d.role !== undefined && String(d.role).trim() !== '') {
                    roleSet.add(String(d.role).trim());
                }
            });

            const sortedShards = Object.values(shardMap)
                .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
                .map(({ shard, count }) => ({ shard, count }));

            const severityEntries = Object.entries(severityMap).map(([name, value]) => ({ name, value }));
            const totalMsgs = data.length.toLocaleString();
            const shardCount = sortedShards.length;
            const severityHealth = data.length > 0 ? `${Math.round((healthyCount / data.length) * 100)}%` : '—';
            const roleSummary =
                roleSet.size > 0
                    ? Array.from(roleSet)
                          .slice(0, 3)
                          .map((r) => r.charAt(0).toUpperCase() + r.slice(1))
                          .join(', ')
                    : '—';

            return (
                <div className="space-y-6">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Total Messages</div>
                            <div className="text-2xl font-light text-white mt-1">{totalMsgs}</div>
                            <div className="text-[11px] text-blue-400 mt-1">
                                {isSimulated ? 'Simulated sample turns' : 'Loaded message turns'}
                            </div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Date Shards</div>
                            <div className="text-2xl font-light text-purple-400 mt-1">{shardCount}</div>
                            <div className="text-[11px] text-gray-400 mt-1">Distinct calendar days</div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Severity Health</div>
                            <div className="text-2xl font-light text-emerald-400 mt-1">{severityHealth}</div>
                            <div className="text-[11px] text-emerald-400/80 mt-1">Non-error ingestion logs</div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Role Payloads</div>
                            <div className="text-2xl font-light text-white mt-1 truncate">{roleSummary}</div>
                            <div className="text-[11px] text-gray-400 mt-1">Observed message roles</div>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-5">
                            <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                                Message Volume by Date Shard
                            </h4>
                            {sortedShards.length === 0 ? (
                                <EmptyPanelChart message="No message shard records available." />
                            ) : (
                                <div className="h-64 w-full">
                                    <ResponsiveContainer width="100%" height={256}>
                                        <BarChart data={sortedShards}>
                                            <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                                            <XAxis dataKey="shard" stroke="#9CA3AF" fontSize={11} />
                                            <YAxis stroke="#9CA3AF" fontSize={11} />
                                            <Tooltip contentStyle={{ backgroundColor: '#1F2937', borderColor: '#4B5563', color: '#F3F4F6' }} />
                                            <Bar dataKey="count" name="Messages" fill="#6366F1" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                                        </BarChart>
                                    </ResponsiveContainer>
                                </div>
                            )}
                        </div>

                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-5">
                            <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                                Message Severity Distribution
                            </h4>
                            {severityEntries.length === 0 ? (
                                <EmptyPanelChart message="No severity records available." />
                            ) : (
                                <div className="h-64 w-full">
                                    <ResponsiveContainer width="100%" height={256}>
                                        <PieChart>
                                            <Pie
                                                data={severityEntries}
                                                innerRadius={50}
                                                outerRadius={80}
                                                paddingAngle={3}
                                                dataKey="value"
                                                nameKey="name"
                                                isAnimationActive={false}
                                            >
                                                {severityEntries.map((_, idx) => (
                                                    <Cell key={`sev-${idx}`} fill={COLORS[idx % COLORS.length]} />
                                                ))}
                                            </Pie>
                                            <Tooltip contentStyle={{ backgroundColor: '#1F2937', borderColor: '#4B5563', color: '#F3F4F6' }} />
                                            <Legend wrapperStyle={{ fontSize: '11px', color: '#9CA3AF' }} />
                                        </PieChart>
                                    </ResponsiveContainer>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            );
        }

        case 'v_gemini_assist_activity': {
            const userCounts: Record<string, number> = {};
            const stateCounts: Record<string, number> = {};
            const methodCounts: Record<string, number> = {};
            let succeededCount = 0;

            data.forEach((d) => {
                if (d.user_email !== null && d.user_email !== undefined && String(d.user_email).trim() !== '') {
                    const u = String(d.user_email).trim();
                    userCounts[u] = (userCounts[u] || 0) + 1;
                }

                const rawState =
                    d.answer_state !== null && d.answer_state !== undefined && String(d.answer_state).trim() !== ''
                        ? String(d.answer_state).trim().toUpperCase()
                        : 'UNSPECIFIED';
                stateCounts[rawState] = (stateCounts[rawState] || 0) + 1;
                if (rawState === 'SUCCEEDED' || rawState === 'COMPLETED') {
                    succeededCount += 1;
                }

                if (d.method_name !== null && d.method_name !== undefined && String(d.method_name).trim() !== '') {
                    const m = String(d.method_name).trim();
                    methodCounts[m] = (methodCounts[m] || 0) + 1;
                }
            });

            const topUsers = Object.entries(userCounts)
                .map(([user, count]) => ({ user, count }))
                .sort((a, b) => b.count - a.count)
                .slice(0, 6);

            const stateEntries = Object.entries(stateCounts).map(([name, value]) => ({ name, value }));
            const uniqueUsersCount = Object.keys(userCounts).length;
            const completionRate = data.length > 0 ? `${Math.round((succeededCount / data.length) * 100)}%` : '—';
            const methodsList = Object.entries(methodCounts)
                .sort((a, b) => b[1] - a[1])
                .map(([m]) => m);
            const methodsSummary = methodsList.length > 0 ? methodsList.slice(0, 2).join(', ') : '—';

            return (
                <div className="space-y-6">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Assist Interactions</div>
                            <div className="text-2xl font-light text-white mt-1">{data.length.toLocaleString()}</div>
                            <div className="text-[11px] text-blue-400 mt-1">
                                {isSimulated ? 'Simulated assistant calls' : 'Direct assistant calls'}
                            </div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Assisted Employees</div>
                            <div className="text-2xl font-light text-purple-400 mt-1">
                                {uniqueUsersCount.toLocaleString()}
                            </div>
                            <div className="text-[11px] text-gray-400 mt-1">Unique users</div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Completion Rate</div>
                            <div className="text-2xl font-light text-emerald-400 mt-1">{completionRate}</div>
                            <div className="text-[11px] text-emerald-400/80 mt-1">SUCCEEDED status</div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Methods</div>
                            <div className="text-2xl font-light text-white mt-1 truncate">{methodsSummary}</div>
                            <div className="text-[11px] text-gray-400 mt-1">Observed RPC methods</div>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-5">
                            <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                                Answer State Distribution
                            </h4>
                            {stateEntries.length === 0 ? (
                                <EmptyPanelChart message="No answer state records available." />
                            ) : (
                                <div className="h-64 w-full">
                                    <ResponsiveContainer width="100%" height={256}>
                                        <PieChart>
                                            <Pie
                                                data={stateEntries}
                                                innerRadius={50}
                                                outerRadius={80}
                                                paddingAngle={3}
                                                dataKey="value"
                                                nameKey="name"
                                                isAnimationActive={false}
                                            >
                                                {stateEntries.map((_, idx) => (
                                                    <Cell key={`state-${idx}`} fill={COLORS[idx % COLORS.length]} />
                                                ))}
                                            </Pie>
                                            <Tooltip contentStyle={{ backgroundColor: '#1F2937', borderColor: '#4B5563', color: '#F3F4F6' }} />
                                            <Legend wrapperStyle={{ fontSize: '11px', color: '#9CA3AF' }} />
                                        </PieChart>
                                    </ResponsiveContainer>
                                </div>
                            )}
                        </div>

                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-5">
                            <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                                Top Users by Consultations
                            </h4>
                            {topUsers.length === 0 ? (
                                <EmptyPanelChart message="No attributed users in this view." />
                            ) : (
                                <div className="h-64 w-full">
                                    <ResponsiveContainer width="100%" height={256}>
                                        <BarChart layout="vertical" data={topUsers}>
                                            <CartesianGrid strokeDasharray="3 3" stroke="#374151" horizontal={false} />
                                            <XAxis type="number" stroke="#9CA3AF" fontSize={11} />
                                            <YAxis
                                                type="category"
                                                dataKey="user"
                                                stroke="#9CA3AF"
                                                fontSize={9}
                                                width={130}
                                                tickFormatter={(v) => (v.length > 18 ? v.slice(0, 16) + '...' : v)}
                                            />
                                            <Tooltip contentStyle={{ backgroundColor: '#1F2937', borderColor: '#4B5563', color: '#F3F4F6' }} />
                                            <Bar dataKey="count" name="Queries" fill="#8B5CF6" radius={[0, 4, 4, 0]} isAnimationActive={false} />
                                        </BarChart>
                                    </ResponsiveContainer>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            );
        }

        case 'v_gemini_search_activity': {
            const userCounts: Record<string, number> = {};
            const dateMap: Record<string, { sortKey: string; date: string; count: number }> = {};
            const methodCounts: Record<string, number> = {};
            let attributedCount = 0;

            data.forEach((d) => {
                if (d.user_email !== null && d.user_email !== undefined && String(d.user_email).trim() !== '') {
                    const u = String(d.user_email).trim();
                    userCounts[u] = (userCounts[u] || 0) + 1;
                }

                if (d.attribution_token !== null && d.attribution_token !== undefined && String(d.attribution_token).trim() !== '') {
                    attributedCount += 1;
                }

                if (d.method_name !== null && d.method_name !== undefined && String(d.method_name).trim() !== '') {
                    const m = String(d.method_name).trim();
                    methodCounts[m] = (methodCounts[m] || 0) + 1;
                }

                const parts = extractDateParts(d.timestamp ?? d.event_time);
                if (parts) {
                    if (!dateMap[parts.sortKey]) {
                        dateMap[parts.sortKey] = { sortKey: parts.sortKey, date: parts.label, count: 0 };
                    }
                    dateMap[parts.sortKey].count += 1;
                }
            });

            const searchTimeline = Object.values(dateMap)
                .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
                .map(({ date, count }) => ({ date, count }));

            const topMethod =
                Object.entries(methodCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || '—';
            const attributedRate =
                data.length > 0 ? `${Math.round((attributedCount / data.length) * 100)}%` : '—';
            const uniqueCallersCount = Object.keys(userCounts).length;

            return (
                <div className="space-y-6">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Search Operations</div>
                            <div className="text-2xl font-light text-white mt-1">{data.length.toLocaleString()}</div>
                            <div className="text-[11px] text-blue-400 mt-1">
                                {isSimulated ? 'Simulated search lookups' : 'Data source lookups'}
                            </div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Primary Method</div>
                            <div className="text-2xl font-light text-emerald-400 mt-1 truncate">{topMethod}</div>
                            <div className="text-[11px] text-emerald-400/80 mt-1">Observed search RPC</div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Attributed Queries</div>
                            <div className="text-2xl font-light text-purple-400 mt-1">{attributedRate}</div>
                            <div className="text-[11px] text-gray-400 mt-1">Attribution tokens populated</div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Unique Callers</div>
                            <div className="text-2xl font-light text-white mt-1">
                                {uniqueCallersCount.toLocaleString()}
                            </div>
                            <div className="text-[11px] text-gray-400 mt-1">Enterprise callers</div>
                        </div>
                    </div>

                    <div className="bg-gray-900 border border-gray-700 rounded-lg p-5">
                        <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                            Search Query Volume Over Time
                        </h4>
                        {searchTimeline.length === 0 ? (
                            <EmptyPanelChart message="No search query records available in this view." />
                        ) : (
                            <div className="h-56 w-full">
                                <ResponsiveContainer width="100%" height={224}>
                                    <AreaChart data={searchTimeline}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                                        <XAxis dataKey="date" stroke="#9CA3AF" fontSize={11} />
                                        <YAxis stroke="#9CA3AF" fontSize={11} />
                                        <Tooltip contentStyle={{ backgroundColor: '#1F2937', borderColor: '#4B5563', color: '#F3F4F6' }} />
                                        <Area type="monotone" dataKey="count" name="Searches" stroke="#06B6D4" fill="#06B6D4" fillOpacity={0.2} isAnimationActive={false} />
                                    </AreaChart>
                                </ResponsiveContainer>
                            </div>
                        )}
                    </div>
                </div>
            );
        }

        default:
            return null;
    }
};

export default ActivityAndMessagePanels;
