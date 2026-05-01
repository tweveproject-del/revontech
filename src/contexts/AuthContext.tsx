import React, { createContext, useContext, useEffect, useState } from 'react';
import { 
  User, 
  onAuthStateChanged, 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword, 
  signOut as firebaseSignOut 
} from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';

// Instead of a hardcoded list, we will allow any normal email (not ending in @chtv.app) to be admin

interface Profile {
  id: string;
  user_id: string;
  display_name: string | null;
  avatar_url: string | null;
  plan: string;
  phone: string | null;
}

interface AuthContextType {
  user: User | null;
  profile: Profile | null;
  isAdmin: boolean;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  signUp: (email: string, password: string, displayName: string, phone?: string) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
  loginAsAdmin: (email: string, password: string) => Promise<{ error: Error | null }>;
  logoutAdmin: () => void;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);

  const fetchProfile = async (userId: string, email?: string | null) => {
    if (!db) return;
    try {
      const docRef = doc(db, 'profiles', userId);
      const docSnap = await getDoc(docRef);
      if (docSnap.exists()) {
        setProfile(docSnap.data() as Profile);
      }

      // Check if user is admin: Any non-@chtv.app email OR 'admins' collection
      const isAdminByEmail = !!(email && !email.endsWith('@chtv.app'));
      let isAdminByDB = false;
      
      try {
        const adminRef = doc(db, 'admins', userId);
        const adminSnap = await getDoc(adminRef);
        isAdminByDB = adminSnap.exists();
      } catch (adminErr) {
        // Normal users will get a permissions error here because they can't read the admins collection.
        // We can safely ignore this.
      }
      
      if (isAdminByEmail || isAdminByDB) {
        setIsAdmin(true);
        sessionStorage.setItem('ch_admin', 'true');
      } else {
        setIsAdmin(false);
        sessionStorage.removeItem('ch_admin');
      }
    } catch (error) {
      console.error("Error fetching profile:", error);
    }
  };

  useEffect(() => {
    const adminStored = sessionStorage.getItem('ch_admin');
    if (adminStored === 'true') setIsAdmin(true);

    if (!auth) {
      setLoading(false);
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        fetchProfile(firebaseUser.uid, firebaseUser.email);
      } else {
        setProfile(null);
        setIsAdmin(false);
        sessionStorage.removeItem('ch_admin');
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const signIn = async (email: string, password: string) => {
    if (!auth) return { error: new Error('Firebase setup is incomplete.') };
    try {
      await signInWithEmailAndPassword(auth, email, password);
      return { error: null };
    } catch (error: any) {
      return { error: error as Error };
    }
  };

  const signUp = async (email: string, password: string, displayName: string, phone?: string) => {
    if (!auth || !db) return { error: new Error('Firebase setup is incomplete.') };
    try {
      const userCredential = await createUserWithEmailAndPassword(auth, email, password);
      const user = userCredential.user;
      
      const newProfile: Profile = {
        id: user.uid,
        user_id: user.uid,
        display_name: displayName,
        avatar_url: null,
        plan: 'Free',
        phone: phone || null,
      };

      await setDoc(doc(db, 'profiles', user.uid), newProfile);
      setProfile(newProfile);
      
      return { error: null };
    } catch (error: any) {
      return { error: error as Error };
    }
  };

  const signOut = async () => {
    if (!auth) return;
    await firebaseSignOut(auth);
    setIsAdmin(false);
    sessionStorage.removeItem('ch_admin');
  };

  const loginAsAdmin = async (email: string, password: string) => {
    if (!auth || !db) return { error: new Error('Firebase setup is incomplete.') };
    try {
      const { user: firebaseUser } = await signInWithEmailAndPassword(auth, email, password);
      
      // Any normal email (not ending with @chtv.app) is an admin
      const isAdminByEmail = firebaseUser.email && !firebaseUser.email.endsWith('@chtv.app');
      
      if (isAdminByEmail) {
        setIsAdmin(true);
        sessionStorage.setItem('ch_admin', 'true');
        return { error: null };
      }

      // Fallback to admin collection check
      const adminRef = doc(db, 'admins', firebaseUser.uid);
      const adminSnap = await getDoc(adminRef);
      
      if (adminSnap.exists()) {
        setIsAdmin(true);
        sessionStorage.setItem('ch_admin', 'true');
        return { error: null };
      } else {
        await firebaseSignOut(auth);
        return { error: new Error('Akaunti hii haina ruhusa ya Admin.') };
      }
    } catch (error: any) {
      return { error: error as Error };
    }
  };

  const logoutAdmin = () => {
    setIsAdmin(false);
    sessionStorage.removeItem('ch_admin');
  };

  const refreshProfile = async () => {
    if (user) await fetchProfile(user.uid, user.email);
  };

  return (
    <AuthContext.Provider value={{ user, profile, isAdmin, loading, signIn, signUp, signOut, loginAsAdmin, logoutAdmin, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
};
