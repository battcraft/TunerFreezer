import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';

const firebaseConfig = {
  apiKey: 'AIzaSyD_QnjVxiwtgt-rANC-YVvjGFX1l346erg',
  authDomain: 'refrigerator-server.firebaseapp.com',
  projectId: 'refrigerator-server',
  storageBucket: 'refrigerator-server.firebasestorage.app',
  messagingSenderId: '1029866486069',
  appId: '1:1029866486069:web:f453696cb0b204478eb47c',
  measurementId: 'G-KMNP2C7CFN',
};

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

export async function signInFirebaseGoogle(): Promise<{ user: User; idToken: string }> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  const idToken = await cred.user.getIdToken(true);
  return { user: cred.user, idToken };
}

export async function signInFirebaseEmail(
  email: string,
  password: string
): Promise<{ user: User; idToken: string }> {
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  const idToken = await cred.user.getIdToken(true);
  return { user: cred.user, idToken };
}

export async function refreshFirebaseIdToken(): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  return user.getIdToken(true);
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export function getFirebaseCurrentUser(): User | null {
  return auth.currentUser;
}
