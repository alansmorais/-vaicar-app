import React, { createContext, useContext, useEffect, useState, useMemo, useCallback } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithCustomToken,
  signOut as fbSignOut,
  User as FirebaseUser,
} from 'firebase/auth';
import { auth } from '../lib/firebase.js';
import { setAuthToken, getAuthToken } from '../api/client.js';
import { authApi } from '../api/auth.js';
import { UserProfile, PassengerProfile, DriverProfile } from '../../../shared/src/types.js';

interface AuthContextType {
  user: FirebaseUser | null;
  profile: UserProfile | null;
  passenger: PassengerProfile | null;
  driver: DriverProfile | null;
  isAdmin: boolean;
  role: 'passenger' | 'driver' | 'admin' | null;
  loading: boolean;
  loginEmailPassword: (email: string, pass: string) => Promise<void>;
  adminLogin: (email: string, pass: string) => Promise<void>;
  registerEmailPassword: (email: string, pass: string) => Promise<FirebaseUser>;
  migrateAccount: (email: string, pin: string, pass: string) => Promise<void>;
  requestRolePin: (identifier: string, role: 'passenger' | 'driver') => Promise<{ codeSent?: boolean; emailSent?: boolean; message: string }>;
  loginWithPin: (identifier: string, pin: string, role: 'passenger' | 'driver') => Promise<void>;
  forgotPassword: (email: string) => Promise<{ message: string; emailDelivered: boolean }>;
  resetPassword: (email: string, pin: string, pass: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [passenger, setPassenger] = useState<PassengerProfile | null>(null);
  const [driver, setDriver] = useState<DriverProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);

