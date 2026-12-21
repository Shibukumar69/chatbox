import { useEffect, useRef, useState } from 'react';
import { Ban, Check, CheckCheck, MoreVertical, Reply } from 'lucide-react';
import DeleteMenu from './DeleteMenu';
import { formatTime } from '../utils/helpers';

/**
 * Renders a single chat message bubble with:
 * - End-to-end decrypted text or image content
 * - Quoted reply preview
 * - Sent / Delivered / Seen status ticks (own messages)
 * - IntersectionObserver to emit "messageSeen" when visible
 * - Desktop hover action menu + mobile long-press menu
 */
const MESSAGE_ACTION_WINDOW_MS = 60 * 1000; // 1 minute

export default function MessageBubble({
  message,
  isMine,
  showSenderName,
  onReply,
  onEdit,
  onDeleteRequest,
  onVisible,
  onJumpToMessage,
  onPreviewImage,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const bubbleRef = useRef(null);
  const longPressTimerRef = useRef(null);
  const touchStartPosRef = useRef({ x: 0, y: 0 });

  const calcSecondsLeft = () => {
    const elapsed = Date.now() - new Date(message.createdAt).getTime();
    return Math.max(0, Math.ceil((MESSAGE_ACTION_WINDOW_MS - elapsed) / 1000));
  };

  const openMenu = () => {
    if (isMine && !message.deleted) {
      setSecondsLeft(calcSecondsLeft());
    }
    setMenuOpen(true);
  };

  // Refresh the 1-minute edit/delete countdown only while the menu is open
  useEffect(() => {
    if (!menuOpen || !isMine || message.deleted) return;
    setSecondsLeft(calcSecondsLeft());
    const id = setInterval(() => {
      const left = calcSecondsLeft();
      setSecondsLeft(left);
      if (left === 0) clearInterval(id);
    }, 500);
    return () => clearInterval(id);
  }, [menuOpen, isMine, message.createdAt, message.deleted]);

  const canModify = isMine && !message.deleted && secondsLeft > 0;

  // Trigger "seen" receipt when another user's message enters the viewport
  useEffect(() => {
    if (isMine || message.deleted || !onVisible) return;
    if (typeof IntersectionObserver === 'undefined') return;

    const el = bubbleRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && document.visibilityState === 'visible') {
            onVisible(message._id);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.45 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [isMine, message._id, message.deleted, onVisible]);

  // Mobile long-press handler (420ms, ignores tiny finger jitter < 10px)
  const handleTouchStart = (e) => {
    const touch = e.touches?.[0];
    if (touch) {
      touchStartPosRef.current = { x: touch.clientX, y: touch.clientY };
    }
    clearLongPress();
    longPressTimerRef.current = setTimeout(() => {
      if (navigator.vibrate) navigator.vibrate(15);
      openMenu();
    }, 420);
  };

  const handleTouchMove = (e) => {
    const touch = e.touches?.[0];
    if (!touch) return;
    const dx = Math.abs(touch.clientX - touchStartPosRef.current.x);
    const dy = Math.abs(touch.clientY - touchStartPosRef.current.y);
    if (dx > 10 || dy > 10) {
      clearLongPress();
    }
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const renderStatusTicks = () => {
    if (!isMine || message.deleted) return null;
    if (message.status === 'seen') {
      return (
        <CheckCheck
          className="w-3.5 h-3.5 text-sky-400"
          aria-label="Seen"
          title="Seen"
        />
      );
    }
    if (message.status === 'delivered') {
      return (
        <CheckCheck
          className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500"
          aria-label="Delivered"
          title="Delivered"
        />
      );
    }
    return (
      <Check
        className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500"
        aria-label="Sent"
        title="Sent"
      />
    );
  };

  const content = message.decrypted || { type: 'text', text: '' };
  const isImage = !message.deleted && content.type === 'image' && content.imageData;

  return (
    <div
      id={`msg-${message._id}`}
      ref={bubbleRef}
      className={`group relative flex w-full animate-message-pop ${
        menuOpen ? 'z-40' : 'z-0'
      } ${isMine ? 'justify-end' : 'justify-start'}`}
    >
      <div className={`relative max-w-[85%] sm:max-w-[70%] min-w-0 flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
        {/* Sender name for incoming messages */}
        {!isMine && showSenderName && (
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1 ml-1">
            {message.senderName}
          </span>
        )}

        <div className={`relative flex items-center gap-1.5 ${isMine ? 'flex-row-reverse' : 'flex-row'}`}>
          {/* Message bubble */}
          <div
            onTouchStart={handleTouchStart}
            onTouchEnd={clearLongPress}
            onTouchCancel={clearLongPress}
            onTouchMove={handleTouchMove}
            onContextMenu={(e) => {
              e.preventDefault();
              openMenu();
            }}
            style={{ WebkitTouchCallout: 'none' }}
            className={`no-tap-highlight select-none sm:select-text max-w-full rounded-2xl transition-all duration-150 active:scale-[0.985] ${
              message.deleted
                ? 'bg-white/70 dark:bg-slate-800/60 border border-dashed border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400 px-3.5 py-2'
                : isMine
                ? 'bg-gradient-to-br from-blue-600 to-indigo-600 text-white rounded-br-md shadow-md shadow-blue-600/15'
                : 'bg-white dark:bg-slate-800/95 border border-slate-200/80 dark:border-slate-700/60 text-slate-900 dark:text-slate-100 rounded-bl-md shadow-sm'
            } ${!message.deleted && isImage ? 'p-1.5' : !message.deleted ? 'px-3.5 py-2.5' : ''}`}
          >
            {message.deleted ? (
              <p className="flex items-center gap-1.5 text-sm italic">
                <Ban className="w-3.5 h-3.5 shrink-0 opacity-70" />
                This message was deleted
              </p>
            ) : (
              <>
                {/* Quoted reply preview */}
                {message.replyTo && (
                  <button
                    type="button"
                    onClick={() => onJumpToMessage?.(message.replyTo.messageId)}
                    className={`w-full text-left mb-1.5 px-2.5 py-1.5 rounded-lg border-l-2 text-xs transition-opacity hover:opacity-90 ${
                      isMine
                        ? 'bg-blue-700/60 border-blue-200 text-blue-50'
                        : 'bg-slate-300/60 dark:bg-slate-700/70 border-blue-500 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <p className="font-semibold truncate">{message.replyTo.senderName}</p>
                    <p className="truncate opacity-85">
                      {message.replyTo.decryptedPreview || 'Original message'}
                    </p>
                  </button>
                )}

                {/* Encrypted Image */}
                {isImage && (
                  <button
                    type="button"
                    onClick={() => onPreviewImage?.(content.imageData, content.imageName)}
                    className="block overflow-hidden rounded-xl focus:outline-none focus:ring-2 focus:ring-white/60"
                    aria-label="Open full image preview"
                  >
                    <img
                      src={content.imageData}
                      alt={content.imageName || 'Shared image'}
                      className="max-h-72 w-auto rounded-xl object-cover"
                      loading="lazy"
                    />
                  </button>
                )}

                {/* Message text (rendered safely as plain text — wraps unbroken long URLs/words) */}
                {content.text && (
                  <p
                    className={`text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] ${
                      isImage ? 'px-2 pt-1.5 pb-1' : ''
                    } ${content.type === 'error' ? 'italic opacity-75' : ''}`}
                  >
                    {content.text}
                  </p>
                )}
              </>
            )}
          </div>

          {/* Desktop hover quick actions */}
          <div
            className={`hidden sm:flex items-center gap-0.5 transition-opacity ${
              menuOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
            }`}
          >
            {!message.deleted && (
              <button
                type="button"
                onClick={() => onReply(message)}
                aria-label="Reply to message"
                title="Reply"
                className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 dark:hover:text-slate-200 dark:hover:bg-slate-800 transition-colors"
              >
                <Reply className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => (menuOpen ? setMenuOpen(false) : openMenu())}
              aria-label="Message options"
              title="More options"
              className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 dark:hover:text-slate-200 dark:hover:bg-slate-800 transition-colors"
            >
              <MoreVertical className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Responsive menu (Bottom Sheet on mobile, Popover on desktop) */}
          <DeleteMenu
            isOpen={menuOpen}
            isMine={isMine}
            isDeleted={message.deleted}
            canModify={canModify}
            secondsLeft={secondsLeft}
            previewText={content.text}
            senderName={message.senderName}
            onClose={() => setMenuOpen(false)}
            onReply={() => onReply(message)}
            onEdit={() => onEdit?.(message)}
            onDeleteForMe={() => onDeleteRequest(message, 'me')}
            onDeleteForEveryone={() => onDeleteRequest(message, 'everyone')}
          />
        </div>

        {/* Time, edited label & status ticks below bubble */}
        <div className="flex items-center gap-1 mt-1 px-1">
          {!message.deleted && message.edited && (
            <span className="text-[10px] italic text-slate-400 dark:text-slate-500">
              edited
            </span>
          )}
          <span className="text-[10px] text-slate-400 dark:text-slate-500 tabular-nums">
            {formatTime(message.createdAt)}
          </span>
          {renderStatusTicks()}
        </div>
      </div>
    </div>
  );
}
