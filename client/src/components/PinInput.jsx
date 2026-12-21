import { forwardRef, useImperativeHandle, useRef } from 'react';

/**
 * 6-digit PIN input made of 6 individual numeric boxes.
 * Supports auto-focus next, backspace to previous, arrow keys, and paste.
 */
const PinInput = forwardRef(function PinInput(
  { value = '', onChange, onComplete, disabled = false, error = false, highlighted = false },
  ref
) {
  const inputsRef = useRef([]);
  const digits = Array.from({ length: 6 }, (_, i) => value[i] || '');

  useImperativeHandle(ref, () => ({
    focusFirst: () => {
      inputsRef.current[0]?.focus();
    },
    focusIndex: (idx) => {
      inputsRef.current[Math.max(0, Math.min(5, idx))]?.focus();
    },
  }));

  const updateAt = (index, nextDigits) => {
    const joined = nextDigits.join('');
    onChange(joined);
    if (joined.length === 6 && typeof onComplete === 'function') {
      onComplete(joined);
    }
  };

  const handleChange = (index, e) => {
    const raw = e.target.value.replace(/\D/g, '');
    if (!raw) {
      const next = [...digits];
      next[index] = '';
      updateAt(index, next);
      return;
    }

    // Handle multi-digit typing / mobile autofill gracefully
    const chars = raw.split('');
    const next = [...digits];
    let cursor = index;
    for (const ch of chars) {
      if (cursor > 5) break;
      next[cursor] = ch;
      cursor += 1;
    }
    updateAt(index, next);

    if (cursor <= 5) {
      inputsRef.current[cursor]?.focus();
    } else {
      inputsRef.current[5]?.blur();
    }
  };

  const handleKeyDown = (index, e) => {
    if (e.key === 'Backspace') {
      if (!digits[index] && index > 0) {
        e.preventDefault();
        const next = [...digits];
        next[index - 1] = '';
        updateAt(index - 1, next);
        inputsRef.current[index - 1]?.focus();
      }
      return;
    }
    if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      inputsRef.current[index - 1]?.focus();
      return;
    }
    if (e.key === 'ArrowRight' && index < 5) {
      e.preventDefault();
      inputsRef.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    const next = Array.from({ length: 6 }, (_, i) => pasted[i] || '');
    onChange(next.join(''));
    if (pasted.length === 6) {
      inputsRef.current[5]?.focus();
      if (typeof onComplete === 'function') onComplete(pasted);
    } else {
      inputsRef.current[pasted.length]?.focus();
    }
  };

  return (
    <div
      className={`grid grid-cols-6 gap-1.5 sm:gap-2.5 w-full max-w-[340px] mx-auto ${error ? 'animate-shake' : ''}`}
      role="group"
      aria-label="6-digit room PIN"
    >
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            inputsRef.current[index] = el;
          }}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={6}
          value={digit}
          disabled={disabled}
          aria-label={`PIN digit ${index + 1} of 6`}
          aria-invalid={error}
          placeholder="•"
          onChange={(e) => handleChange(index, e)}
          onKeyDown={(e) => handleKeyDown(index, e)}
          onPaste={handlePaste}
          onFocus={(e) => e.target.select()}
          className={`w-full aspect-[4/5] min-h-[48px] max-h-[58px] text-center text-lg sm:text-2xl font-bold tabular-nums rounded-xl sm:rounded-2xl border transition-all duration-150 outline-none bg-white/90 dark:bg-slate-950/70 text-slate-900 dark:text-slate-100 placeholder:text-slate-300 dark:placeholder:text-slate-700 disabled:opacity-50 shadow-sm ${
            error
              ? 'border-rose-500 ring-2 ring-rose-500/25 text-rose-600 dark:text-rose-400 bg-rose-50/40 dark:bg-rose-950/20'
              : highlighted
              ? 'border-blue-500 ring-2 ring-blue-500/30'
              : digit
              ? 'border-blue-500/70 dark:border-blue-400/60 bg-blue-50/30 dark:bg-blue-950/20'
              : 'border-slate-300/90 dark:border-slate-700/90 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/25 focus:-translate-y-0.5'
          }`}
        />
      ))}
    </div>
  );
});

export default PinInput;
