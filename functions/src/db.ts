import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

/** Firestore, initializing firebase-admin on first use (so loading modules never touches it). */
export const firestore = () => {
  if (getApps().length === 0) initializeApp();
  return getFirestore();
};
