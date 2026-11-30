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

export interface ChoiceItem {
    name: string;
    value: number;
    [key: string]: unknown;
}

export interface FeedbackItem {
    agent?: string;
    agent_name?: string;
    thumbsUp?: number;
    thumbsDown?: number;
    total?: number;
    [key: string]: unknown;
}

export interface OperationalOverviewLiveData {
    aiChoices?: ChoiceItem[];
    feedback?: FeedbackItem[];
    [key: string]: unknown;
}

interface ChoicesAndFeedbackPanelsProps {
    viewId: string;
    data: Record<string, unknown>[];
    overviewLiveData?: OperationalOverviewLiveData;
    isSimulated?: boolean;
}

const COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899', '#06B6D4', '#84CC16', '#F97316'];

const isPositiveFeedback = (val: unknown): boolean => {
    const s = String(val || '').trim().toUpperCase();
    return s === 'LIKE' || s === 'POSITIVE' || s === 'THUMBS_UP' || s === 'UP';
};

const isNegativeFeedback = (val: unknown): boolean => {
    const s = String(val || '').trim().toUpperCase();
    return s === 'DISLIKE' || s === 'NEGATIVE' || s === 'THUMBS_DOWN' || s === 'DOWN';
};

const normalizeFinishReason = (raw: unknown): string => {
    if (raw === null || raw === undefined) return 'UNSPECIFIED';
    const trimmed = String(raw).trim();
    return trimmed ? trimmed.toUpperCase() : 'UNSPECIFIED';
};

const parseFeedbackReasons = (raw: unknown): string[] => {
    if (raw === null || raw === undefined) return [];
    if (Array.isArray(raw)) {
        return raw.map((item) => String(item ?? '').trim()).filter(Boolean);
    }
    const str = String(raw).trim();
    if (!str) return [];
    if (str.startsWith('[')) {
        try {
            const parsed = JSON.parse(str);
            if (Array.isArray(parsed)) {
                return parsed.map((item) => String(item ?? '').trim()).filter(Boolean);
            }
        } catch {
            // Fall back to returning the raw string if JSON parsing fails
        }
    }
    return [str];
};

const getFinishReasonColor = (reason: string, index: number = 0): string => {
    const norm = (reason || '').toUpperCase().trim();
    if (norm === 'STOP') return '#3B82F6';
    if (norm === 'MAX_TOKENS') return '#F59E0B';
    if (norm === 'SAFETY' || norm === 'BLOCKED') return '#EC4899';
    if (norm === 'RECITATION') return '#8B5CF6';
    if (norm.includes('ERROR') || norm === 'OTHER') return '#EF4444';
    return COLORS[index % COLORS.length];
};

const EmptyPanelChart: React.FC<{ message?: string }> = ({
    message = 'No records available in this view.'
}) => (
    <div className="h-64 w-full flex items-center justify-center rounded-lg border border-gray-800 bg-gray-950/40 text-xs text-gray-500">
        {message}
    </div>
);

