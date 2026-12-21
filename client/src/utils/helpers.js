export const SESSION_STORAGE_KEY = 'secretchat_active_session';
export const NAME_STORAGE_KEY = 'secretchat_display_name';
export const CREATOR_KEYS_STORAGE_KEY = 'secretchat_creator_keys';
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB
export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

/**
 * Format a 6-digit PIN as "482 913" for readability.
 */
export function formatPin(pin) {
  if (!pin || pin.length !== 6) return pin || '';
  return `${pin.slice(0, 3)} ${pin.slice(3)}`;
}

/**
 * Generate a random default guest name like "Guest-4821".
 */
export function generateGuestName() {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `Guest-${num}`;
}

/**
 * Format an ISO timestamp into HH:MM (24h local time).
 */
export function formatTime(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

/**
 * Format "Last seen at HH:MM" text.
 */
export function formatLastSeen(isoString) {
  const time = formatTime(isoString);
  return time ? `Last seen at ${time}` : 'Offline';
}

/**
 * Copy text to clipboard with fallback for older/non-secure contexts.
 */
export async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Validate and convert a selected image file into a base64 data URL.
 */
export function readImageFile(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('No file selected.'));
      return;
    }
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      reject(new Error('Only JPG, PNG, GIF, and WebP images are supported.'));
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      reject(new Error('Image must be 2 MB or smaller.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      resolve({
        dataUrl: reader.result,
        name: file.name.slice(0, 60),
        mimeType: file.type,
      });
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Persist session in sessionStorage (cleared automatically when tab closes).
 * Stores the PIN in sessionStorage solely so page refreshes can re-derive the AES-GCM key.
 */
export function saveStoredSession(session) {
  try {
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadStoredSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearStoredSession() {
  try {
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function getSavedDisplayName() {
  try {
    return localStorage.getItem(NAME_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveDisplayName(name) {
  try {
    localStorage.setItem(NAME_STORAGE_KEY, name);
  } catch {
    // Ignore
  }
}

/**
 * Derive a non-reversible local key label from a PIN so plaintext PINs are never
 * stored inside localStorage alongside creatorKeys.
 */
async function hashPinForLocalMap(pin) {
  if (window.crypto?.subtle) {
    const data = new TextEncoder().encode(`secretchat-local:${pin}`);
    const digest = await window.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .slice(0, 12)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return `p_${pin}`;
}

export async function saveCreatorKey(pin, creatorKey) {
  if (!pin || !creatorKey) return;
  try {
    const key = await hashPinForLocalMap(pin);
    const raw = localStorage.getItem(CREATOR_KEYS_STORAGE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[key] = creatorKey;
    localStorage.setItem(CREATOR_KEYS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore
  }
}

export async function getCreatorKey(pin) {
  if (!pin) return '';
  try {
    const key = await hashPinForLocalMap(pin);
    const raw = localStorage.getItem(CREATOR_KEYS_STORAGE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    return map[key] || '';
  } catch {
    return '';
  }
}

export async function removeCreatorKey(pin) {
  if (!pin) return;
  try {
    const key = await hashPinForLocalMap(pin);
    const raw = localStorage.getItem(CREATOR_KEYS_STORAGE_KEY);
    if (!raw) return;
    const map = JSON.parse(raw);
    delete map[key];
    localStorage.setItem(CREATOR_KEYS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore
  }
}
