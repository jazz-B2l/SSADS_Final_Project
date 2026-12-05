import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ColumnDef } from '@tanstack/react-table';
import {
  ShieldCheck,
  ShieldAlert,
  Anchor,
  RefreshCw,
  FlaskConical,
  Info,
} from 'lucide-react';
import { bankApi, labDemoControls } from '../api/client';
import type { BrokenChainRow, IntegrityStatusResponse, LedgerAnchor } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { DataTable } from '../components/DataTable';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContainer';
import { en } from '../i18n/en';
import { formatDateTime, formatDateTimeCompact } from '../utils/formatting';
import { shortHash } from '../utils/masking';

export function LedgerIntegrityPage() {
  const { sessionToken } = useAuth();
  const { pushToast } = useToast();

  const [status, setStatus] = useState<IntegrityStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const [checkingChain, setCheckingChain] = useState(false);
  const [verifyingAnchors, setVerifyingAnchors] = useState(false);

  const load = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    setError(false);
    try {
      const res = await bankApi.getIntegrityStatus(sessionToken);
      setStatus(res);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [sessionToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRunChainCheck = async () => {
    if (!sessionToken || checkingChain) return;
    setCheckingChain(true);
    try {
      const res = await bankApi.runChainCheck(sessionToken);
      setStatus(res);
      pushToast({
        tone: res.problemCount === 0 ? 'success' : 'error',
        title:
          res.problemCount === 0
            ? en.integrity.level1CleanBadge
            : en.integrity.level1BrokenBadge(res.problemCount),
      });
    } catch {
      pushToast({
        tone: 'error',
        title: en.common.genericErrorTitle,
        description: en.common.genericErrorDesc,
      });
    } finally {
      setCheckingChain(false);
    }
  };

  const handleVerifyAnchors = async () => {
    if (!sessionToken || verifyingAnchors) return;
    setVerifyingAnchors(true);
    try {
      const res = await bankApi.verifyAnchors(sessionToken);
      setStatus(res);
      const mismatches = res.anchors.filter((a) => a.verification === 'mismatch').length;
      pushToast({
        tone: mismatches === 0 ? 'success' : 'error',
        title:
          mismatches === 0
            ? 'Blockchain Merkle anchors verified'
            : `Anchor verification detected ${mismatches} mismatch`,
      });
    } catch {
      pushToast({
        tone: 'error',
        title: en.common.genericErrorTitle,
        description: en.common.genericErrorDesc,
      });
    } finally {
      setVerifyingAnchors(false);
    }
  };

  const handleToggleTamper = () => {
    if (!labDemoControls) return;
    const nextEnabled = !labDemoControls.isTamperingSimulated();
    const updated = labDemoControls.setSimulateTampering(nextEnabled);
    setStatus(updated);
    pushToast({
      tone: nextEnabled ? 'error' : 'success',
      title: nextEnabled
        ? 'Lab Demo: Simulated tampering active'
        : 'Lab Demo: Clean ledger state restored',
      description: nextEnabled
        ? 'Broken hash chain, Merkle anchor mismatch, and critical alert triggered.'
        : 'Tampered records and demo alert cleared.',
    });
  };

  const brokenColumns = useMemo<ColumnDef<BrokenChainRow, unknown>[]>(
    () => [
      {
        accessorKey: 'transaction_id',
        header: en.integrity.brokenColumns.txId,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-bold text-[var(--color-red)] dark:text-[#F29BA7]">
            {row.original.transaction_id}
          </span>
        ),
      },
      {
        accessorKey: 'account_id',
        header: en.integrity.brokenColumns.accountId,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.account_id}</span>,
      },
      {
        accessorKey: 'chain_seq',
        header: en.integrity.brokenColumns.chainSeq,
        cell: ({ row }) => (
          <span className="font-mono text-xs tabular-nums">#{row.original.chain_seq}</span>
        ),
      },
      {
        accessorKey: 'prev_hash',
        header: en.integrity.brokenColumns.prevHash,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-[var(--color-purple)] dark:text-[#C4B2F5]">
            {shortHash(row.original.prev_hash, 12, 'GENESIS')}
          </span>
        ),
      },
      {
        accessorKey: 'row_hash',
        header: en.integrity.brokenColumns.rowHash,
        cell: ({ row }) => (
          <span className="font-mono text-xs">{shortHash(row.original.row_hash, 12)}</span>
        ),
      },
      {
        accessorKey: 'problem',
        header: en.integrity.brokenColumns.problem,
        cell: ({ row }) => (
          <span className="text-xs font-medium text-[var(--color-red)] dark:text-[#F29BA7]">
            {row.original.problem}
          </span>
        ),
      },
    ],
    []
  );

  const anchorColumns = useMemo<ColumnDef<LedgerAnchor, unknown>[]>(
    () => [
      {
        accessorKey: 'anchor_id',
        header: en.integrity.anchorColumns.anchorId,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-bold text-[var(--color-purple)] dark:text-[#C4B2F5]">
            {row.original.anchor_id}
          </span>
        ),
      },
      {
        accessorKey: 'source',
        header: en.integrity.anchorColumns.source,
        cell: ({ row }) => (
          <span className="rounded bg-[var(--bg-surface-muted)] px-2 py-0.5 font-mono text-xs">
            {row.original.source}
          </span>
        ),
      },
      {
        id: 'range',
        header: en.integrity.anchorColumns.idRange,
        cell: ({ row }) => (
          <span className="font-mono text-xs">
            {row.original.first_id} .. {row.original.last_id}
          </span>
        ),
      },
      {
        accessorKey: 'row_count',
        header: en.integrity.anchorColumns.rowCount,
        cell: ({ row }) => (
          <span className="font-mono text-xs tabular-nums">{row.original.row_count}</span>
        ),
      },
      {
        accessorKey: 'merkle_root',
        header: en.integrity.anchorColumns.merkleRoot,
        cell: ({ row }) => (
          <span className="font-mono text-xs">{shortHash(row.original.merkle_root, 14)}…</span>
        ),
      },
      {
        accessorKey: 'chain_tx_id',
        header: en.integrity.anchorColumns.chainTxId,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-[var(--text-secondary)]">
            {row.original.chain_tx_id ? `${shortHash(row.original.chain_tx_id, 12)}…` : '—'}
          </span>
        ),
      },
      {
        accessorKey: 'block_number',
        header: en.integrity.anchorColumns.blockNumber,
        cell: ({ row }) => (
          <span className="font-mono text-xs tabular-nums">
            {row.original.block_number ?? '—'}
          </span>
        ),
      },
      {
        accessorKey: 'status',
        header: en.integrity.anchorColumns.status,
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        accessorKey: 'anchored_at',
        header: en.integrity.anchorColumns.anchoredAt,
        cell: ({ row }) => (
          <span
            title={formatDateTime(row.original.anchored_at)}
            className="text-xs text-[var(--text-secondary)] tabular-nums"
          >
            {formatDateTimeCompact(row.original.anchored_at)}
          </span>
        ),
      },
      {
        accessorKey: 'verification',
        header: en.integrity.anchorColumns.verification,
        cell: ({ row }) => <StatusBadge status={row.original.verification} />,
      },
    ],
    []
  );

  const tamperActive = Boolean(status?.tamperSimulated);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
          {en.integrity.title}
        </h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">{en.integrity.subtitle}</p>
      </div>

      {/* Mock-layer-only Lab Demo Tamper Toggle */}
      {labDemoControls && (
        <section
          aria-label="Lab Demo Controls"
          className={`app-card flex flex-col justify-between gap-4 border-2 p-4 sm:flex-row sm:items-center ${
            tamperActive
              ? 'border-[var(--color-red)] bg-[var(--color-red-soft)]/50'
              : 'border-[var(--color-purple)]/45 bg-[var(--color-purple-soft)]/45'
          }`}
        >
          <div className="flex items-start gap-3">
            <FlaskConical
              className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-purple)] dark:text-[#C4B2F5]"
              aria-hidden="true"
            />
            <div>
              <div className="inline-flex items-center gap-2">
                <span className="rounded bg-[var(--color-purple)] px-2 py-0.5 text-[10px] font-bold tracking-wider text-white">
                  {en.integrity.labDemoBadge}
                </span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                {tamperActive ? en.integrity.tamperActiveNotice : en.integrity.labDemoDesc}
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={tamperActive}
            onClick={handleToggleTamper}
            className={`inline-flex shrink-0 items-center gap-2.5 rounded-md border px-4 py-2 text-xs font-bold transition ${
              tamperActive
                ? 'border-[var(--color-red)] bg-[var(--color-red)] text-white'
                : 'border-[var(--color-purple)] bg-[var(--bg-surface)] text-[var(--color-purple)] hover:bg-[var(--color-purple-soft)] dark:text-[#C4B2F5]'
            }`}
          >
            <span>{en.integrity.simulateTamperLabel}</span>
            <span className="rounded bg-black/15 px-1.5 py-0.5 font-mono text-[10px] uppercase">
              {tamperActive ? 'ON' : 'OFF'}
            </span>
          </button>
        </section>
      )}

      {loading ? (
        <LoadingSkeleton cards={2} rows={5} />
      ) : error || !status ? (
        <ErrorState onRetry={() => void load()} />
      ) : (
        <>
          {/* Explanation Panel */}
          <section className="app-card flex items-start gap-3 border-s-4 border-s-[var(--color-purple)] p-4">
            <Info
              className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-purple)] dark:text-[#C4B2F5]"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-bold text-[var(--text-primary)]">
                {en.integrity.explanationTitle} — {en.integrity.explanationHighlight}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                {en.integrity.explanationBody}
              </p>
            </div>
          </section>

          {/* Level 1: Hash chain check */}
          <section className="app-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-subtle)] pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="text-base font-bold text-[var(--text-primary)]">
                    {en.integrity.level1Title}
                  </h2>
                  {status.problemCount === 0 ? (
                    <span className="inline-flex items-center gap-1.5 rounded border border-[var(--color-teal)]/35 bg-[var(--color-teal-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--color-teal-ink)]">
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      {en.integrity.level1CleanBadge}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded border border-[var(--color-red)]/40 bg-[var(--color-red-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--color-red)] dark:text-[#F29BA7]">
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      {en.integrity.level1BrokenBadge(status.problemCount)}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-[var(--text-secondary)] tabular-nums">
                  {en.integrity.level1LastRun}: {formatDateTime(status.lastChainCheckAt)} ·{' '}
                  {en.integrity.level1RowsChecked}: {status.totalTransactionsChecked}
                </p>
              </div>

              <div className="flex items-center gap-2">
                {status.problemCount > 0 && (
                  <Link
                    to="/playbook#ledger-verification-failed"
                    className="rounded-md border border-[var(--color-red)]/40 bg-[var(--color-red-soft)] px-3 py-2 text-xs font-semibold text-[var(--color-red)] dark:text-[#F29BA7]"
                  >
                    Open Playbook
                  </Link>
                )}
                <button
                  type="button"
                  disabled={checkingChain}
                  onClick={() => void handleRunChainCheck()}
                  className="inline-flex items-center gap-2 rounded-md bg-[var(--color-navy)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--color-navy-hover)] disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${checkingChain ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>
                    {checkingChain ? en.integrity.level1Checking : en.integrity.level1Button}
                  </span>
                </button>
              </div>
            </div>

            {status.brokenRows.length === 0 ? (
              <EmptyState
                title={en.integrity.level1EmptyTitle}
                description={en.integrity.level1EmptyDesc}
                icon={<ShieldCheck className="h-6 w-6 text-[var(--color-teal)]" aria-hidden="true" />}
              />
            ) : (
              <DataTable
                data={status.brokenRows}
                columns={brokenColumns}
                ariaLabel="Broken hash chain rows"
              />
            )}
          </section>

          {/* Level 2: Blockchain anchors */}
          <section className="app-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-subtle)] pb-4">
              <div className="flex items-center gap-2.5">
                <Anchor
                  className="h-5 w-5 text-[var(--color-purple)] dark:text-[#C4B2F5]"
                  aria-hidden="true"
                />
                <h2 className="text-base font-bold text-[var(--text-primary)]">
                  {en.integrity.level2Title}
                </h2>
              </div>

              <button
                type="button"
                disabled={verifyingAnchors}
                onClick={() => void handleVerifyAnchors()}
                className="inline-flex items-center gap-2 rounded-md bg-[var(--color-purple)] px-4 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${verifyingAnchors ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>
                  {verifyingAnchors ? en.integrity.level2Verifying : en.integrity.level2Button}
                </span>
              </button>
            </div>

            <DataTable
              data={status.anchors}
              columns={anchorColumns}
              ariaLabel={en.integrity.level2Title}
            />
          </section>
        </>
      )}
    </div>
  );
}
