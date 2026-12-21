import { useEffect, useRef } from 'react';
import { Pencil, Reply, Trash2 } from 'lucide-react';

/**
 * Context popover menu for a message:
 * - Reply (non-deleted)
 * - Edit (sender only, within 1 minute of sending)
 * - Delete for me (always available)
 * - Delete for everyone (sender only, within 1 minute of sending)
 */
export default function DeleteMenu({
  isOpen,
  isMine,
  isDeleted,
  canModify = false,
  secondsLeft = 0,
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
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        onClose();
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Message actions"
      className={`absolute top-full mt-1 z-30 w-52 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl py-1 animate-fade-in ${
        isMine ? 'right-0' : 'left-0'
      }`}
    >
      {!isDeleted && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onReply();
            onClose();
          }}
          className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          <Reply className="w-4 h-4 text-slate-500" />
          Reply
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
          className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          <span className="flex items-center gap-2.5">
            <Pencil className="w-4 h-4 text-blue-500" />
            Edit
          </span>
          <span className="text-[10px] font-medium text-slate-400 tabular-nums">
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
        className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
      >
        <Trash2 className="w-4 h-4 text-slate-500" />
        Delete for me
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
          className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-sm text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
        >
          <span className="flex items-center gap-2.5">
            <Trash2 className="w-4 h-4" />
            Delete for all
          </span>
          <span className="text-[10px] font-medium text-rose-400/90 tabular-nums">
            {secondsLeft}s
          </span>
        </button>
      )}

      {isMine && !isDeleted && !canModify && (
        <p className="px-3.5 py-1.5 text-[10px] italic text-slate-400 dark:text-slate-500 border-t border-slate-100 dark:border-slate-800 mt-1">
          Edit & delete window (1m) expired
        </p>
      )}
    </div>
  );
}