  const fetchBackendProfile = useCallback(async (token: string, uid: string, email: string) => {
    setAuthToken(token);
    try {
      const data = await authApi.getMe();
      setProfile(data.user);
      setPassenger(data.passenger);
      setDriver(data.driver);
      setIsAdmin(Boolean(data.isAdmin || data.user?.role === 'admin'));
    } catch (err) {
      console.warn('[AuthContext] Authoritative profile fetch notice:', err);
      const isAdm = email.includes('admin@vaicar.app') || email.includes('vaicar@alansmsolutions.com');
      setIsAdmin(isAdm);
      setProfile({
        uid,
        email,
        displayName: email.split('@')[0],
        role: isAdm ? 'admin' : 'passenger',
        isAdmin: isAdm,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
  }, []);

  useEffect(() => {
    const initAuth = async () => {
      const existingToken = getAuthToken();
      if (existingToken) {
        try {
          const data = await authApi.getMe();
          const user = data?.user || (data as any)?.data?.user || null;
          const passenger = data?.passenger || (data as any)?.data?.passenger || null;
          const driver = data?.driver || (data as any)?.data?.driver || null;
          const isAdmin = Boolean(
            data?.isAdmin ||
            (data as any)?.data?.isAdmin ||
            user?.role === 'admin' ||
            user?.isAdmin
          );
          setProfile(user);
          setPassenger(passenger);
          setDriver(driver);
          setIsAdmin(isAdmin);
        } catch (err) {
          console.warn('[AuthContext] Session restore notice:', err);
        }
      }
      setLoading(false);
    };

    initAuth();

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (currentUser) {
        setUser(currentUser);
        try {
          const token = await currentUser.getIdToken();
          await fetchBackendProfile(token, currentUser.uid, currentUser.email || '');
        } catch (err) {
          console.error('[AuthContext] Error getting id token:', err);
        }
      } else {
        if (!getAuthToken()) {
          setUser(null);
          setAuthToken(null);
          setProfile(null);
          setPassenger(null);
          setDriver(null);
          setIsAdmin(false);
        }
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, [fetchBackendProfile]);

  const adminLogin = useCallback(async (email: string, pass: string) => {
    setLoading(true);
    try {
      const res = await authApi.adminLogin({ email, password: pass });
      const customToken = res?.customToken || res?.token || (res as any)?.data?.customToken || (res as any)?.data?.token;
      if (!customToken || typeof customToken !== 'string') {
        throw new Error('Servidor não retornou token de autenticação administrativa válido.');
      }
      if (customToken.startsWith('eyJ')) {
        const cred = await signInWithCustomToken(auth, customToken);
        const token = await cred.user.getIdToken(true);
        await fetchBackendProfile(token, cred.user.uid, cred.user.email || email);
      } else {
        setAuthToken(customToken);
        const user = res?.user || (res as any)?.data?.user;
        if (user) setProfile(user);
        setIsAdmin(true);
      }
    } finally {
      setLoading(false);
    }
  }, [fetchBackendProfile]);

  const loginEmailPassword = useCallback(async (email: string, pass: string) => {
    setLoading(true);
    const normalized = email.trim().toLowerCase();
    const isAdminTarget = normalized === 'admin@vaicar.app' || normalized === 'vaicar@alansmsolutions.com';

    if (isAdminTarget) {
      return await adminLogin(email, pass);
    }

    try {
      const res = await authApi.login({ email: normalized, password: pass });
      const token = res?.token || (res as any)?.data?.token;
      if (!token || typeof token !== 'string') {
        throw new Error('Servidor não retornou token de autenticação válido.');
      }
      setAuthToken(token);

      const user = res?.user || (res as any)?.data?.user;
      if (user) setProfile(user);

      const passenger = res?.passenger || (res as any)?.data?.passenger || null;
      setPassenger(passenger);

      const driver = res?.driver || (res as any)?.data?.driver || null;
      setDriver(driver);

      const isAdmin = Boolean(
        res?.isAdmin ||
        (res as any)?.data?.isAdmin ||
        res?.roles?.includes('admin') ||
        (res as any)?.data?.roles?.includes('admin')
      );
      setIsAdmin(isAdmin);

      const customToken = res?.customToken || (res as any)?.data?.customToken;
      if (customToken && typeof customToken === 'string') {
        try {
          const cred = await signInWithCustomToken(auth, customToken);
          setUser(cred.user);
        } catch (fbErr) {
          console.warn('[AuthContext] Optional custom token sign-in notice:', fbErr);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [adminLogin]);

  const registerEmailPassword = useCallback(async (email: string, pass: string): Promise<FirebaseUser> => {
    const normalized = email.trim().toLowerCase();
    try {
      const cred = await createUserWithEmailAndPassword(auth, normalized, pass);
      return cred.user;
    } catch (err: any) {
      if (err.code === 'auth/email-already-in-use') {
        const cred = await signInWithEmailAndPassword(auth, normalized, pass);
        return cred.user;
      }
      throw err;
    }
  }, []);

  const migrateAccount = useCallback(async (email: string, pin: string, pass: string) => {
    setLoading(true);
    const normalized = email.trim().toLowerCase();
    try {
      const res = await authApi.migrateAccount({ email: normalized, pin: pin.trim(), password: pass });
      const customToken = res?.customToken || (res as any)?.data?.customToken;
      // Establish server-authoritative JWT session immediately using the newly activated password.
      try {
        await loginEmailPassword(normalized, pass);
        return;
      } catch (loginErr) {
        console.warn('[AuthContext] Post-migration login fallback to customToken:', loginErr);
      }
      if (customToken && typeof customToken === 'string') {
        const cred = await signInWithCustomToken(auth, customToken);
        const token = await cred.user.getIdToken(true);
        await fetchBackendProfile(token, cred.user.uid, cred.user.email || normalized);
      } else {
        throw new Error('Conta ativada, mas não foi possível iniciar a sessão automaticamente. Faça login com seu e-mail e nova senha.');
      }
    } finally {
      setLoading(false);
    }
  }, [fetchBackendProfile, loginEmailPassword]);

  const requestRolePin = useCallback(async (identifier: string, targetRole: 'passenger' | 'driver') => {
    const trimmed = identifier.trim();
    const isEmail = trimmed.includes('@');
    const payload = isEmail ? { email: trimmed.toLowerCase() } : { phone: trimmed };
    const res = targetRole === 'driver'
      ? await authApi.driverAuth(payload)
      : await authApi.passengerAuth(payload);
    const data = (res as any)?.data || res;
    return {
      codeSent: Boolean(data?.codeSent ?? res?.codeSent ?? true),
      emailSent: Boolean(data?.emailSent ?? res?.emailSent ?? true),
      message: data?.message || res?.message || 'Código PIN de 6 dígitos enviado para o e-mail cadastrado.',
    };
  }, []);

  const loginWithPin = useCallback(async (identifier: string, pin: string, targetRole: 'passenger' | 'driver') => {
    setLoading(true);
    try {
      const trimmed = identifier.trim();
      const isEmail = trimmed.includes('@');
      const payload = {
        ...(isEmail ? { email: trimmed.toLowerCase() } : { phone: trimmed }),
        verificationCode: pin.trim(),
      };
      const res = targetRole === 'driver'
        ? await authApi.driverAuth(payload)
        : await authApi.passengerAuth(payload);

      const token = res?.token || (res as any)?.data?.token;
      if (!token || typeof token !== 'string') {
        throw new Error('Servidor não retornou token de autenticação válido para o PIN informado.');
      }
      setAuthToken(token);

      const fallbackDriver = (res as any)?.driver || (res as any)?.data?.driver || null;
      const fallbackPassenger = (res as any)?.passenger || (res as any)?.data?.passenger || null;

      try {
        const me = await authApi.getMe();
        const meUser = me?.user || (me as any)?.data?.user || null;
        const mePassenger = me?.passenger || (me as any)?.data?.passenger || fallbackPassenger;
        const meDriver = me?.driver || (me as any)?.data?.driver || fallbackDriver;
        const meIsAdmin = Boolean(me?.isAdmin || (me as any)?.data?.isAdmin || meUser?.role === 'admin' || meUser?.isAdmin);

        const resolvedProfile: UserProfile | null = meUser || (meDriver
          ? {
              uid: meDriver.uid,
              email: meDriver.email,
              displayName: meDriver.name,
              role: 'driver',
              isDriver: true,
              isPassenger: Boolean(mePassenger),
              photoUrl: meDriver.photoUrl,
              whatsapp: meDriver.whatsapp,
              createdAt: meDriver.createdAt || new Date().toISOString(),
              updatedAt: meDriver.updatedAt || new Date().toISOString(),
            }
          : mePassenger
            ? {
                uid: mePassenger.uid,
                email: mePassenger.email,
                displayName: mePassenger.name,
                role: 'passenger',
                isPassenger: true,
                photoUrl: mePassenger.photoUrl,
                whatsapp: mePassenger.whatsapp,
                createdAt: mePassenger.createdAt || new Date().toISOString(),
                updatedAt: mePassenger.updatedAt || new Date().toISOString(),
              }
            : null);

        setProfile(resolvedProfile);
        setPassenger(mePassenger);
        setDriver(meDriver);
        setIsAdmin(meIsAdmin);
      } catch (meErr) {
        console.warn('[AuthContext] PIN login /me fallback:', meErr);
        setPassenger(fallbackPassenger);
        setDriver(fallbackDriver);
        const source = fallbackDriver || fallbackPassenger;
        if (source) {
          setProfile({
            uid: source.uid,
            email: source.email,
            displayName: source.name,
            role: fallbackDriver ? 'driver' : 'passenger',
            isDriver: Boolean(fallbackDriver),
            isPassenger: Boolean(fallbackPassenger),
            photoUrl: source.photoUrl,
            whatsapp: source.whatsapp,
            createdAt: source.createdAt || new Date().toISOString(),
            updatedAt: source.updatedAt || new Date().toISOString(),
          });
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const forgotPassword = useCallback(async (email: string) => {
    setLoading(true);
    try {
      const res = await authApi.forgotPassword(email.trim().toLowerCase());
      const data = (res as any)?.data || res;
      return data;
    } finally {
      setLoading(false);
    }
  }, []);

  const resetPassword = useCallback(async (email: string, pin: string, pass: string) => {
    setLoading(true);
    try {
      const res = await authApi.resetPassword({
        email: email.trim().toLowerCase(),
        pin: pin.trim(),
        newPassword: pass,
      });
      const token = res?.token || (res as any)?.data?.token;
      if (token && typeof token === 'string') {
        setAuthToken(token);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    setAuthToken(null);
    setUser(null);
    setProfile(null);
    setPassenger(null);
    setDriver(null);
    setIsAdmin(false);
    try {
      await fbSignOut(auth);
    } catch (err) {
      console.warn('[AuthContext] SignOut note:', err);
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken(true);
      await fetchBackendProfile(token, auth.currentUser.uid, auth.currentUser.email || '');
    } else if (getAuthToken()) {
      try {
        const data = await authApi.getMe();
        setProfile(data.user);
        setPassenger(data.passenger);
        setDriver(data.driver);
        setIsAdmin(Boolean(data.isAdmin || data.user?.role === 'admin'));
      } catch (err) {
        console.warn('[AuthContext] refreshProfile note:', err);
      }
    }
  }, [fetchBackendProfile]);

  const effectiveUser = useMemo<FirebaseUser | null>(() => {
    if (user) return user;
    const fallbackUid = profile?.uid || driver?.uid || passenger?.uid;
    if (!fallbackUid) return null;
    return {
      uid: fallbackUid,
      email: profile?.email || driver?.email || passenger?.email || '',
      displayName: profile?.displayName || driver?.name || passenger?.name || '',
      photoURL: profile?.photoUrl || driver?.photoUrl || passenger?.photoUrl || null,
      getIdToken: async () => getAuthToken() || '',
    } as unknown as FirebaseUser;
  }, [user, profile, driver, passenger]);

  const role: 'passenger' | 'driver' | 'admin' | null = useMemo(() => {
    if (isAdmin || profile?.role === 'admin') return 'admin';
    if (driver || profile?.role === 'driver') return 'driver';
    if (passenger || profile?.role === 'passenger') return 'passenger';
    return null;
  }, [isAdmin, profile, driver, passenger]);

  const value = useMemo(
    () => ({
      user: effectiveUser,
      profile,
      passenger,
      driver,
      isAdmin,
      role,
      loading,
      loginEmailPassword,
      adminLogin,
      registerEmailPassword,
      migrateAccount,
      requestRolePin,
      loginWithPin,
      forgotPassword,
      resetPassword,
      logout,
      refreshProfile,
    }),
    [effectiveUser, profile, passenger, driver, isAdmin, role, loading, loginEmailPassword, adminLogin, registerEmailPassword, migrateAccount, requestRolePin, loginWithPin, forgotPassword, resetPassword, logout, refreshProfile]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