export const ChoicesAndFeedbackPanels: React.FC<ChoicesAndFeedbackPanelsProps> = ({
    viewId,
    data,
    overviewLiveData,
    isSimulated = false
}) => {
    switch (viewId) {
        case 'v_consolidated_ai_choices': {
            const finishMap: Record<string, number> = {};

            if (overviewLiveData?.aiChoices && overviewLiveData.aiChoices.length > 0) {
                overviewLiveData.aiChoices.forEach((c: ChoiceItem) => {
                    const key = normalizeFinishReason(c.name);
                    finishMap[key] = (finishMap[key] || 0) + (Number(c.value) || 0);
                });
            } else {
                data.forEach((d) => {
                    const r = normalizeFinishReason(d.finish_reason);
                    finishMap[r] = (finishMap[r] || 0) + 1;
                });
            }

            const choicesData: ChoiceItem[] = Object.entries(finishMap)
                .map(([name, value]) => ({ name, value }))
                .sort((a, b) => b.value - a.value);

            const totalChoices = choicesData.reduce((acc: number, c: ChoiceItem) => acc + (c.value || 0), 0);
            const stopCount = choicesData.find((c: ChoiceItem) => c.name.toUpperCase() === 'STOP')?.value || 0;
            const errorCount = choicesData
                .filter((c: ChoiceItem) => c.name.toUpperCase().includes('ERROR'))
                .reduce((acc: number, c: ChoiceItem) => acc + (c.value || 0), 0);
            const maxTokensCount =
                choicesData.find((c: ChoiceItem) => c.name.toUpperCase() === 'MAX_TOKENS')?.value || 0;

            return (
                <div className="space-y-6">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Total Choices</div>
                            <div className="text-2xl font-light text-white mt-1">{totalChoices.toLocaleString()}</div>
                            <div className="text-[11px] text-blue-400 mt-1">
                                {isSimulated ? 'Simulated finish decisions' : 'LLM finish decisions'}
                            </div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Normal Completions</div>
                            <div className="text-2xl font-light text-emerald-400 mt-1">
                                {stopCount.toLocaleString()}
                            </div>
                            <div className="text-[11px] text-emerald-400/80 mt-1">STOP status</div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Max Tokens Truncated</div>
                            <div className="text-2xl font-light text-amber-400 mt-1">
                                {maxTokensCount.toLocaleString()}
                            </div>
                            <div className="text-[11px] text-amber-400/80 mt-1">Output ceiling reached</div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Generation Errors</div>
                            <div className="text-2xl font-light text-rose-400 mt-1">
                                {errorCount.toLocaleString()}
                            </div>
                            <div className="text-[11px] text-rose-400/80 mt-1">Error completions</div>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-5">
                            <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                                Finish Reasons Breakdown
                            </h4>
                            {choicesData.length === 0 ? (
                                <EmptyPanelChart message="No model finish reason records available." />
                            ) : (
                                <div className="h-64 w-full">
                                    <ResponsiveContainer width="100%" height={256}>
                                        <PieChart>
                                            <Pie
                                                data={choicesData}
                                                innerRadius={50}
                                                outerRadius={80}
                                                paddingAngle={3}
                                                dataKey="value"
                                                nameKey="name"
                                                isAnimationActive={false}
                                            >
                                                {choicesData.map((entry: ChoiceItem, index: number) => (
                                                    <Cell key={`cell-${index}`} fill={getFinishReasonColor(entry.name, index)} />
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
                                Choice Frequency
                            </h4>
                            {choicesData.length === 0 ? (
                                <EmptyPanelChart message="No model choice frequency records available." />
                            ) : (
                                <div className="h-64 w-full">
                                    <ResponsiveContainer width="100%" height={256}>
                                        <BarChart data={choicesData}>
                                            <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                                            <XAxis dataKey="name" stroke="#9CA3AF" fontSize={11} />
                                            <YAxis stroke="#9CA3AF" fontSize={11} />
                                            <Tooltip contentStyle={{ backgroundColor: '#1F2937', borderColor: '#4B5563', color: '#F3F4F6' }} />
                                            <Bar dataKey="value" name="Count" fill="#3B82F6" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                                        </BarChart>
                                    </ResponsiveContainer>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            );
        }

        case 'v_admin_feedback_review': {
            const posCount = data.filter((d) => isPositiveFeedback(d.feedback_type)).length;
            const negCount = data.filter((d) => isNegativeFeedback(d.feedback_type)).length;
            const ratedTotal = posCount + negCount;
            const posRate = ratedTotal > 0 ? `${Math.round((posCount / ratedTotal) * 100)}%` : '—';

            const reasonsMap: Record<string, number> = {};
            const agentCounts: Record<string, number> = {};

            data.forEach((d) => {
                const parsedReasons = parseFeedbackReasons(d.feedback_reasons);
                if (parsedReasons.length > 0) {
                    parsedReasons.forEach((r) => {
                        reasonsMap[r] = (reasonsMap[r] || 0) + 1;
                    });
                } else if (isNegativeFeedback(d.feedback_type)) {
                    reasonsMap['REASON_UNSPECIFIED'] = (reasonsMap['REASON_UNSPECIFIED'] || 0) + 1;
                }

                if (d.agent_name !== null && d.agent_name !== undefined && String(d.agent_name).trim() !== '') {
                    const ag = String(d.agent_name).trim();
                    agentCounts[ag] = (agentCounts[ag] || 0) + 1;
                }
            });

            const flaggedReasons = Object.entries(reasonsMap)
                .map(([reason, count]) => ({ reason, count }))
                .sort((a, b) => b.count - a.count);

            const totalReasonTags = flaggedReasons.reduce((acc, item) => acc + item.count, 0);
            const topMonitoredAgent =
                Object.entries(agentCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || '—';

            const sentimentSlices = [
                { name: 'Positive (Thumbs Up)', value: posCount, fill: '#10B981' },
                { name: 'Negative (Thumbs Down)', value: negCount, fill: '#EF4444' }
            ].filter((s) => s.value > 0);

            return (
                <div className="space-y-6">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Total Reviews</div>
                            <div className="text-2xl font-light text-white mt-1">{data.length.toLocaleString()}</div>
                            <div className="text-[11px] text-blue-400 mt-1">
                                {isSimulated ? 'Simulated feedback logs' : 'Processed feedback logs'}
                            </div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Positive Rate</div>
                            <div className="text-2xl font-light text-emerald-400 mt-1">{posRate}</div>
                            <div className="text-[11px] text-gray-400 mt-1">{posCount} Up / {negCount} Down</div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Flagged Reasons</div>
                            <div className="text-2xl font-light text-amber-400 mt-1">
                                {totalReasonTags.toLocaleString()}
                            </div>
                            <div className="text-[11px] text-gray-400 mt-1">Categorized feedback tags</div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Top Monitored Agent</div>
                            <div className="text-xl font-light text-white mt-1 truncate">{topMonitoredAgent}</div>
                            <div className="text-[11px] text-gray-400 mt-1">Most reviewed agent</div>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-5">
                            <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                                Feedback Sentiment Breakdown
                            </h4>
                            {sentimentSlices.length === 0 ? (
                                <EmptyPanelChart message="No rated feedback submissions available." />
                            ) : (
                                <div className="h-64 w-full">
                                    <ResponsiveContainer width="100%" height={256}>
                                        <PieChart>
                                            <Pie
                                                data={sentimentSlices}
                                                innerRadius={50}
                                                outerRadius={80}
                                                paddingAngle={3}
                                                dataKey="value"
                                                nameKey="name"
                                                isAnimationActive={false}
                                            >
                                                {sentimentSlices.map((slice, idx) => (
                                                    <Cell key={`sent-${idx}`} fill={slice.fill} />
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
                                Flagged Reasons
                            </h4>
                            <div className="space-y-3">
                                {flaggedReasons.length > 0 ? (
                                    flaggedReasons.map((item, idx) => (
                                        <div key={idx} className="p-3 bg-gray-950/80 rounded border border-gray-800 flex justify-between items-center">
                                            <span className="text-xs text-gray-300 font-mono">{item.reason}</span>
                                            <span className={`text-xs px-2 py-0.5 rounded ${item.reason.includes('UNSPECIFIED') ? 'bg-gray-800 text-gray-400' : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'}`}>
                                                {item.count} {item.count === 1 ? 'occurrence' : 'occurrences'}
                                            </span>
                                        </div>
                                    ))
                                ) : (
                                    <div className="h-52 flex items-center justify-center rounded-lg border border-gray-800 bg-gray-950/40 text-xs text-gray-500">
                                        No flagged feedback reasons recorded.
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            );
        }

        case 'v_agent_feedback': {
            const hasOverviewFeedback =
                overviewLiveData?.feedback !== undefined && overviewLiveData.feedback.length > 0;
            const totalPos = hasOverviewFeedback
                ? overviewLiveData!.feedback!.reduce((acc: number, f: FeedbackItem) => acc + (f.thumbsUp || 0), 0)
                : data.filter((d) => isPositiveFeedback(d.feedback)).length;
            const totalNeg = hasOverviewFeedback
                ? overviewLiveData!.feedback!.reduce((acc: number, f: FeedbackItem) => acc + (f.thumbsDown || 0), 0)
                : data.filter((d) => isNegativeFeedback(d.feedback)).length;
            const ratedTotal = totalPos + totalNeg;
            const totalRatings = hasOverviewFeedback
                ? overviewLiveData!.feedback!.reduce(
                      (acc: number, f: FeedbackItem) => acc + (f.total ?? (f.thumbsUp || 0) + (f.thumbsDown || 0)),
                      0
                  )
                : data.length;

            const satisfaction = ratedTotal > 0 ? `${Math.round((totalPos / ratedTotal) * 100)}%` : '—';

            const feedbackByAgent = hasOverviewFeedback
                ? overviewLiveData!.feedback!
                : (() => {
                      const agMap: Record<string, { agent: string; thumbsUp: number; thumbsDown: number }> = {};
                      data.forEach((d) => {
                          const ag = d.agent_name ? String(d.agent_name) : 'General';
                          if (!agMap[ag]) agMap[ag] = { agent: ag, thumbsUp: 0, thumbsDown: 0 };
                          if (isPositiveFeedback(d.feedback)) agMap[ag].thumbsUp++;
                          if (isNegativeFeedback(d.feedback)) agMap[ag].thumbsDown++;
                      });
                      return Object.values(agMap);
                  })();

            return (
                <div className="space-y-6">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Total Ratings</div>
                            <div className="text-2xl font-light text-white mt-1">{totalRatings.toLocaleString()}</div>
                            <div className="text-[11px] text-blue-400 mt-1">
                                {isSimulated ? 'Simulated submissions' : 'End-user submissions'}
                            </div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Thumbs Up</div>
                            <div className="text-2xl font-light text-emerald-400 mt-1">{totalPos.toLocaleString()}</div>
                            <div className="text-[11px] text-emerald-400/80 mt-1">Positive ratings</div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Thumbs Down</div>
                            <div className="text-2xl font-light text-rose-400 mt-1">{totalNeg.toLocaleString()}</div>
                            <div className="text-[11px] text-rose-400/80 mt-1">Needs improvement</div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Satisfaction</div>
                            <div className="text-2xl font-light text-purple-400 mt-1">{satisfaction}</div>
                            <div className="text-[11px] text-gray-400 mt-1">
                                {ratedTotal > 0 ? `${ratedTotal.toLocaleString()} rated reviews` : 'No rated reviews'}
                            </div>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-5">
                            <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                                Feedback Ratings by Agent
                            </h4>
                            {feedbackByAgent.length === 0 ? (
                                <EmptyPanelChart message="No agent feedback ratings submitted yet." />
                            ) : (
                                <div className="h-64 w-full">
                                    <ResponsiveContainer width="100%" height={256}>
                                        <BarChart data={feedbackByAgent}>
                                            <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                                            <XAxis dataKey="agent" stroke="#9CA3AF" fontSize={11} />
                                            <YAxis stroke="#9CA3AF" fontSize={11} />
                                            <Tooltip contentStyle={{ backgroundColor: '#1F2937', borderColor: '#4B5563', color: '#F3F4F6' }} />
                                            <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '10px' }} />
                                            <Bar dataKey="thumbsUp" name="Thumbs Up" fill="#10B981" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                                            <Bar dataKey="thumbsDown" name="Thumbs Down" fill="#EF4444" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                                        </BarChart>
                                    </ResponsiveContainer>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            );
        }

        case 'v_agent_feedback_detailed': {
            const total = data.length;
            const avgPrompt = total
                ? Math.round(
                      data.reduce((acc, d) => acc + (typeof d.prompt === 'string' ? d.prompt.length : 0), 0) / total
                  )
                : 0;
            const avgResult = total
                ? Math.round(
                      data.reduce((acc, d) => acc + (typeof d.result === 'string' ? d.result.length : 0), 0) / total
                  )
                : 0;
            const withAssistToken = data.filter(
                (d) => d.assist_token !== null && d.assist_token !== undefined && String(d.assist_token).trim() !== ''
            ).length;
            const assistTokenRate = total > 0 ? `${Math.round((withAssistToken / total) * 100)}%` : '—';

            const lengthData = data.map((d, i) => ({
                turn: `Turn #${i + 1}`,
                promptLen: typeof d.prompt === 'string' ? d.prompt.length : 0,
                resultLen: typeof d.result === 'string' ? d.result.length : 0
            }));

            return (
                <div className="space-y-6">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Detailed Records</div>
                            <div className="text-2xl font-light text-white mt-1">{total.toLocaleString()}</div>
                            <div className="text-[11px] text-blue-400 mt-1">
                                {isSimulated ? 'Simulated prompt + result turns' : 'Full prompt + result turns'}
                            </div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Avg Prompt Length</div>
                            <div className="text-2xl font-light text-emerald-400 mt-1">
                                {total > 0 ? `${avgPrompt.toLocaleString()} chars` : '—'}
                            </div>
                            <div className="text-[11px] text-gray-400 mt-1">Input characters</div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Avg Result Length</div>
                            <div className="text-2xl font-light text-purple-400 mt-1">
                                {total > 0 ? `${avgResult.toLocaleString()} chars` : '—'}
                            </div>
                            <div className="text-[11px] text-gray-400 mt-1">Output characters</div>
                        </div>
                        <div className="bg-gray-900 border border-gray-700 rounded-lg p-4">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Assist Tokens</div>
                            <div className="text-2xl font-light text-white mt-1">{assistTokenRate}</div>
                            <div className="text-[11px] text-emerald-400/80 mt-1">Tokens correlated</div>
                        </div>
                    </div>

                    <div className="bg-gray-900 border border-gray-700 rounded-lg p-5">
                        <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                            Prompt vs Agent Response Character Length
                        </h4>
                        {lengthData.length === 0 ? (
                            <EmptyPanelChart message="No detailed feedback records available." />
                        ) : (
                            <div className="h-64 w-full">
                                <ResponsiveContainer width="100%" height={256}>
                                    <BarChart data={lengthData}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                                        <XAxis dataKey="turn" stroke="#9CA3AF" fontSize={11} />
                                        <YAxis stroke="#9CA3AF" fontSize={11} />
                                        <Tooltip contentStyle={{ backgroundColor: '#1F2937', borderColor: '#4B5563', color: '#F3F4F6' }} />
                                        <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '10px' }} />
                                        <Bar dataKey="promptLen" name="Prompt Length" fill="#3B82F6" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                                        <Bar dataKey="resultLen" name="Result Length" fill="#10B981" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                                    </BarChart>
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

export default ChoicesAndFeedbackPanels;
