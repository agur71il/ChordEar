import { SourceError, type SongQuery } from '@chordear/core';
import { NotSentError } from './hostLimiter';

/**
 * A site marked as blocking our server. Requests to it are not sent while it is marked.
 *
 * A mark starts **temporary** (`probeAt` set): one request re-checks the site 10 minutes, 12, 24 and 48 hours after
 * it was marked. A check the site answers removes the mark; only when all four fail does the mark become permanent
 * (no `probeAt`), and a permanent mark is removed by hand only. Marks written by hand have no `probeAt`.
 */
export interface BlockedSite {
  at: number;
  reason: string;
  /** Temporary mark: when the next re-check is due. */
  probeAt?: number;
  /** Re-checks that failed so far. */
  probes?: number;
  /** When the last re-check failed and the mark became permanent. */
  confirmedAt?: number;
}

export interface BlockedSitesStore {
  list(): Promise<Record<string, BlockedSite>>;
  mark(id: string, site: BlockedSite): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Re-checks of a temporary mark, after the time it was marked. */
export const PROBE_DELAYS_MS = [10 * 60_000, 12 * 3600_000, 24 * 3600_000, 48 * 3600_000] as const;

/** Detail of the attempts that were not made because the site is marked as blocking us. */
export const BLOCKED_DETAIL = 'marked as blocking our server';

export const isBlockedError = (error: unknown): boolean => error instanceof SourceError && error.message.includes(BLOCKED_DETAIL);

export const isTemporary = (site: BlockedSite): boolean => typeof site.probeAt === 'number';

/** What happened to a site's mark (logged as `stat site`). */
export type SiteEvent =
  | { event: 'temporary'; site: string; reason: string; probeAt: number }
  | { event: 'probe-failed'; site: string; reason: string; probes: number; probeAt: number }
  | { event: 'permanent'; site: string; reason: string; probes: number }
  | { event: 'unmarked'; site: string; probes: number };

export interface BlockListOptions {
  /** How often the marks are re-read from the store (another server instance may have added one). */
  refreshMs?: number;
  now?: () => number;
  onChange?: (event: SiteEvent) => void;
  onError?: (error: unknown) => void;
}

/**
 * Sites marked as blocking our server, shared by all server instances through the store. Reads are served from memory
 * (refreshed in the background), so checking a site costs nothing.
 */
export class BlockList {
  private sites: Record<string, BlockedSite> = {};
  private loadedAt = -Infinity;
  private loading: Promise<void> | null = null;
  private readonly refreshMs: number;
  private readonly now: () => number;

  constructor(
    private readonly store: BlockedSitesStore | null,
    private readonly options: BlockListOptions = {},
  ) {
    this.refreshMs = options.refreshMs ?? 5 * 60_000;
    this.now = options.now ?? Date.now;
  }

  /** Loads the marks once; later calls refresh them in the background when they are older than `refreshMs`. */
  async ready(): Promise<void> {
    if (!this.store) return;
    const stale = this.now() - this.loadedAt >= this.refreshMs;
    if (stale && !this.loading) {
      this.loading = this.store
        .list()
        .then((sites) => {
          // The store is the truth: a mark removed by hand there lets the site be tried again.
          this.sites = sites;
          this.loadedAt = this.now();
        })
        .catch((error: unknown) => {
          this.loadedAt = this.now();
          this.options.onError?.(error);
        })
        .finally(() => {
          this.loading = null;
        });
    }
    if (this.loadedAt === -Infinity && this.loading) await this.loading;
  }

  isBlocked(id: string): boolean {
    return Object.hasOwn(this.sites, id);
  }

  blocked(): Record<string, BlockedSite> {
    return { ...this.sites };
  }

  /** Marks a site temporarily; its first re-check is due 10 minutes later. */
  async mark(id: string, reason: string): Promise<void> {
    if (this.isBlocked(id)) return;
    const at = this.now();
    const site: BlockedSite = { at, reason, probeAt: at + PROBE_DELAYS_MS[0], probes: 0 };
    this.sites[id] = site;
    this.options.onChange?.({ event: 'temporary', site: id, reason, probeAt: site.probeAt! });
    await this.save(id, site);
  }

  /** Temporary marks whose re-check is due. */
  due(): string[] {
    const now = this.now();
    return Object.entries(this.sites)
      .filter(([, s]) => isTemporary(s) && s.probeAt! <= now)
      .map(([id]) => id);
  }

  /** The result of a re-check: the site answered (mark removed), or failed (next re-check, or permanent after the last). */
  async probed(id: string, answered: boolean, reason = ''): Promise<void> {
    const site = this.sites[id];
    if (!site || !isTemporary(site)) return;
    const probes = (site.probes ?? 0) + (answered ? 0 : 1);
    if (answered) {
      delete this.sites[id];
      this.options.onChange?.({ event: 'unmarked', site: id, probes });
      await this.store?.remove(id).catch((error: unknown) => this.options.onError?.(error));
      return;
    }
    const failedReason = reason || site.reason;
    if (probes >= PROBE_DELAYS_MS.length) {
      const permanent: BlockedSite = { at: site.at, reason: failedReason, probes, confirmedAt: this.now() };
      this.sites[id] = permanent;
      this.options.onChange?.({ event: 'permanent', site: id, reason: failedReason, probes });
      await this.save(id, permanent);
      return;
    }
    const next: BlockedSite = { ...site, reason: failedReason, probes, probeAt: site.at + PROBE_DELAYS_MS[probes]! };
    this.sites[id] = next;
    this.options.onChange?.({ event: 'probe-failed', site: id, reason: failedReason, probes, probeAt: next.probeAt! });
    await this.save(id, next);
  }

  private async save(id: string, site: BlockedSite) {
    await this.store?.mark(id, site).catch((error: unknown) => this.options.onError?.(error));
  }
}

/** A site to re-check: one plain request with a well-known song in its language. */
export interface ProbeSource {
  id: string;
  langs: readonly string[];
  fetch(query: SongQuery): Promise<unknown>;
}

const PROBE_SONGS: Record<'he' | 'en', SongQuery> = {
  he: { title: 'ירושלים של זהב', artist: 'נעמי שמר', lang: 'he' },
  en: { title: 'Yellow', artist: 'Coldplay', lang: 'en' },
};

/**
 * Re-checks every temporary mark that is due, one request per site. Any answer counts (a song, "not found", even a
 * page we can't read); only a timeout, a network error or a refusal counts as a failed check. A check that could not
 * be sent (our own limit) is left for the next run.
 */
export async function probeDueSites(blockList: BlockList, sources: readonly ProbeSource[]): Promise<{ site: string; answered: boolean }[]> {
  const results: { site: string; answered: boolean }[] = [];
  for (const id of blockList.due()) {
    const source = sources.find((s) => s.id === id);
    if (!source) continue;
    const query = PROBE_SONGS[source.langs.includes('he') ? 'he' : 'en'];
    try {
      await source.fetch(query);
      await blockList.probed(id, true);
      results.push({ site: id, answered: true });
    } catch (error) {
      if (error instanceof NotSentError) continue;
      const failed = error instanceof SourceError && (error.kind === 'transient' || error.kind === 'rate-limited');
      await blockList.probed(id, !failed, failed ? error.message : '');
      results.push({ site: id, answered: !failed });
    }
  }
  return results;
}
