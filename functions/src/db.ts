import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import type { BlockedSite, BlockedSitesStore } from './blockedSites';

/** Firestore, initializing firebase-admin on first use (so loading modules never touches it). */
export const firestore = () => {
  if (getApps().length === 0) initializeApp();
  return getFirestore();
};

/** `blockedSites/{sourceId}`: sites marked as blocking our server (temporary marks have `probeAt`). Delete a document to try that site again. */
export const firestoreBlockedSites = (db = firestore): BlockedSitesStore => ({
  async list() {
    const snapshot = await db().collection('blockedSites').get();
    return Object.fromEntries(snapshot.docs.map((d) => [d.id, d.data() as BlockedSite]));
  },
  async mark(id, site) {
    await db().collection('blockedSites').doc(id).set(site);
  },
  async remove(id) {
    await db().collection('blockedSites').doc(id).delete();
  },
});
