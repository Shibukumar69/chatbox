import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { deriveRoomKey } from '../utils/crypto';
import {
  clearStoredSession,
  loadStoredSession,
  saveStoredSession,
} from '../utils/helpers';

const ChatContext = createContext(null);

export function ChatProvider({ children }) {
  const [session, setSession] = useState(() => loadStoredSession());
  const keyCacheRef = useRef({ cacheId: null, key: null });

  const setActiveSession = useCallback((nextSession) => {
    setSession(nextSession);
    if (nextSession) {
      saveStoredSession(nextSession);
    } else {
      clearStoredSession();
      keyCacheRef.current = { cacheId: null, key: null };
    }
  }, []);

  const clearSession = useCallback(() => {
    setSession(null);
    clearStoredSession();
    keyCacheRef.current = { cacheId: null, key: null };
  }, []);

  const getRoomCryptoKey = useCallback(async (pin, salt) => {
    if (!pin || !salt) return null;
    const cacheId = `${pin}:${salt}`;
    if (keyCacheRef.current.cacheId === cacheId && keyCacheRef.current.key) {
      return keyCacheRef.current.key;
    }
    const key = await deriveRoomKey(pin, salt);
    keyCacheRef.current = { cacheId, key };
    return key;
  }, []);

  return (
    <ChatContext.Provider
      value={{
        session,
        setActiveSession,
        clearSession,
        getRoomCryptoKey,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
}

export function useChat() {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error('useChat must be used inside ChatProvider');
  return ctx;
}
