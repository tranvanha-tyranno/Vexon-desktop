import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { OPEN_CHAMBER_LOGO_ART } from '@/components/ui/openChamberLogoArt';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { subscribeCredentialChanges } from '@/lib/opencode/integration-catalog';
import { openExternalUrl } from '@/lib/url';
import { cn } from '@/lib/utils';
import { useConfigStore } from '@/stores/useConfigStore';
import {
  formatVexonBalance,
  formatVexonBalanceDelta,
  useVexonBillingStore,
  type VexonBalanceTransaction,
} from '@/stores/useVexonBillingStore';
import { getCurrentIntlLocale } from '@/lib/i18n';
import { useShallow } from 'zustand/react/shallow';

const BALANCE_TWEEN_MS = 520;
const VEXON_SHOP_URL = 'https://vexonshop.shop';

const formatTransactionTime = (iso?: string): string | null => {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const now = new Date();
  const sameDay = date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate();
  try {
    return new Intl.DateTimeFormat(
      getCurrentIntlLocale(),
      sameDay
        ? { hour: '2-digit', minute: '2-digit' }
        : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' },
    ).format(date);
  } catch {
    return null;
  }
};

const getTransactionLabel = (tx: VexonBalanceTransaction): string => {
  if (tx.model?.trim()) return tx.model.trim();
  if (tx.reason?.trim()) return tx.reason.trim();
  return tx.delta < 0 ? 'Usage' : 'Top-up';
};

