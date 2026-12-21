import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Clock,
  Heart,
  KeyRound,
  Lock,
  Moon,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Sun,
  UserX,
} from 'lucide-react';
import PinInput from '../components/PinInput';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { useChat } from '../context/ChatContext';
import { SERVER_URL } from '../socket';
import {
  generateGuestName,
  getCreatorKey,
  getSavedDisplayName,
  saveCreatorKey,
  saveDisplayName,
} from '../utils/helpers';

export default function Home() {
  const navigate = useNavigate();
  const location = useLocation();
  const { isDark, toggleTheme } = useTheme();
  const { showToast } = useToast();
  const { setActiveSession, session } = useChat();

  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [shakeKey, setShakeKey] = useState(0);
  const [loadingAction, setLoadingAction] = useState(null); // 'create' | 'join' | null
  const [highlightJoin, setHighlightJoin] = useState(Boolean(location.state?.highlightJoin));

  // Display name + room name + optional custom PIN modal / mobile bottom-sheet state
  const [nameModal, setNameModal] = useState({ open: false, action: null, pinValue: '' });
  const [displayName, setDisplayName] = useState(() => getSavedDisplayName() || generateGuestName());
  const [roomName, setRoomName] = useState('');
  const [customPin, setCustomPin] = useState('');
  const [customPinError, setCustomPinError] = useState('');
  const [customShakeKey, setCustomShakeKey] = useState(0);

  const pinInputRef = useRef(null);
  const nameInputRef = useRef(null);

  useEffect(() => {
    if (location.state?.highlightJoin) {
      setHighlightJoin(true);
      // Only auto-focus on desktop so mobile keyboard doesn't jump over the home card
      if (window.innerWidth >= 640) {
        setTimeout(() => pinInputRef.current?.focusFirst(), 120);
      }
      window.history.replaceState({}, document.title, '/');
    }
  }, [location.state]);

  // Lock background scroll & handle Escape while modal is open.
  // Do NOT auto-focus on phones so the user sees Display name, Room name & PIN clearly
  // without the virtual keyboard immediately covering the form.
  useEffect(() => {
    if (!nameModal.open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !loadingAction) {
        setNameModal({ open: false, action: null, pinValue: '' });
      }
    };
    window.addEventListener('keydown', onKeyDown);

    if (window.innerWidth >= 640) {
      setTimeout(() => {
        nameInputRef.current?.focus();
        nameInputRef.current?.select();
      }, 80);
    }

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [nameModal.open, loadingAction]);

  // Smoothly scroll the focused input into view above the mobile keyboard
  const scrollFieldIntoView = (e) => {
    if (window.innerWidth >= 640) return;
    const target = e.target;
    setTimeout(() => {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 220);
  };

  const triggerPinShake = (message) => {
    setPinError(message);
    setShakeKey((k) => k + 1);
  };

  const openNamePrompt = (action, pinValue = '') => {
    if (!displayName.trim()) {
      setDisplayName(generateGuestName());
    }
    setRoomName('');
    setCustomPin('');
    setCustomPinError('');
    setNameModal({ open: true, action, pinValue });
  };

  const handleCreateClick = () => {
    setPinError('');
    openNamePrompt('create');
  };

  const handleJoinSubmit = (e, overridePin) => {
    if (e) e.preventDefault();
    const candidate = (overridePin ?? pin).trim();
    if (candidate.length !== 6) {
      triggerPinShake('Enter all 6 digits of the room PIN.');
      pinInputRef.current?.focusIndex(candidate.length);
      return;
    }
    setPinError('');
    openNamePrompt('join', candidate);
  };

  const executeAction = async (e) => {
    e.preventDefault();
    const finalName = displayName.trim().slice(0, 24) || generateGuestName();
    saveDisplayName(finalName);

    const { action, pinValue } = nameModal;
    setLoadingAction(action);

    try {
      if (action === 'create') {
        if (customPin.length > 0 && customPin.length !== 6) {
          setCustomPinError('Enter all 6 digits, or clear to generate a random PIN.');
          setCustomShakeKey((k) => k + 1);
          setLoadingAction(null);
          return;
        }

        const body = {
          name: finalName,
          roomName: roomName.trim().slice(0, 40) || 'Private Room',
        };
        if (customPin.length === 6) {
          body.pin = customPin;
        }

        const res = await fetch(`${SERVER_URL}/api/rooms/create`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!res.ok) {
          if (res.status === 409 || res.status === 400) {
            setCustomPinError(data.error || 'Could not use this PIN.');
            setCustomShakeKey((k) => k + 1);
            return;
          }
          throw new Error(data.error || 'Failed to create room.');
        }

        // Persist creatorKey on this device so creator can reclaim disband powers if tab closes
        if (data.creatorKey) {
          await saveCreatorKey(data.pin, data.creatorKey);
        }

        setActiveSession({
          roomId: data.roomId,
          roomName: data.roomName || 'Private Room',
          pin: data.pin,
          salt: data.salt,
          token: data.token,
          userId: data.userId,
          userName: data.userName,
          isCreator: true,
          maxUsers: data.maxUsers,
        });
        setNameModal({ open: false, action: null, pinValue: '' });
        navigate(`/chat/${data.roomId}`, { replace: true });
        return;
      }

      if (action === 'join') {
        // Send saved creatorKey if this device originally created this room PIN
        const creatorKey = await getCreatorKey(pinValue);
        const res = await fetch(`${SERVER_URL}/api/rooms/join`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: pinValue, name: finalName, creatorKey }),
        });
        const data = await res.json();
        if (!res.ok) {
          setNameModal({ open: false, action: null, pinValue: '' });
          const errMsg = data.error || 'Invalid PIN';
          triggerPinShake(errMsg);
          showToast(errMsg, 'error');
          if (res.status === 401) {
            setPin('');
            setTimeout(() => pinInputRef.current?.focusFirst(), 80);
          }
          return;
        }

        setActiveSession({
          roomId: data.roomId,
          roomName: data.roomName || 'Private Room',
          pin: pinValue,
          salt: data.salt,
          token: data.token,
          userId: data.userId,
          userName: data.userName,
          isCreator: Boolean(data.isCreator),
          maxUsers: data.maxUsers,
        });
        setNameModal({ open: false, action: null, pinValue: '' });
        navigate(`/chat/${data.roomId}`, { replace: true });
      }
    } catch (err) {
      showToast(err.message || 'Could not reach server. Please try again.', 'error');
    } finally {
      setLoadingAction(null);
    }
  };

  return (
    <div className="relative min-h-[100dvh] flex flex-col overflow-x-hidden bg-slate-50 dark:bg-slate-950 transition-colors">
      {/* Ambient gradient orbs & subtle dot-grid backdrop */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -top-28 -left-24 w-72 h-72 sm:w-96 sm:h-96 rounded-full bg-blue-500/15 dark:bg-blue-500/20 blur-3xl animate-float-slow" />
        <div
          className="absolute top-1/3 -right-28 w-72 h-72 sm:w-[26rem] sm:h-[26rem] rounded-full bg-indigo-500/15 dark:bg-indigo-500/20 blur-3xl animate-float-slow"
          style={{ animationDelay: '2.5s' }}
        />
        <div
          className="absolute -bottom-24 left-1/3 w-64 h-64 sm:w-80 sm:h-80 rounded-full bg-emerald-500/10 dark:bg-emerald-500/15 blur-3xl animate-float-slow"
          style={{ animationDelay: '5s' }}
        />
        <div
          className="absolute inset-0 opacity-[0.35] dark:opacity-[0.18]"
          style={{
            backgroundImage:
              'radial-gradient(circle at 1px 1px, rgb(148 163 184 / 0.45) 1px, transparent 0)',
            backgroundSize: '26px 26px',
            maskImage: 'radial-gradient(ellipse 75% 65% at 50% 45%, black 35%, transparent 100%)',
            WebkitMaskImage:
              'radial-gradient(ellipse 75% 65% at 50% 45%, black 35%, transparent 100%)',
          }}
        />
      </div>

      {/* Top Navigation Bar */}
      <header className="relative z-10 flex items-center justify-between px-4 sm:px-6 pt-[max(1rem,env(safe-area-inset-top))] pb-2 max-w-5xl w-full mx-auto">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-sm shadow-blue-600/30">
            <Lock className="w-4 h-4" />
          </div>
          <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
            SecretChat
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            <span className="hidden sm:inline">E2E Encrypted</span>
            <span className="sm:hidden">E2EE</span>
          </span>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            className="p-2.5 rounded-xl bg-white/80 dark:bg-slate-900/80 backdrop-blur border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 transition-colors shadow-sm"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Centered Content */}
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 sm:px-6 py-5 sm:py-8">
        <div className="w-full max-w-[440px]">
          {/* Hero Branding */}
          <div className="text-center mb-6 sm:mb-8">
            <div className="relative inline-flex items-center justify-center mb-4">
              <div className="absolute inset-0 rounded-[22px] bg-gradient-to-br from-blue-600 to-indigo-600 blur-lg opacity-35 dark:opacity-45" />
              <div className="relative w-14 h-14 sm:w-16 sm:h-16 rounded-[20px] bg-gradient-to-br from-blue-600 via-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-xl shadow-blue-600/25 ring-1 ring-white/25">
                <Lock className="w-7 h-7 sm:w-8 sm:h-8" />
              </div>
            </div>

            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              Secret
              <span className="bg-gradient-to-r from-blue-600 to-indigo-500 dark:from-blue-400 dark:to-indigo-400 bg-clip-text text-transparent">
                Chat
              </span>
            </h1>
            <p className="mt-2 text-sm sm:text-[15px] text-slate-600 dark:text-slate-400">
              Private rooms. No signup.
            </p>

            {/* Compact privacy pills */}
            <div className="mt-3.5 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/75 dark:bg-slate-900/75 border border-slate-200/80 dark:border-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 backdrop-blur">
                <ShieldCheck className="w-3 h-3 text-emerald-500" />
                AES-GCM 256
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/75 dark:bg-slate-900/75 border border-slate-200/80 dark:border-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 backdrop-blur">
                <UserX className="w-3 h-3 text-blue-500" />
                Zero Login
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/75 dark:bg-slate-900/75 border border-slate-200/80 dark:border-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 backdrop-blur">
                <Clock className="w-3 h-3 text-indigo-500" />
                Creator Control
              </span>
            </div>
          </div>

          {/* Primary Frosted Glass Card */}
          <div className="relative bg-white/85 dark:bg-slate-900/80 backdrop-blur-xl border border-slate-200/90 dark:border-slate-800/90 rounded-[28px] shadow-xl shadow-slate-900/5 dark:shadow-black/40 p-5 sm:p-7 space-y-5 sm:space-y-6">
            {/* Resume existing active room banner */}
            {session?.roomId && session?.token && (
              <button
                type="button"
                onClick={() => navigate(`/chat/${session.roomId}`)}
                className="w-full flex items-center justify-between gap-2 px-4 py-3 rounded-2xl bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200/90 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-300 text-xs sm:text-sm font-medium hover:bg-emerald-100/80 dark:hover:bg-emerald-950/70 transition-colors"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                  <span className="truncate">Resume your active room</span>
                </span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            )}

            {/* Option A: Create a room */}
            <div>
              <button
                type="button"
                onClick={handleCreateClick}
                disabled={loadingAction !== null}
                className="group relative w-full min-h-[54px] py-3.5 px-5 rounded-2xl bg-gradient-to-r from-blue-600 via-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 active:scale-[0.985] text-white font-semibold text-base flex items-center justify-center gap-2.5 shadow-lg shadow-blue-600/25 hover:shadow-blue-600/35 transition-all disabled:opacity-60"
              >
                <span className="flex items-center justify-center w-6 h-6 rounded-lg bg-white/15 group-hover:bg-white/25 transition-colors">
                  <Plus className="w-4 h-4" />
                </span>
                <span>Create a room</span>
                <Sparkles className="w-4 h-4 opacity-75 group-hover:opacity-100 transition-opacity" />
              </button>
              <p className="mt-2 text-center text-[11px] text-slate-500 dark:text-slate-400">
                Set your own 6-digit PIN or generate one automatically
              </p>
            </div>

            {/* Divider */}
            <div className="relative flex items-center justify-center">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-slate-200/90 dark:border-slate-800" />
              </div>
              <span className="relative px-3 text-[11px] font-semibold uppercase tracking-widest text-slate-400 dark:text-slate-500 bg-white/95 dark:bg-slate-900/95 rounded-full">
                or
              </span>
            </div>

            {/* Option B: Join a room */}
            <form
              onSubmit={handleJoinSubmit}
              className={`rounded-2xl transition-all duration-300 ${
                highlightJoin
                  ? 'p-3.5 sm:p-4 bg-blue-50/80 dark:bg-blue-950/35 ring-2 ring-blue-500/45 border border-blue-200 dark:border-blue-800/70'
                  : 'p-3.5 sm:p-4 bg-slate-50/80 dark:bg-slate-950/45 border border-slate-200/70 dark:border-slate-800/80'
              }`}
            >
              <div className="flex items-center justify-center gap-1.5 mb-3">
                <KeyRound className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  Join a room
                </h2>
              </div>

              {highlightJoin && (
                <p className="mb-3 text-center text-xs font-medium text-blue-600 dark:text-blue-400">
                  Enter the 6-digit PIN shared with you to unlock this room.
                </p>
              )}

              <div key={shakeKey}>
                <PinInput
                  ref={pinInputRef}
                  value={pin}
                  onChange={(val) => {
                    setPin(val);
                    if (pinError) setPinError('');
                  }}
                  error={Boolean(pinError)}
                  highlighted={highlightJoin && !pinError}
                  disabled={loadingAction !== null}
                />
              </div>

              {pinError && (
                <p
                  role="alert"
                  className="mt-3 text-center text-xs font-medium text-rose-600 dark:text-rose-400 animate-fade-in"
                >
                  {pinError}
                </p>
              )}

              <button
                type="submit"
                disabled={loadingAction !== null || pin.length !== 6}
                className="mt-4 w-full min-h-[48px] py-3 px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white font-semibold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.985] disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100"
              >
                Join room
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>

          {/* Mobile-friendly trust strip */}
          <div className="mt-5 grid grid-cols-3 gap-2 text-center">
            <div className="px-2 py-2.5 rounded-2xl bg-white/60 dark:bg-slate-900/50 border border-slate-200/60 dark:border-slate-800/70 backdrop-blur">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">Encrypted</p>
              <p className="mt-0.5 text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400">
                Browser keys
              </p>
            </div>
            <div className="px-2 py-2.5 rounded-2xl bg-white/60 dark:bg-slate-900/50 border border-slate-200/60 dark:border-slate-800/70 backdrop-blur">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">Protected</p>
              <p className="mt-0.5 text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400">
                PIN rate-limit
              </p>
            </div>
            <div className="px-2 py-2.5 rounded-2xl bg-white/60 dark:bg-slate-900/50 border border-slate-200/60 dark:border-slate-800/70 backdrop-blur">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">Controlled</p>
              <p className="mt-0.5 text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400">
                Owner disbands
              </p>
            </div>
          </div>
        </div>
      </main>

      {/* Footer / Copyright */}
      <footer className="relative z-10 px-4 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-center">
        <p className="inline-flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
          <span>© {new Date().getFullYear()} SecretChat</span>
          <span aria-hidden="true" className="opacity-50">•</span>
          <span className="inline-flex items-center gap-1">
            Made with
            <Heart className="w-3 h-3 text-rose-500 fill-rose-500" aria-hidden="true" />
            by
            <span className="font-semibold bg-gradient-to-r from-blue-600 to-indigo-500 dark:from-blue-400 dark:to-indigo-400 bg-clip-text text-transparent">
              Shibu Lucky
            </span>
          </span>
        </p>
      </footer>

      {/* Display name modal — keyboard-safe bottom sheet on phones, centered dialog on desktop */}
      {nameModal.open && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="name-modal-title"
        >
          <div
            className="absolute inset-0 bg-slate-950/55 backdrop-blur-[2px] animate-fade-in"
            onClick={() => !loadingAction && setNameModal({ open: false, action: null, pinValue: '' })}
          />
          <form
            onSubmit={executeAction}
            className="relative z-10 w-full sm:max-w-sm max-h-[88dvh] flex flex-col rounded-t-[28px] sm:rounded-3xl bg-white dark:bg-slate-900 border-t sm:border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden animate-slide-up"
          >
            {/* Fixed sheet header */}
            <div className="shrink-0 px-5 sm:px-6 pt-3 sm:pt-5 pb-2">
              <div className="sm:hidden w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto mb-3" />
              <h2
                id="name-modal-title"
                className="text-lg font-bold text-slate-900 dark:text-slate-100"
              >
                {nameModal.action === 'create' ? 'Create private room' : 'Choose a display name'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                No account needed. Only people inside this room will see your name.
              </p>
            </div>

            {/* Scrollable form body (keeps Display name always reachable even with keyboard open) */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain chat-scroll px-5 sm:px-6 py-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Display name
              </label>
              <div className="flex items-center gap-2">
                <input
                  ref={nameInputRef}
                  type="text"
                  maxLength={24}
                  value={displayName}
                  onFocus={scrollFieldIntoView}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g. Guest-4821"
                  aria-label="Display name"
                  className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-base sm:text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                />
                <button
                  type="button"
                  onClick={() => setDisplayName(generateGuestName())}
                  title="Generate random name"
                  aria-label="Generate random display name"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition-all"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>

              {/* Optional room name & custom 6-digit PIN when creating a room */}
              {nameModal.action === 'create' && (
                <>
                  <label className="mt-3.5 block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Room name
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={roomName}
                    onFocus={scrollFieldIntoView}
                    onChange={(e) => setRoomName(e.target.value)}
                    placeholder="e.g. Friends Hangout, Family Group"
                    aria-label="Room name"
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-base sm:text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                  />

                  <div className="mt-3.5 p-3 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                        Custom 6-digit PIN{' '}
                        <span className="font-normal text-slate-400">(optional)</span>
                      </span>
                      {customPin.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setCustomPin('');
                            setCustomPinError('');
                          }}
                          className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          Use random
                        </button>
                      )}
                    </div>

                    <div key={customShakeKey} onFocus={scrollFieldIntoView}>
                      <PinInput
                        value={customPin}
                        onChange={(val) => {
                          setCustomPin(val);
                          if (customPinError) setCustomPinError('');
                        }}
                        error={Boolean(customPinError)}
                        disabled={loadingAction !== null}
                      />
                    </div>

                    {customPinError ? (
                      <p role="alert" className="mt-2 text-center text-[11px] font-medium text-rose-600 dark:text-rose-400">
                        {customPinError}
                      </p>
                    ) : (
                      <p className="mt-2 text-center text-[11px] text-slate-500 dark:text-slate-400">
                        Leave empty for a secure random PIN
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Pinned action buttons */}
            <div className="shrink-0 px-5 sm:px-6 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] border-t border-slate-100 dark:border-slate-800/80 bg-white dark:bg-slate-900 flex items-center gap-2.5">
              <button
                type="button"
                disabled={loadingAction !== null}
                onClick={() => setNameModal({ open: false, action: null, pinValue: '' })}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loadingAction !== null}
                className="flex-[1.4] min-h-[44px] px-5 py-2 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 shadow-md shadow-blue-600/25 transition-all disabled:opacity-60"
              >
                {loadingAction === 'create'
                  ? 'Creating...'
                  : loadingAction === 'join'
                  ? 'Joining...'
                  : nameModal.action === 'create'
                  ? 'Create & Enter'
                  : 'Enter Room'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
