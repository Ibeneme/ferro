// Works on the server (in `load`) and in the browser (in "use client" components).
import { getApps, initializeApp } from "firebase/app";
// "lite" is much smaller. For live updates, import from "firebase/firestore" instead.
import { getFirestore } from "firebase/firestore/lite";

const projectId = import.meta.env.FERRO_PUBLIC_FIREBASE_PROJECT_ID;

const connect = () =>
  getApps()[0] ??
  initializeApp({
    apiKey: import.meta.env.FERRO_PUBLIC_FIREBASE_API_KEY,
    authDomain: import.meta.env.FERRO_PUBLIC_FIREBASE_AUTH_DOMAIN,
    projectId,
    appId: import.meta.env.FERRO_PUBLIC_FIREBASE_APP_ID,
  });

/** null until the values are in .env */
export const db = projectId ? getFirestore(connect()) : null;

export interface Note {
  id: string;
  text: string;
}
