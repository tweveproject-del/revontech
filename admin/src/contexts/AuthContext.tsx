import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';

/**
 * SECURE ADMIN AUTH
 * ─────────────────
 * Admin status is determined SOLELY by the existence of a document at
 * /admins/{uid} in Firestore.
 *
 * The previous email-pattern check (any non-@chtv.app email = admin) was
 * a critical security hole and has been removed entirely.
 *
 * To grant a user admin access:
 *   1. Have them sign in once (creates their Firebase Auth UID)
 *   2. Go to Firebase Console → Firestore Database → admins collection
 *   3. Create a new document with the user's UID as the document ID
 *   4. The document content can be empty {} — only existence matters
 */

interface AuthContextType {
  user: User | null;
  isAdmin: boolean;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);

  const checkAdminStatus = async (uid: string): Promise<boolean> => {
    if (!db) return false;
    try {
      const adminRef = doc(db, 'admins', uid);
      const snap = await getDoc(adminRef);
      return snap.exists();
    } catch {
      return false;
    }
  };

  useEffect(() => {
    if (!auth) {
      setLoading(false);
      return;
    }
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        const adminStatus = await checkAdminStatus(firebaseUser.uid);
        setIsAdmin(adminStatus);
        // If signed in but NOT admin, immediately sign out for safety
        if (!adminStatus) {
          await firebaseSignOut(auth);
          setUser(null);
          setIsAdmin(false);
        }
      } else {
        setIsAdmin(false);
      }
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  const signIn = async (email: string, password: string) => {
    if (!auth || !db) {
      return { error: new Error('Firebase setup is incomplete.') };
    }
    try {
      const { user: firebaseUser } = await signInWithEmailAndPassword(auth, email, password);
      const adminStatus = await checkAdminStatus(firebaseUser.uid);
      if (!adminStatus) {
        await firebaseSignOut(auth);
        return { error: new Error('Access denied. This account is not an admin.') };
      }
      setIsAdmin(true);
      return { error: null };
    } catch (error: any) {
      return { error: error as Error };
    }
  };

  const signOut = async () => {
    if (!auth) return;
    await firebaseSignOut(auth);
    setUser(null);
    setIsAdmin(false);
  };

  return (
    <AuthContext.Provider value={{ user, isAdmin, loading, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
};