const HeaderVexonShopButtonComponent: React.FC<{ buttonClassName: string }> = ({ buttonClassName }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <button
        type="button"
        onClick={() => void openExternalUrl(VEXON_SHOP_URL)}
        aria-label="Open vexonshop.shop"
        data-vexon-shop-link="true"
        className={cn(
          buttonClassName,
          'p-0.5 hover:opacity-90 active:scale-95 transition-transform',
        )}
      >
        <svg
          width="18"
          height="18"
          viewBox="-68 -68 136 136"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="size-[18px] shrink-0"
          aria-hidden="true"
        >
          <rect
            x="-68"
            y="-68"
            width="136"
            height="136"
            rx="30"
            fill={OPEN_CHAMBER_LOGO_ART.colors.tileBg}
          />
          <path d={OPEN_CHAMBER_LOGO_ART.hexPath} fill={OPEN_CHAMBER_LOGO_ART.colors.hex} />
          <path
            d={OPEN_CHAMBER_LOGO_ART.vPath}
            fill="none"
            stroke={OPEN_CHAMBER_LOGO_ART.colors.v}
            strokeWidth={OPEN_CHAMBER_LOGO_ART.vStroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </TooltipTrigger>
    <TooltipContent side="bottom">
      <span>vexonshop.shop</span>
    </TooltipContent>
  </Tooltip>
);

export const HeaderVexonShopButton = React.memo(HeaderVexonShopButtonComponent);

const HeaderVexonBalanceComponent: React.FC<{ buttonClassName: string }> = ({ buttonClassName }) => {
  const isConnected = useConfigStore((state) => state.isConnected);
  const {
    signedIn,
    balance,
    balanceUnit,
    balanceCurrency,
    lastTransaction,
    transactions,
    recentDeltas,
    streamStatus,
    isLoadingBalance,
    startRealtime,
    loadBalance,
    loadPricing,
  } = useVexonBillingStore(useShallow((state) => ({
    signedIn: state.signedIn,
    balance: state.balance,
    balanceUnit: state.balanceUnit,
    balanceCurrency: state.balanceCurrency,
    lastTransaction: state.lastTransaction,
    transactions: state.transactions,
    recentDeltas: state.recentDeltas,
    streamStatus: state.streamStatus,
    isLoadingBalance: state.isLoadingBalance,
    startRealtime: state.startRealtime,
    loadBalance: state.loadBalance,
    loadPricing: state.loadPricing,
  })));

  const [displayBalance, setDisplayBalance] = React.useState<number | null>(balance);
  const animatedFromRef = React.useRef<number | null>(balance);
  const [pulseState, setPulseState] = React.useState<{ id: string; kind: 'credit' | 'debit' } | null>(null);

  React.useEffect(() => {
    if (!isConnected) return;
    const stopRealtime = startRealtime();
    const unsubscribeCredentials = subscribeCredentialChanges(() => {
      void loadBalance();
    }, null);
    return () => {
      unsubscribeCredentials();
      stopRealtime();
    };
  }, [isConnected, startRealtime, loadBalance]);

  React.useEffect(() => {
    if (balance === null) {
      animatedFromRef.current = null;
      setDisplayBalance(null);
      return;
    }
    const startValue = animatedFromRef.current;
    if (startValue === null || Math.abs(balance - startValue) < 1e-9) {
      animatedFromRef.current = balance;
      setDisplayBalance(balance);
      return;
    }

    const prefersReducedMotion = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion || typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      animatedFromRef.current = balance;
      setDisplayBalance(balance);
      return;
    }

    let rafId = 0;
    const startedAt = performance.now();
    const diff = balance - startValue;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / BALANCE_TWEEN_MS);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = progress >= 1 ? balance : startValue + diff * eased;
      animatedFromRef.current = current;
      setDisplayBalance(current);
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [balance]);

  const latestDelta = recentDeltas[recentDeltas.length - 1] ?? null;
  const latestDeltaId = latestDelta?.id ?? null;
  const latestDeltaAmount = latestDelta?.delta ?? null;

  React.useEffect(() => {
    if (!latestDeltaId || latestDeltaAmount === null) return;
    const kind: 'credit' | 'debit' = latestDeltaAmount > 0 ? 'credit' : 'debit';
    setPulseState({ id: latestDeltaId, kind });
    const timer = window.setTimeout(() => {
      setPulseState((current) => (current?.id === latestDeltaId ? null : current));
    }, 900);
    return () => window.clearTimeout(timer);
  }, [latestDeltaId, latestDeltaAmount]);

  if (!signedIn || balance === null) {
    return null;
  }

  const formattedBalance = formatVexonBalance(balance, balanceUnit, balanceCurrency);
  const renderedBalance = formatVexonBalance(displayBalance ?? balance, balanceUnit, balanceCurrency);
  const historyItems = transactions.length > 0
    ? transactions.slice(0, 5)
    : (lastTransaction ? [lastTransaction] : []);

  return (
    <div className="relative flex items-center" data-vexon-balance="true">
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={() => {
              void loadBalance();
              void loadPricing({ refresh: true });
            }}
            aria-label={`Vexon balance: ${formattedBalance}`}
            className={cn(
              buttonClassName,
              'w-auto gap-1.5 px-2 tabular-nums transition-all duration-300',
              pulseState?.kind === 'debit' && 'oc-vexon-pill-debit text-[var(--status-error)] bg-[var(--status-error-background)]/65',
              pulseState?.kind === 'credit' && 'oc-vexon-pill-credit oc-vexon-sheen text-[var(--status-success)] bg-[var(--status-success-background)]/75',
              !pulseState && latestDelta && latestDelta.delta < 0 && 'text-[var(--status-error)]',
              !pulseState && latestDelta && latestDelta.delta > 0 && 'text-[var(--status-success)]',
            )}
          >
            <span key={pulseState?.id ?? 'idle'} className={cn('inline-flex items-center', pulseState && 'oc-vexon-coin-pop')}>
              <Icon
                name="money-dollar-circle"
                className={cn('size-3.5 shrink-0', isLoadingBalance && 'opacity-70')}
              />
            </span>
            <span dir="ltr" className="typography-meta font-medium">
              {renderedBalance}
            </span>
            {streamStatus === 'live' ? (
              <span
                className="size-1.5 rounded-full bg-[var(--status-success)] shrink-0"
                aria-hidden="true"
              />
            ) : null}
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end" sideOffset={6} surface="card" className="w-72 p-3">
          <div className="flex flex-col gap-2 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground font-medium">Vexon balance</span>
              <span className="font-semibold text-foreground tabular-nums">{formattedBalance}</span>
            </div>

            <div className="border-t border-border/60 pt-2">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  Recent history
                </span>
                {historyItems.length > 0 ? (
                  <span className="text-[10px] text-muted-foreground tabular-nums">
                    {historyItems.length}/5
                  </span>
                ) : null}
              </div>

              {historyItems.length > 0 ? (
                <ul className="flex flex-col gap-1.5" data-vexon-balance-history="true">
                  {historyItems.map((tx, index) => {
                    const isDebit = tx.delta < 0;
                    const timeLabel = formatTransactionTime(tx.createdAt);
                    return (
                      <li
                        key={tx.id ?? `${tx.createdAt ?? 'tx'}-${tx.delta}-${index}`}
                        className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1"
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span
                            className={cn(
                              'inline-flex size-4 shrink-0 items-center justify-center rounded-full',
                              isDebit
                                ? 'bg-[var(--status-error-background)] text-[var(--status-error)]'
                                : 'bg-[var(--status-success-background)] text-[var(--status-success)]',
                            )}
                          >
                            <Icon
                              name={isDebit ? 'arrow-down' : 'arrow-up'}
                              className="size-2.5"
                              aria-hidden="true"
                            />
                          </span>
                          <div className="min-w-0 flex flex-col">
                            <span className="truncate font-medium text-foreground leading-tight">
                              {getTransactionLabel(tx)}
                            </span>
                            {timeLabel ? (
                              <span className="text-[10px] text-muted-foreground leading-tight tabular-nums">
                                {timeLabel}
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <span
                          className={cn(
                            'shrink-0 tabular-nums font-semibold',
                            isDebit ? 'text-[var(--status-error)]' : 'text-[var(--status-success)]',
                          )}
                        >
                          {formatVexonBalanceDelta(tx.delta, balanceUnit, balanceCurrency)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="py-1 text-[11px] text-muted-foreground">
                  No recent transactions yet
                </p>
              )}
            </div>

            <div className="border-t border-border/60 pt-1.5 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                {streamStatus === 'live' ? (
                  <span className="size-1.5 rounded-full bg-[var(--status-success)]" aria-hidden="true" />
                ) : null}
                <span>{streamStatus === 'live' ? 'Realtime sync active' : 'Click to refresh'}</span>
              </span>
              {streamStatus === 'live' ? <span>Click to refresh</span> : null}
            </div>
          </div>
        </TooltipContent>
      </Tooltip>

      <div className="pointer-events-none absolute inset-e-0 top-full z-50 mt-1.5 flex flex-col items-end gap-1">
        {recentDeltas.map((event) => {
          const isDebit = event.delta < 0;
          return (
            <span
              key={event.id}
              data-vexon-balance-delta={event.delta}
              className={cn(
                'oc-vexon-credit-float inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-tight tabular-nums',
                isDebit
                  ? 'oc-vexon-credit-float--debit border-[var(--status-error)]/35 text-[var(--status-error)]'
                  : 'oc-vexon-credit-float--credit oc-vexon-sheen border-[var(--status-success)]/40 text-[var(--status-success)]',
              )}
            >
              <Icon
                name={isDebit ? 'arrow-down' : 'arrow-up'}
                className="size-3 shrink-0"
                aria-hidden="true"
              />
              <span>{formatVexonBalanceDelta(event.delta, event.unit, event.currency)}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
};

export const HeaderVexonBalance = React.memo(HeaderVexonBalanceComponent);
