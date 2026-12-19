import { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import api from '../api/axios';
import useDebounce from '../utils/useDebounce';
import Pagination from '../components/Pagination';
import {
  AUDIT_ACTIONS,
  AUDIT_ACTION_LABELS,
  AUDIT_TARGET_LABELS,
  POSITION_KIND_LABELS,
  ROLE_LABELS,
  STATUS_LABELS,
} from '../constants';
import { formatDateTime } from '../utils/format';
import { describePosition } from '../utils/position';

const PAGE_SIZE = 10;
const EMPTY_FILTERS = { search: '', action: '', from: '', to: '' };

const control =
  'rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink focus:outline-none focus:border-primary focus:ring-2 focus:ring-secondary/40';

// Turns the few safe facts stored with an entry into one readable line.
const describeDetails = (details = {}) => {
  if (details.from && details.to) {
    return `${POSITION_KIND_LABELS[details.kind] || 'Changed'}: ${describePosition(details.from)} → ${describePosition(details.to)}`;
  }

  const parts = [];
  if (details.role) parts.push(`Role: ${ROLE_LABELS[details.role] || details.role}`);
  if (details.department) parts.push(`Department: ${details.department}`);
  if (details.team) parts.push(`Team: ${details.team}`);
  if (details.head) parts.push(`Head: ${details.head}`);
  if (details.status) parts.push(`Status: ${STATUS_LABELS[details.status] || details.status}`);
  if (details.invited) parts.push('Invited by email');  
  if (details.changed?.length) parts.push(`Changed: ${details.changed.join(', ')}`);
  return parts.join(' · ') || '-';
};

const AuditLogPage = () => {
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  // "key" records which request these results belong to, so "loading" can be worked out
  const [data, setData] = useState({ key: null, logs: [], total: 0, totalPages: 1 });
  const [error, setError] = useState('');

  const debouncedSearch = useDebounce(filters.search);
  const { action, from, to } = filters;

  // What to ask the backend for. Rebuilt only when a filter or the page changes.
  const params = useMemo(() => {
    const next = { page, limit: PAGE_SIZE };
    if (debouncedSearch.trim()) next.search = debouncedSearch.trim();
    if (action) next.action = action;
    if (from) next.from = from;
    if (to) next.to = to;
    return next;
  }, [debouncedSearch, action, from, to, page]);

  const requestKey = JSON.stringify(params);
  const loading = data.key !== requestKey;

  useEffect(() => {
    let cancelled = false;

    api
      .get('/audit', { params })
      .then((res) => {
        if (cancelled) return;
        setData({ key: requestKey, ...res.data });
        setError('');
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err.response?.data?.message || 'Could not load the audit log.');
        setData((prev) => ({ ...prev, key: requestKey })); // stop the loading state
      });

    return () => {
      cancelled = true;
    };
  }, [params, requestKey]);

  const updateFilter = (name, value) => {
    setFilters((prev) => ({ ...prev, [name]: value }));
    setPage(1);
  };

  const clearFilters = () => {
    setFilters(EMPTY_FILTERS);
    setPage(1);
  };

  const hasFilters = Object.values(filters).some(Boolean);

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-dark">Audit log</h1>
        <p className="text-muted">
          Who did what to whom, and when. Entries cannot be changed or deleted.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-status-inactive/30 bg-status-inactive-soft px-4 py-3 text-sm text-status-inactive-text"
        >
          {error}
        </div>
      )}

      {/* Filters */}
      <div className="bg-surface border border-line rounded-2xl p-4 mb-4 flex flex-wrap items-end gap-3">
        <div className="relative flex-1 min-w-52">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={filters.search}
            onChange={(e) => updateFilter('search', e.target.value)}
            placeholder="Search by a person, department or team name"
            className={`${control} w-full pl-9`}
          />
        </div>

        <select
          value={action}
          onChange={(e) => updateFilter('action', e.target.value)}
          className={control}
          aria-label="Action"
        >
          <option value="">All actions</option>
          {AUDIT_ACTIONS.map((key) => (
            <option key={key} value={key}>
              {AUDIT_ACTION_LABELS[key]}
            </option>
          ))}
        </select>

        <label className="text-xs text-muted">
          From
          <input
            type="date"
            value={from}
            onChange={(e) => updateFilter('from', e.target.value)}
            className={`${control} block mt-1`}
          />
        </label>
        <label className="text-xs text-muted">
          To
          <input
            type="date"
            value={to}
            onChange={(e) => updateFilter('to', e.target.value)}
            className={`${control} block mt-1`}
          />
        </label>

        {hasFilters && (
          <button onClick={clearFilters} className="text-sm font-medium text-primary hover:text-primary-hover pb-2">
            Clear filters
          </button>
        )}
      </div>

      {/* Table */}
      <div className="bg-surface border border-line rounded-2xl overflow-hidden">
        {loading && data.logs.length === 0 ? (
          <div className="p-10 text-center text-sm text-muted">Loading the log...</div>
        ) : data.logs.length === 0 ? (
          <div className="p-10 text-center text-sm text-muted">
            {hasFilters ? 'No entries match these filters.' : 'Nothing has been recorded yet.'}
          </div>
        ) : (
          <div className={`overflow-x-auto ${loading ? 'opacity-60' : ''}`}>
            <table className="w-full min-w-205 text-sm">
              <thead className="bg-background text-left text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-5 py-3 font-medium">When</th>
                  <th className="px-5 py-3 font-medium">Who</th>
                  <th className="px-5 py-3 font-medium">What</th>
                  <th className="px-5 py-3 font-medium">About</th>
                  <th className="px-5 py-3 font-medium">Details</th>
                </tr>
              </thead>
              <tbody>
                {data.logs.map((log) => (
                  <tr key={log._id} className="border-t border-line align-top hover:bg-background/60">
                    <td className="px-5 py-3 text-ink whitespace-nowrap">{formatDateTime(log.createdAt)}</td>
                    <td className="px-5 py-3">
                      <p className="font-medium text-dark">{log.actorName}</p>
                      <p className="text-xs text-muted">{ROLE_LABELS[log.actorRole] || log.actorRole}</p>
                    </td>
                    <td className="px-5 py-3 text-ink">{AUDIT_ACTION_LABELS[log.action] || log.action}</td>
                    <td className="px-5 py-3">
                      <p className="font-medium text-dark">{log.targetName || '-'}</p>
                      <p className="text-xs text-muted">{AUDIT_TARGET_LABELS[log.targetType] || log.targetType}</p>
                    </td>
                    <td className="px-5 py-3 text-muted">{describeDetails(log.details)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <Pagination page={page} totalPages={data.totalPages} total={data.total} limit={PAGE_SIZE} onPageChange={setPage} />
      </div>
    </div>
  );
};

export default AuditLogPage;