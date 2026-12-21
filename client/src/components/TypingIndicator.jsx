/**
 * Animated typing indicator shown above the composer or in the chat flow.
 */
export default function TypingIndicator({ typingUsers = [] }) {
  if (!typingUsers.length) return null;

  let label = '';
  if (typingUsers.length === 1) {
    label = `${typingUsers[0].userName} is typing`;
  } else if (typingUsers.length === 2) {
    label = `${typingUsers[0].userName} and ${typingUsers[1].userName} are typing`;
  } else {
    label = `${typingUsers[0].userName} and ${typingUsers.length - 1} others are typing`;
  }

  return (
    <div
      className="flex items-center gap-2 px-3 sm:px-6 py-1.5 text-xs text-slate-500 dark:text-slate-400 animate-fade-in"
      aria-live="polite"
    >
      <div className="flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white/90 dark:bg-slate-800/90 border border-slate-200/70 dark:border-slate-700/60 shadow-sm">
        <span
          className="w-1.5 h-1.5 rounded-full bg-blue-500 dark:bg-blue-400 animate-bounce-dot"
          style={{ animationDelay: '0ms' }}
        />
        <span
          className="w-1.5 h-1.5 rounded-full bg-blue-500 dark:bg-blue-400 animate-bounce-dot"
          style={{ animationDelay: '160ms' }}
        />
        <span
          className="w-1.5 h-1.5 rounded-full bg-blue-500 dark:bg-blue-400 animate-bounce-dot"
          style={{ animationDelay: '320ms' }}
        />
      </div>
      <span className="truncate font-medium">{label}...</span>
    </div>
  );
}
