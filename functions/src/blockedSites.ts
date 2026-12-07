import { SourceError } from '@chordear/core';

/** Marks a site as blocking our server. Requests to it are not sent any more until the mark is removed by hand. */
export interface BlockedSite {
  at: number;
  reason: string;
}

export interface BlockedSitesStore {
  list(): Promise<Record<string, BlockedSite>>;
  mark(id: string, site: BlockedSite): Promise<void>;
}

/** Detail of the attempts that were not made because the site is marked as blocking us. */
export const BLOCKED_DETAIL = 'marked as blocking our server';

export const isBlockedError = (error: unknown): boolean => error instanceof SourceError && error.message.includes(BLOCKED_DETAIL);

export interface BlockListOptions {
  /** How often the marks are re-read from the store (another server instance may have added one). */
  refreshMs?: number;
  now?: () => number;
  onMarked?: (id: string, site: BlockedSite) => void;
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

  async mark(id: string, reason: string): Promise<void> {
    if (this.isBlocked(id)) return;
    const site = { at: this.now(), reason };
    this.sites[id] = site;
    this.options.onMarked?.(id, site);
    await this.store?.mark(id, site).catch((error: unknown) => this.options.onError?.(error));
  }
}
