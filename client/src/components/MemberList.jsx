import { useEffect } from 'react';
import { Users, X } from 'lucide-react';
import { formatLastSeen } from '../utils/helpers';

/**
 * Slide-over member list panel showing online/offline status and last seen times.
 */
export default function MemberList({
  isOpen,
  onClose,
  members = [],
  currentUserId,
  creatorId = null,
  maxUsers = 10,
}) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  // Sort online members first, then alphabetically
  const sorted = [...members].sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    return (a.name || '').localeCompare(b.name || '');
  });

  const onlineCount = members.filter((m) => m.online).length;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Room members"
    >
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-[2px] animate-fade-in"
        onClick={onClose}
      />

      {/* Drawer */}
      <div className="relative z-10 w-[86vw] max-w-xs h-full bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border-l border-slate-200/80 dark:border-slate-800 shadow-2xl flex flex-col animate-slide-in-right">
        <div className="flex items-center justify-between px-4 pt-[max(0.875rem,env(safe-area-inset-top))] pb-3.5 border-b border-slate-200/80 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
            <h2 className="font-semibold text-sm text-slate-900 dark:text-slate-100">
              Members ({onlineCount}/{maxUsers})
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close member list"
            className="p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <ul className="flex-1 overflow-y-auto chat-scroll divide-y divide-slate-100 dark:divide-slate-800/70">
          {sorted.length === 0 ? (
            <li className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No members yet.
            </li>
          ) : (
            sorted.map((member) => {
              const isYou = member.userId === currentUserId;
              const initial = (member.name || '?').charAt(0).toUpperCase();

              return (
                <li
                  key={member.userId}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors"
                >
                  <div className="relative shrink-0">
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold shadow-sm ${
                        isYou
                          ? 'bg-gradient-to-br from-blue-600 to-indigo-600 text-white'
                          : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {initial}
                    </div>
                    <span
                      aria-label={member.online ? 'Online' : 'Offline'}
                      className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full ring-2 ring-white dark:ring-slate-900 ${
                        member.online
                          ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)]'
                          : 'bg-slate-400 dark:bg-slate-500'
                      }`}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate flex items-center gap-1.5">
                      <span className="truncate">{member.name}</span>
                      {isYou && (
                        <span className="text-[11px] font-normal text-blue-600 dark:text-blue-400 shrink-0">
                          (You)
                        </span>
                      )}
                      {creatorId && member.userId === creatorId && (
                        <span className="px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 text-[10px] font-semibold shrink-0">
                          Creator
                        </span>
                      )}
                    </p>
                    <p
                      className={`text-xs truncate ${
                        member.online
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {member.online ? 'Online' : formatLastSeen(member.lastSeen)}
                    </p>
                  </div>
                </li>
              );
            })
          )}
        </ul>

        <div className="px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-slate-200/80 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 text-center">
          End-to-end encrypted room • Max {maxUsers} users
        </div>
      </div>
    </div>
  );
}
