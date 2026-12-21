import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Pencil, Reply, Trash2, X } from 'lucide-react';

/**
 * Responsive message actions menu:
 * - Mobile (< 640px): Native-style Bottom Sheet rendered in a Portal so it is NEVER
 *   clipped by the scroll container or trapped behind neighboring bubbles.
 * - Desktop (sm+): Compact anchored popover menu.
 */
export default function DeleteMenu({
  isOpen,
  isMine,
  isDeleted,
  canModify = false,
  secondsLeft = 0,
  previewText = '',
  senderName = '',
  onClose,
  onReply,
  onEdit,
  onDeleteForMe,
  onDeleteForEveryone,
}) {
  const menuRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e) => {
      // Only handle outside-click for desktop popover (mobile sheet has its own backdrop)
      if (window.innerWidth < 640) return;
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        onClose();
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isMobile = typeof window !== 'undefined' && window.innerWidth < 640;

  const renderActions = (mobile) => (
    <>
      {!isDeleted && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onReply();
            onClose();
          }}
          className={`w-full flex items-center gap-3 px-4 text-slate-700 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 transition-colors ${
            mobile ? 'min-h-[48px] text-[15px] rounded-xl' : 'py-2 text-sm'
          }`}
        >
          <Reply className="w-4 h-4 text-slate-500 shrink-0" />
          <span>Reply</span>
        </button>
      )}

      {/* Sender can edit within 1 minute of sending (re-verified on server) */}
      {isMine && !isDeleted && canModify && onEdit && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onEdit();
            onClose();
          }}
          className={`w-full flex items-center justify-between gap-2 px-4 text-slate-700 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 transition-colors ${
            mobile ? 'min-h-[48px] text-[15px] rounded-xl' : 'py-2 text-sm'
          }`}
        >
          <span className="flex items-center gap-3">
            <Pencil className="w-4 h-4 text-blue-500 shrink-0" />
            <span>Edit message</span>
          </span>
          <span className="px-1.5 py-0.5 rounded-md bg-blue-500/10 text-[11px] font-semibold text-blue-600 dark:text-blue-400 tabular-nums">
            {secondsLeft}s
          </span>
        </button>
      )}

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onDeleteForMe();
          onClose();
        }}
        className={`w-full flex items-center gap-3 px-4 text-slate-700 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 transition-colors ${
          mobile ? 'min-h-[48px] text-[15px] rounded-xl' : 'py-2 text-sm'
        }`}
      >
        <Trash2 className="w-4 h-4 text-slate-500 shrink-0" />
        <span>Delete for me</span>
      </button>

      {/* Sender can delete for everyone within 1 minute of sending (re-verified on server) */}
      {isMine && !isDeleted && canModify && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onDeleteForEveryone();
            onClose();
          }}
          className={`w-full flex items-center justify-between gap-2 px-4 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 active:bg-rose-100 dark:active:bg-rose-950/60 transition-colors ${
            mobile ? 'min-h-[48px] text-[15px] rounded-xl' : 'py-2 text-sm'
          }`}
        >
          <span className="flex items-center gap-3">
            <Trash2 className="w-4 h-4 shrink-0" />
            <span>Delete for everyone</span>
          </span>
          <span className="px-1.5 py-0.5 rounded-md bg-rose-500/10 text-[11px] font-semibold text-rose-600 dark:text-rose-400 tabular-nums">
            {secondsLeft}s
          </span>
        </button>
      )}

      {isMine && !isDeleted && !canModify && (
        <p className="px-4 py-2 text-[11px] italic text-slate-400 dark:text-slate-500 border-t border-slate-100 dark:border-slate-800 mt-1">
          Edit & delete window (1 min) expired
        </p>
      )}
    </>
  );

  // Mobile Portal Bottom Sheet
  if (isMobile) {
    return createPortal(
      <div
        className="fixed inset-0 z-[80] flex items-end justify-center"
        role="dialog"
        aria-modal="true"
        aria-label="Message actions"
      >
        <div
          className="absolute inset-0 bg-slate-950/55 backdrop-blur-[2px] animate-fade-in"
          onClick={onClose}
        />
        <div
          ref={menuRef}
          className="relative z-10 w-full rounded-t-[28px] bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 shadow-2xl px-3 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] animate-slide-up"
        >
          {/* Drag handle */}
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto mb-3" />

          {/* Selected message preview */}
          <div className="flex items-center justify-between gap-2 px-3 py-2 mb-2 rounded-2xl bg-slate-100 dark:bg-slate-800/80">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 truncate">
                {isMine ? 'Your message' : senderName || 'Message'}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                {isDeleted ? 'This message was deleted' : previewText || 'Photo'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close message menu"
              className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div role="menu" className="space-y-0.5">
            {renderActions(true)}
          </div>
        </div>
      </div>,
      document.body
    );
  }

  // Desktop anchored popover
  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Message actions"
      className={`absolute top-full mt-1.5 z-50 w-56 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200 dark:border-slate-700 shadow-2xl py-1.5 animate-fade-in ${
        isMine ? 'right-0' : 'left-0'
      }`}
    >
      {renderActions(false)}
    </div>
  );
}
