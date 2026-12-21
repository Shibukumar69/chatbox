import { useEffect, useRef, useState } from 'react';

const EMOJI_CATEGORIES = [
  {
    id: 'smileys',
    label: 'Smileys',
    icon: '😀',
    emojis: [
      '😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣',
      '😊', '😇', '🙂', '😉', '😌', '😍', '🥰', '😘',
      '😋', '😎', '🤓', '🧐', '😏', '😒', '😔', '😢',
      '😭', '😤', '😠', '🤯', '😳', '🥺', '🤔', '🤫',
      '😴', '🤗', '🤭', '🥳', '😬', '🙄', '😑', '🫠',
    ],
  },
  {
    id: 'gestures',
    label: 'Hands',
    icon: '👍',
    emojis: [
      '👍', '👎', '👌', '✌️', '🤞', '🤟', '🤘', '🤙',
      '👏', '🙌', '👐', '🙏', '🤝', '💪', '👋', '🫶',
      '☝️', '👆', '👇', '👈', '👉', '✍️', '🫡', '🥹',
    ],
  },
  {
    id: 'hearts',
    label: 'Hearts',
    icon: '❤️',
    emojis: [
      '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍',
      '💔', '❣️', '💕', '💞', '💓', '💗', '💖', '💘',
      '🔥', '✨', '⭐', '🌟', '💫', '💯', '🎉', '🎊',
    ],
  },
  {
    id: 'objects',
    label: 'More',
    icon: '🔒',
    emojis: [
      '🔒', '🔑', '🛡️', '💬', '📎', '📸', '🎵', '🎧',
      '☕', '🍕', '🍔', '🍿', '🚀', '⚡', '🌈', '☀️',
      '🌙', '✅', '❌', '⚠️', '❓', '❗', '👀', '💀',
    ],
  },
];

/**
 * Lightweight, accessible, zero-dependency emoji picker popover.
 */
export default function EmojiPicker({ isOpen, onClose, onSelect }) {
  const [activeCategory, setActiveCategory] = useState(EMOJI_CATEGORIES[0].id);
  const pickerRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e) => {
      if (e.target.closest?.('[data-emoji-toggle="true"]')) return;
      if (pickerRef.current && !pickerRef.current.contains(e.target)) {
        onClose();
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const current = EMOJI_CATEGORIES.find((c) => c.id === activeCategory) || EMOJI_CATEGORIES[0];

  return (
    <div
      ref={pickerRef}
      role="dialog"
      aria-label="Emoji picker"
      className="absolute bottom-full left-2.5 right-2.5 mb-2 sm:left-4 sm:right-auto sm:w-80 z-40 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200 dark:border-slate-700/80 shadow-2xl overflow-hidden animate-slide-up sm:animate-fade-in-up"
    >
      {/* Category tabs */}
      <div className="flex items-center border-b border-slate-100 dark:border-slate-800 px-2 pt-2 gap-1">
        {EMOJI_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setActiveCategory(cat.id)}
            aria-label={cat.label}
            className={`flex-1 py-2 sm:py-1.5 text-base rounded-t-lg transition-colors ${
              activeCategory === cat.id
                ? 'bg-blue-50 dark:bg-slate-800 border-b-2 border-blue-500'
                : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 opacity-70'
            }`}
          >
            {cat.icon}
          </button>
        ))}
      </div>

      {/* Emoji grid */}
      <div className="grid grid-cols-8 gap-0.5 p-2 max-h-56 overflow-y-auto chat-scroll">
        {current.emojis.map((emoji) => (
          <button
            key={emoji}
            type="button"
            onClick={() => onSelect(emoji)}
            aria-label={`Insert emoji ${emoji}`}
            className="aspect-square flex items-center justify-center rounded-lg text-lg hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-90 transition-all"
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
}
