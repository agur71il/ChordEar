import type { Lang } from '@chordear/core';
import type { Firestore } from 'firebase-admin/firestore';
import type { PoolEntry, PoolStatus, PoolStore } from './surprisePool';

/** Firestore doc ids may not contain '/'; pool keys are normalized text, so only this needs escaping. */
const docId = (key: string) => key.replace(/\//g, '_');

/**
 * `surprise/{key}` documents. Queries need the composite indexes in firestore.indexes.json
 * (status + lang + rand, status + rand).
 */
export class FirestorePoolStore implements PoolStore {
  constructor(
    private readonly getDb: () => Firestore,
    private readonly collection = 'surprise',
  ) {}

  private col() {
    return this.getDb().collection(this.collection);
  }

  async get(key: string) {
    const snap = await this.col().doc(docId(key)).get();
    return snap.exists ? (snap.data() as PoolEntry) : null;
  }

  async put(key: string, entry: PoolEntry) {
    await this.col().doc(docId(key)).set(entry);
  }

  async create(key: string, entry: PoolEntry) {
    try {
      await this.col().doc(docId(key)).create(entry);
      return true;
    } catch (error) {
      // 6 = ALREADY_EXISTS
      if ((error as { code?: unknown }).code === 6) return false;
      throw error;
    }
  }

  async query(filter: { status: PoolStatus; lang?: Lang }, from: number, limit: number) {
    let q = this.col().where('status', '==', filter.status);
    if (filter.lang) q = q.where('lang', '==', filter.lang);
    const ordered = q.orderBy('rand');
    const first = await ordered.where('rand', '>=', from).limit(limit).get();
    const rows = first.docs.map((d) => ({ key: d.id, entry: d.data() as PoolEntry }));
    if (rows.length < limit) {
      const wrap = await ordered.where('rand', '<', from).limit(limit - rows.length).get();
      rows.push(...wrap.docs.map((d) => ({ key: d.id, entry: d.data() as PoolEntry })));
    }
    return rows;
  }

  async listOk() {
    const snap = await this.col().where('status', '==', 'ok').select('title', 'artist', 'lang').get();
    return snap.docs.map((d) => {
      const { title, artist, lang } = d.data() as Pick<PoolEntry, 'title' | 'artist' | 'lang'>;
      return { key: d.id, title, artist, lang };
    });
  }

  async update(key: string, change: (entry: PoolEntry | null) => PoolEntry | null) {
    const db = this.getDb();
    const ref = this.col().doc(docId(key));
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const next = change(snap.exists ? (snap.data() as PoolEntry) : null);
      if (next) tx.set(ref, next);
    });
  }
}
