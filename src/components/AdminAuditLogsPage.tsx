import React, { useState, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Lock,
  RefreshCw,
  Search,
  Shield,
  Eye,
  EyeOff,
  LogOut,
  AlertCircle
} from 'lucide-react';

interface AuditLogEntry {
  id: string;
  created_at: string;
  actor_type: string;
  actor_id: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  before: unknown;
  after: unknown;
  outcome: string;
  severity: 'info' | 'warn' | 'error' | 'critical' | string;
  ip: string | null;
  user_agent: string | null;
  request_id: string | null;
  metadata: Record<string, unknown> | null;
}

interface FilterState {
  action: string;
  actor_id: string;
  entity_id: string;
  severity: string;
  from: string;
  to: string;
  limit: string;
}

const DEFAULT_FILTERS: FilterState = {
  action: '',
  actor_id: '',
  entity_id: '',
  severity: '',
  from: '',
  to: '',
  limit: '50'
};

function formatTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('en-IN', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
  } catch {
    return iso;
  }
}

function severityClass(severity: string): string {
  switch (String(severity).toLowerCase()) {
    case 'critical':
      return 'bg-red-100 text-red-800 border-red-200';
    case 'error':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'warn':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

function outcomeClass(outcome: string): string {
  const norm = String(outcome).toLowerCase();
  if (norm === 'success') return 'text-emerald-700 bg-emerald-50 border-emerald-200';
  if (norm === 'denied') return 'text-amber-800 bg-amber-50 border-amber-200';
  return 'text-red-700 bg-red-50 border-red-200';
}

export const AdminAuditLogsPage: React.FC = () => {
  const navigate = useNavigate();

  // Admin API key is intentionally kept strictly in React memory (never persisted to localStorage/sessionStorage)
  const [adminKeyInput, setAdminKeyInput] = useState('');
  const [activeAdminKey, setActiveAdminKey] = useState('');
  const [showKey, setShowKey] = useState(false);

  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedRowIds, setExpandedRowIds] = useState<Record<string, boolean>>({});

  const abortRef = useRef<AbortController | null>(null);

  const fetchLogs = useCallback(
    async (keyToUse: string, activeFilters: FilterState, cursor: string | null = null) => {
      if (!keyToUse.trim()) {
        setErrorMsg('Enter your Admin API Key to view audit logs.');
        return;
      }

      if (abortRef.current) {
        abortRef.current.abort();
      }
      const controller = new AbortController();
      abortRef.current = controller;

      if (cursor) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
      }
      setErrorMsg(null);

      try {
        const params = new URLSearchParams();
        if (activeFilters.action.trim()) params.set('action', activeFilters.action.trim());
        if (activeFilters.actor_id.trim()) params.set('actor_id', activeFilters.actor_id.trim());
        if (activeFilters.entity_id.trim()) params.set('entity_id', activeFilters.entity_id.trim());
        if (activeFilters.severity.trim()) params.set('severity', activeFilters.severity.trim());
        if (activeFilters.from.trim()) {
          const fromDate = new Date(activeFilters.from.trim());
          if (!Number.isNaN(fromDate.getTime())) params.set('from', fromDate.toISOString());
        }
        if (activeFilters.to.trim()) {
          const toDate = new Date(activeFilters.to.trim());
          if (!Number.isNaN(toDate.getTime())) params.set('to', toDate.toISOString());
        }
        const parsedLimit = Math.min(200, Math.max(1, Number(activeFilters.limit) || 50));
        params.set('limit', String(parsedLimit));
        if (cursor) params.set('cursor', cursor);

        const res = await fetch(`/api/admin/audit-logs?${params.toString()}`, {
          method: 'GET',
          headers: {
            'x-admin-key': keyToUse.trim(),
            Accept: 'application/json'
          },
          signal: controller.signal
        });

        const payload = await res.json().catch(() => ({}));
        if (!res.ok || !payload?.success) {
          const msg = payload?.error || payload?.message || `Request failed (${res.status})`;
          setErrorMsg(msg);
          if (res.status === 401) {
            setActiveAdminKey('');
            setLogs([]);
            setNextCursor(null);
            setHasMore(false);
          }
          return;
        }

        setActiveAdminKey(keyToUse.trim());
        const incoming: AuditLogEntry[] = Array.isArray(payload.logs) ? payload.logs : [];
        setLogs((prev) => (cursor ? [...prev, ...incoming] : incoming));
        setNextCursor(payload.nextCursor || null);
        setHasMore(Boolean(payload.hasMore && payload.nextCursor));
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        setErrorMsg(err?.message || 'Failed to load audit logs.');
      } finally {
        setIsLoading(false);
        setIsLoadingMore(false);
      }
    },
    []
  );

  const handleUnlockSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchLogs(adminKeyInput, filters, null);
  };

  const handleApplyFilters = (e: React.FormEvent) => {
    e.preventDefault();
    setExpandedRowIds({});
    fetchLogs(activeAdminKey, filters, null);
  };

  const handleResetFilters = () => {
    setFilters(DEFAULT_FILTERS);
    setExpandedRowIds({});
    if (activeAdminKey) {
      fetchLogs(activeAdminKey, DEFAULT_FILTERS, null);
    }
  };

  const handleLock = () => {
    if (abortRef.current) abortRef.current.abort();
    setActiveAdminKey('');
    setAdminKeyInput('');
    setLogs([]);
    setNextCursor(null);
    setHasMore(false);
    setExpandedRowIds({});
    setErrorMsg(null);
  };

  const toggleRow = (id: string) => {
    setExpandedRowIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Sticky Minimal Header */}
      <header className="sticky top-0 z-20 bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => navigate('/')}
              aria-label="Back to store"
              className="p-2 -ml-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <Shield className="w-4 h-4 text-slate-700 shrink-0" />
              <h1 className="text-base sm:text-lg font-semibold text-slate-900 truncate">
                Audit Logs
              </h1>
              <span className="hidden sm:inline-flex items-center whitespace-nowrap text-[11px] font-medium px-2 py-0.5 rounded border border-slate-200 bg-slate-100 text-slate-600">
                Read-only
              </span>
            </div>
          </div>

          {activeAdminKey && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => fetchLogs(activeAdminKey, filters, null)}
                disabled={isLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              <button
                type="button"
                onClick={handleLock}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                Lock
              </button>
            </div>
          )}
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        {!activeAdminKey ? (
          <section
            aria-label="Administrator authentication"
            className="max-w-md mx-auto mt-8 bg-white border border-slate-200 rounded-xl p-6 shadow-xs"
          >
            <div className="flex items-center gap-2.5 mb-2">
              <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center text-slate-700">
                <Lock className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">Admin Access Required</h2>
                <p className="text-xs text-slate-500">
                  Append-only security &amp; operational event log
                </p>
              </div>
            </div>

            <form onSubmit={handleUnlockSubmit} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="audit-admin-key"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Admin API Key
                </label>
                <div className="relative">
                  <input
                    id="audit-admin-key"
                    type={showKey ? 'text' : 'password'}
                    value={adminKeyInput}
                    onChange={(e) => setAdminKeyInput(e.target.value)}
                    placeholder="Enter API_SECRET_KEY"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full h-10 pl-3 pr-10 text-sm rounded-lg border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((s) => !s)}
                    aria-label={showKey ? 'Hide admin key' : 'Show admin key'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800"
                  >
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Held in memory for this view only; cleared on refresh or lock.
                </p>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isLoading || !adminKeyInput.trim()}
                className="w-full h-10 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                {isLoading ? 'Verifying...' : 'Unlock Audit Logs'}
              </button>
            </form>
          </section>
        ) : (
          <div className="space-y-4">
            {/* Filters */}
            <form
              onSubmit={handleApplyFilters}
              aria-label="Audit log filters"
              className="bg-white border border-slate-200 rounded-xl p-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="filter-action" className="block text-[11px] font-medium text-slate-600 mb-1">
                    Action
                  </label>
                  <input
                    id="filter-action"
                    type="text"
                    value={filters.action}
                    onChange={(e) => setFilters((f) => ({ ...f, action: e.target.value }))}
                    placeholder="e.g. auth.phone_login"
                    className="w-full h-9 px-2.5 text-xs rounded-lg border border-slate-300 bg-white focus:outline-none focus:border-slate-500"
                  />
                </div>

                <div>
                  <label htmlFor="filter-actor" className="block text-[11px] font-medium text-slate-600 mb-1">
                    Actor ID
                  </label>
                  <input
                    id="filter-actor"
                    type="text"
                    value={filters.actor_id}
                    onChange={(e) => setFilters((f) => ({ ...f, actor_id: e.target.value }))}
                    placeholder="User UUID or masked ID"
                    className="w-full h-9 px-2.5 text-xs rounded-lg border border-slate-300 bg-white focus:outline-none focus:border-slate-500"
                  />
                </div>

                <div>
                  <label htmlFor="filter-entity" className="block text-[11px] font-medium text-slate-600 mb-1">
                    Entity ID
                  </label>
                  <input
                    id="filter-entity"
                    type="text"
                    value={filters.entity_id}
                    onChange={(e) => setFilters((f) => ({ ...f, entity_id: e.target.value }))}
                    placeholder="Order ID, product ID..."
                    className="w-full h-9 px-2.5 text-xs rounded-lg border border-slate-300 bg-white focus:outline-none focus:border-slate-500"
                  />
                </div>

                <div>
                  <label htmlFor="filter-severity" className="block text-[11px] font-medium text-slate-600 mb-1">
                    Severity
                  </label>
                  <select
                    id="filter-severity"
                    value={filters.severity}
                    onChange={(e) => setFilters((f) => ({ ...f, severity: e.target.value }))}
                    className="w-full h-9 px-2.5 text-xs rounded-lg border border-slate-300 bg-white focus:outline-none focus:border-slate-500"
                  >
                    <option value="">All severities</option>
                    <option value="info">info</option>
                    <option value="warn">warn</option>
                    <option value="error">error</option>
                    <option value="critical">critical</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="filter-from" className="block text-[11px] font-medium text-slate-600 mb-1">
                    From (local time)
                  </label>
                  <input
                    id="filter-from"
                    type="datetime-local"
                    value={filters.from}
                    onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))}
                    className="w-full h-9 px-2.5 text-xs rounded-lg border border-slate-300 bg-white focus:outline-none focus:border-slate-500"
                  />
                </div>

                <div>
                  <label htmlFor="filter-to" className="block text-[11px] font-medium text-slate-600 mb-1">
                    To (local time)
                  </label>
                  <input
                    id="filter-to"
                    type="datetime-local"
                    value={filters.to}
                    onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))}
                    className="w-full h-9 px-2.5 text-xs rounded-lg border border-slate-300 bg-white focus:outline-none focus:border-slate-500"
                  />
                </div>

                <div>
                  <label htmlFor="filter-limit" className="block text-[11px] font-medium text-slate-600 mb-1">
                    Page size (max 200)
                  </label>
                  <select
                    id="filter-limit"
                    value={filters.limit}
                    onChange={(e) => setFilters((f) => ({ ...f, limit: e.target.value }))}
                    className="w-full h-9 px-2.5 text-xs rounded-lg border border-slate-300 bg-white focus:outline-none focus:border-slate-500"
                  >
                    <option value="25">25</option>
                    <option value="50">50</option>
                    <option value="100">100</option>
                    <option value="200">200</option>
                  </select>
                </div>

                <div className="flex items-end gap-2">
                  <button
                    type="submit"
                    disabled={isLoading}
                    className="flex-1 h-9 inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Search className="w-3.5 h-3.5" />
                    Apply
                  </button>
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    disabled={isLoading}
                    className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Reset
                  </button>
                </div>
              </div>
            </form>

            {errorMsg && (
              <div
                role="alert"
                className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Results Table */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between text-xs text-slate-500">
                <span>
                  Showing <strong className="text-slate-900">{logs.length}</strong> event(s)
                </span>
                <span className="font-mono text-[11px]">Immutable · Min retention 2 years</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-2.5 pl-4 pr-2 w-8">
                        <span className="sr-only">Expand</span>
                      </th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Time</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Severity</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Action</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Outcome</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Actor</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Entity</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">IP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {isLoading && logs.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-12 text-center text-slate-500">
                          Loading audit events...
                        </td>
                      </tr>
                    ) : logs.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-12 text-center text-slate-500">
                          No audit log rows match the current filters.
                        </td>
                      </tr>
                    ) : (
                      logs.map((row) => {
                        const isExpanded = Boolean(expandedRowIds[row.id]);
                        return (
                          <React.Fragment key={row.id}>
                            <tr className="hover:bg-slate-50/80 transition-colors">
                              <td className="py-2.5 pl-4 pr-2 align-middle">
                                <button
                                  type="button"
                                  onClick={() => toggleRow(row.id)}
                                  aria-expanded={isExpanded}
                                  aria-label={isExpanded ? `Collapse details for ${row.action}` : `Expand details for ${row.action}`}
                                  className="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-200/60"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="w-4 h-4" />
                                  ) : (
                                    <ChevronRight className="w-4 h-4" />
                                  )}
                                </button>
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap font-mono text-[11px] text-slate-600">
                                {formatTimestamp(row.created_at)}
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded border text-[11px] font-medium ${severityClass(
                                    row.severity
                                  )}`}
                                >
                                  {row.severity}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap font-mono font-medium text-slate-900">
                                {row.action}
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded border text-[11px] font-medium ${outcomeClass(
                                    row.outcome
                                  )}`}
                                >
                                  {row.outcome}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap text-slate-700">
                                <span className="text-slate-400 mr-1">{row.actor_type}:</span>
                                <span className="font-mono">{row.actor_id || '—'}</span>
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap text-slate-700">
                                {row.entity_type || row.entity_id ? (
                                  <>
                                    {row.entity_type && (
                                      <span className="text-slate-400 mr-1">{row.entity_type}:</span>
                                    )}
                                    <span className="font-mono">{row.entity_id || '—'}</span>
                                  </>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap font-mono text-[11px] text-slate-600">
                                {row.ip || '—'}
                              </td>
                            </tr>

                            {isExpanded && (
                              <tr className="bg-slate-50/70">
                                <td colSpan={8} className="px-4 py-3">
                                  <div className="space-y-3">
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] text-slate-600">
                                      <div>
                                        <span className="font-semibold text-slate-700">Row ID: </span>
                                        <span className="font-mono break-all">{row.id}</span>
                                      </div>
                                      <div>
                                        <span className="font-semibold text-slate-700">Request ID: </span>
                                        <span className="font-mono break-all">{row.request_id || '—'}</span>
                                      </div>
                                      <div>
                                        <span className="font-semibold text-slate-700">User Agent: </span>
                                        <span className="font-mono break-all">{row.user_agent || '—'}</span>
                                      </div>
                                    </div>

                                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                                      <div>
                                        <div className="text-[11px] font-semibold text-slate-700 mb-1">
                                          Before
                                        </div>
                                        <pre className="p-2.5 rounded-lg bg-white border border-slate-200 text-[11px] font-mono text-slate-700 overflow-x-auto max-h-60">
                                          {JSON.stringify(row.before ?? null, null, 2)}
                                        </pre>
                                      </div>
                                      <div>
                                        <div className="text-[11px] font-semibold text-slate-700 mb-1">
                                          After
                                        </div>
                                        <pre className="p-2.5 rounded-lg bg-white border border-slate-200 text-[11px] font-mono text-slate-700 overflow-x-auto max-h-60">
                                          {JSON.stringify(row.after ?? null, null, 2)}
                                        </pre>
                                      </div>
                                      <div>
                                        <div className="text-[11px] font-semibold text-slate-700 mb-1">
                                          Metadata
                                        </div>
                                        <pre className="p-2.5 rounded-lg bg-white border border-slate-200 text-[11px] font-mono text-slate-700 overflow-x-auto max-h-60">
                                          {JSON.stringify(row.metadata ?? {}, null, 2)}
                                        </pre>
                                      </div>
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {hasMore && nextCursor && (
                <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex justify-center">
                  <button
                    type="button"
                    onClick={() => fetchLogs(activeAdminKey, filters, nextCursor)}
                    disabled={isLoadingMore}
                    className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                  >
                    {isLoadingMore ? 'Loading more...' : 'Load More'}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
