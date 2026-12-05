import type { Lang } from './text';

export type SourceErrorKind = 'transient' | 'rate-limited' | 'format-changed';

export class SourceError extends Error {
  readonly kind: SourceErrorKind;
  constructor(kind: SourceErrorKind, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SourceError';
    this.kind = kind;
  }
}

export interface SongQuery {
  title: string;
  artist: string;
  durationMs?: number;
  lang: Lang;
  /**
   * Other names for the same song (e.g. Latin ↔ Hebrew title/artist). Sources that can use them
   * (LRCLIB) try them when the primary names don't give a good result; others ignore them.
   */
  aliases?: SongAlias[];
}

export interface SongAlias {
  title: string;
  artist: string;
}

export interface Source<T> {
  id: string;
  /** Languages this source covers well; used for ordering. */
  langs: readonly Lang[];
  /** Returns null when the song is not found. Throws SourceError on failures. */
  fetch(query: SongQuery): Promise<T | null>;
}

export interface SourceResult<T> {
  sourceId: string;
  value: T;
}

export interface Attempt {
  sourceId: string;
  outcome: 'found' | 'not-found' | 'skipped' | SourceErrorKind | 'error';
  /** Error message of a failed attempt, for diagnosis. */
  detail?: string;
}

export interface RouterOptions {
  now?: () => number;
  /** How long a rate-limited source stays disabled. */
  cooldownMs?: number;
}

/** Orders sources: those covering `lang` first, then the rest; original priority is kept within each group. */
export function orderSources<T>(sources: readonly Source<T>[], lang: Lang): Source<T>[] {
  return [...sources.filter((s) => s.langs.includes(lang)), ...sources.filter((s) => !s.langs.includes(lang))];
}

/** "tab4u: network error ← fetch failed ← ECONNRESET": the message plus its causes. */
function describeError(error: unknown): string {
  const parts: string[] = [];
  for (let e: unknown = error, depth = 0; e !== undefined && e !== null && depth < 4; depth++) {
    if (e instanceof Error) {
      const code = (e as Error & { code?: unknown }).code;
      parts.push(typeof code === 'string' && !e.message.includes(code) ? `${e.message} (${code})` : e.message);
      e = e.cause;
    } else {
      parts.push(String(e));
      break;
    }
  }
  return parts.join(' ← ').slice(0, 300);
}

export class SourceRouter<T> {
  private readonly disabledUntil = new Map<string, number>();
  private readonly now: () => number;
  private readonly cooldownMs: number;
  private readonly sources: readonly Source<T>[];

  constructor(sources: readonly Source<T>[], options: RouterOptions = {}) {
    this.sources = sources;
    this.now = options.now ?? Date.now;
    this.cooldownMs = options.cooldownMs ?? 10 * 60_000;
  }

  isDisabled(sourceId: string): boolean {
    return (this.disabledUntil.get(sourceId) ?? 0) > this.now();
  }

  /** Tries sources in order and returns the first hit, plus a log of every attempt. */
  async first(query: SongQuery, onlySourceId?: string): Promise<{ result: SourceResult<T> | null; attempts: Attempt[] }> {
    const attempts: Attempt[] = [];
    const ordered = orderSources(this.sources, query.lang).filter((s) => !onlySourceId || s.id === onlySourceId);

    for (const source of ordered) {
      if (this.isDisabled(source.id)) {
        attempts.push({ sourceId: source.id, outcome: 'skipped' });
        continue;
      }
      const outcome = await this.tryFetch(source, query);
      attempts.push(
        'detail' in outcome && outcome.detail
          ? { sourceId: source.id, outcome: outcome.kind, detail: outcome.detail }
          : { sourceId: source.id, outcome: outcome.kind },
      );
      if (outcome.kind === 'found') return { result: { sourceId: source.id, value: outcome.value }, attempts };
    }
    return { result: null, attempts };
  }

  private async tryFetch(
    source: Source<T>,
    query: SongQuery,
  ): Promise<{ kind: 'found'; value: T } | { kind: Exclude<Attempt['outcome'], 'found'>; detail?: string }> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const value = await source.fetch(query);
        return value === null ? { kind: 'not-found' } : { kind: 'found', value };
      } catch (error) {
        const detail = describeError(error);
        if (!(error instanceof SourceError)) return { kind: 'error', detail };
        if (error.kind === 'rate-limited') {
          this.disabledUntil.set(source.id, this.now() + this.cooldownMs);
          return { kind: 'rate-limited', detail };
        }
        if (error.kind === 'format-changed') return { kind: 'format-changed', detail };
        if (attempt === 1) return { kind: 'transient', detail };
      }
    }
    return { kind: 'transient' };
  }
}

/** Maps an HTTP status to a SourceError (or null for success / 404). */
export function errorForStatus(status: number, sourceId: string): SourceError | null {
  if (status === 404 || (status >= 200 && status < 300)) return null;
  if (status === 429 || status === 403) return new SourceError('rate-limited', `${sourceId}: HTTP ${status}`);
  return new SourceError('transient', `${sourceId}: HTTP ${status}`);
}
