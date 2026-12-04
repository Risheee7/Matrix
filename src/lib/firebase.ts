import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithCredential,
  setPersistence,
  browserLocalPersistence,
  inMemoryPersistence,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signOut,
  type ConfirmationResult,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  serverTimestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId || '';
export const GOOGLE_OAUTH_CLIENT_ID = firebaseConfig.oAuthClientId || '';

// Resilient persistence inside iframe previews with strict storage partitioning
void setPersistence(auth, browserLocalPersistence).catch(() =>
  setPersistence(auth, inMemoryPersistence).catch(() => undefined),
);

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
} as const;

export type OperationTypeValue = (typeof OperationType)[keyof typeof OperationType];

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationTypeValue;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationTypeValue,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export async function syncFirebaseUserProfile(
  user: User,
  provider: 'google' | 'phone',
): Promise<void> {
  const publicPath = `users/${user.uid}`;
  const privatePath = `users/${user.uid}/private/info`;

  const displayName = (
    user.displayName ||
    user.email?.split('@')[0] ||
    user.phoneNumber ||
    'Matrix Driver'
  ).slice(0, 80);

  try {
    const publicRef = doc(db, 'users', user.uid);
    const existingSnap = await getDoc(publicRef);

    if (!existingSnap.exists()) {
      await setDoc(publicRef, {
        uid: user.uid,
        displayName,
        provider,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        publicRef,
        {
          uid: user.uid,
          displayName,
          provider,
          createdAt: existingSnap.data().createdAt,
          updatedAt: serverTimestamp(),
        },
        { merge: false },
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, publicPath);
  }

  try {
    const privateRef = doc(db, 'users', user.uid, 'private', 'info');
    const payload: Record<string, unknown> = {
      uid: user.uid,
      updatedAt: serverTimestamp(),
    };
    if (user.email) payload.email = user.email.slice(0, 160);
    if (user.phoneNumber) payload.phoneNumber = user.phoneNumber.slice(0, 32);

    await setDoc(privateRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, privatePath);
  }
}

export async function signInWithGooglePopup(): Promise<User> {
  const cred = await signInWithPopup(auth, googleProvider);
  await syncFirebaseUserProfile(cred.user, 'google').catch(() => undefined);
  return cred.user;
}

export async function signInFirebaseWithGoogleIdToken(idToken: string): Promise<User | null> {
  try {
    const cred = await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
    await syncFirebaseUserProfile(cred.user, 'google').catch(() => undefined);
    return cred.user;
  } catch {
    return null;
  }
}

export async function signInFirebaseWithGoogleAccessToken(accessToken: string): Promise<User | null> {
  try {
    const cred = await signInWithCredential(auth, GoogleAuthProvider.credential(null, accessToken));
    await syncFirebaseUserProfile(cred.user, 'google').catch(() => undefined);
    return cred.user;
  } catch {
    return null;
  }
}

export interface GoogleAccountsNamespace {
  id: {
    initialize: (cfg: {
      client_id: string;
      callback: (response: { credential?: string }) => void;
      auto_select?: boolean;
      use_fedcm_for_prompt?: boolean;
    }) => void;
    renderButton: (
      parent: HTMLElement,
      options: {
        theme?: 'outline' | 'filled_blue' | 'filled_black';
        size?: 'large' | 'medium' | 'small';
        text?: 'signin_with' | 'signup_with' | 'continue_with';
        shape?: 'rectangular' | 'pill';
        width?: number;
      },
    ) => void;
  };
  oauth2?: {
    initTokenClient: (cfg: {
      client_id: string;
      scope: string;
      prompt?: string;
      callback: (response: { access_token?: string; error?: string; error_description?: string }) => void;
      error_callback?: (err: { type?: string; message?: string }) => void;
    }) => {
      requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
    };
  };
}

let gisLoadPromise: Promise<GoogleAccountsNamespace | null> | null = null;

export function loadGoogleIdentityServices(): Promise<GoogleAccountsNamespace | null> {
  if (typeof window === 'undefined' || !GOOGLE_OAUTH_CLIENT_ID) {
    return Promise.resolve(null);
  }
  const win = window as unknown as { google?: { accounts?: GoogleAccountsNamespace } };
  if (win.google?.accounts?.id) {
    return Promise.resolve(win.google.accounts);
  }
  if (!gisLoadPromise) {
    gisLoadPromise = new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => {
        const loaded = (window as unknown as { google?: { accounts?: GoogleAccountsNamespace } }).google?.accounts;
        resolve(loaded || null);
      };
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
    });
  }
  return gisLoadPromise;
}

export function requestGoogleOAuthAccessToken(accounts: GoogleAccountsNamespace): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!accounts.oauth2?.initTokenClient || !GOOGLE_OAUTH_CLIENT_ID) {
      reject(new Error('Google OAuth client is unavailable.'));
      return;
    }
    const client = accounts.oauth2.initTokenClient({
      client_id: GOOGLE_OAUTH_CLIENT_ID,
      scope: 'openid email profile',
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || 'Google sign-in was cancelled.'));
          return;
        }
        resolve(resp.access_token);
      },
      error_callback: (err) => {
        reject(new Error(err.message || err.type || 'popup_blocked'));
      },
    });
    client.requestAccessToken({ prompt: 'select_account' });
  });
}

export function isEmbeddedIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

export async function startPhoneVerification(
  phoneNumber: string,
  containerId: string,
): Promise<{ confirmation: ConfirmationResult; verifier: RecaptchaVerifier }> {
  const verifier = new RecaptchaVerifier(auth, containerId, {
    size: 'invisible',
  });
  try {
    const confirmation = await signInWithPhoneNumber(auth, phoneNumber, verifier);
    return { confirmation, verifier };
  } catch (err) {
    verifier.clear();
    throw err;
  }
}

export async function confirmPhoneOtp(
  confirmation: ConfirmationResult,
  code: string,
): Promise<User> {
  const cred = await confirmation.confirm(code);
  await syncFirebaseUserProfile(cred.user, 'phone').catch(() => undefined);
  return cred.user;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}
