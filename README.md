# SecretChat

A privacy-focused, end-to-end encrypted real-time private chat application built with the MERN stack (**MongoDB, Express.js, React, Node.js**) and **Socket.io** — with **no signup or login**.

## Features

- **Zero-signup private rooms**:
  - **Create a room** generates a unique random 6-digit numeric PIN (`crypto.randomInt`) with collision checks.
  - **Join a room** uses a 6-box PIN input (auto-focus next, backspace navigation, paste support, shake animation on error).
  - Shared invite links (`/room/<id>` or `/room/482913`) open the home page with the **Join a room** box highlighted — the link alone never grants access.
  - Configurable room capacity (default: **10 users**).
- **Real-time messaging (Socket.io)**:
  - Instant messaging inside authenticated Socket.io rooms.
  - Debounced typing indicators (`"Aman is typing..."`, clears after 2 seconds of inactivity).
  - Online/offline presence and `"Last seen at HH:MM"`.
  - Message status ticks: Sent (single gray tick), Delivered (double gray tick), Seen (double blue tick via `IntersectionObserver`).
  - Message timestamps, auto-scroll, floating "scroll to bottom" button with unread count.
  - Online count badge and slide-over member list.
  - Join/leave system notifications (`"Rahul joined the room"`).
  - Lightweight built-in emoji picker.
  - Quoted replies (reply previews are also end-to-end encrypted).
  - Encrypted image sharing (JPG, PNG, GIF, WebP — max 2 MB) with lightbox preview.
- **Delete messages**:
  - Desktop hover menu / mobile long-press menu with confirmation dialog.
  - **Delete for everyone** (sender only, strictly verified on the server via JWT): wipes ciphertext, IV, and quoted reply previews from MongoDB and replaces the bubble with *"This message was deleted"*.
  - **Delete for me**: adds `userId` to `deletedFor[]` so it never reappears after refresh or rejoin.
  - **Clear all chat (for me)** button in the room header.
- **Privacy & Security**:
  - **End-to-end encryption (Web Crypto API)**: PBKDF2-HMAC-SHA256 (100,000 iterations) derives a 256-bit AES-GCM key from the 6-digit PIN and a per-room random salt. The server only ever stores and relays ciphertext + IV.
  - **PIN storage**: stored as a `bcrypt` hash (cost 10) plus an HMAC-SHA256 keyed lookup token (`PIN_PEPPER`). Plaintext PINs are never stored.
  - **Brute-force protection**: shared HTTP + Socket.io rate limiter blocks an IP for **15 minutes** after **5 wrong PIN attempts**.
  - **Short-lived JWT room tokens**: issued on create/join and verified on every REST call and every Socket.io event.
  - **Auto-delete**: MongoDB TTL index auto-deletes rooms and messages after 24 hours; empty rooms are cleaned up automatically after a 30-second refresh grace period (or immediately when the last user explicitly leaves).
  - **Hardening**: Helmet security headers (HSTS in production), strict CORS whitelist, input sanitization/length validation, safe React text rendering (no `dangerouslySetInnerHTML`), zero message-content logging.

---

## Folder Structure

```
d:\chatbox\
├── client/
│   ├── .env.example
│   ├── vercel.json
│   ├── index.html
│   ├── package.json
│   └── src/
│       ├── main.jsx
│       ├── App.jsx
│       ├── index.css
│       ├── socket.js
│       ├── utils/
│       │   ├── crypto.js          # Web Crypto PBKDF2 + AES-GCM E2EE
│       │   └── helpers.js
│       ├── context/
│       │   ├── ThemeContext.jsx
│       │   ├── ToastContext.jsx
│       │   └── ChatContext.jsx
│       ├── components/
│       │   ├── PinInput.jsx
│       │   ├── MessageBubble.jsx
│       │   ├── TypingIndicator.jsx
│       │   ├── MemberList.jsx
│       │   ├── DeleteMenu.jsx
│       │   ├── EmojiPicker.jsx
│       │   └── ConfirmDialog.jsx
│       └── pages/
│           ├── Home.jsx
│           └── ChatRoom.jsx
└── server/
    ├── .env.example
    ├── package.json
    ├── index.js
    ├── socket.js
    ├── config/
    │   └── db.js
    ├── models/
    │   ├── Room.js
    │   └── Message.js
    ├── middleware/
    │   ├── auth.js
    │   └── rateLimit.js
    ├── routes/
    │   └── rooms.js
    └── utils/
        ├── generatePin.js
        ├── crypto.js
        └── sanitize.js
```

---

## Local Setup & Run Instructions

### Prerequisites
- Node.js 18+ (tested on Node v22)
- MongoDB running locally (`mongodb://127.0.0.1:27017/secretchat`) **or** a free MongoDB Atlas cluster URI

### 1. Configure & start the backend

```bash
cd server
npm install
cp .env.example .env
# (On Windows PowerShell: Copy-Item .env.example .env)
```

Edit `server/.env` and set:
- `MONGODB_URI` (local or Atlas URI)
- `JWT_SECRET` (generate with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`)
- `PIN_PEPPER` (generate another random 48-byte hex string)
- `CLIENT_ORIGIN=http://localhost:5173`

Start the server:
```bash
npm run dev
```
Backend runs at `http://localhost:5000` (health check: `http://localhost:5000/api/health`).

### 2. Configure & start the frontend

Open a second terminal:
```bash
cd client
npm install
cp .env.example .env
# (On Windows PowerShell: Copy-Item .env.example .env)
```

Confirm `client/.env`:
```env
VITE_SERVER_URL=http://localhost:5000
VITE_MAX_ROOM_USERS=10
```

Start the dev server:
```bash
npm run dev
```
Open `http://localhost:5173`.

---

## Deployment Guide

### 1. Database — MongoDB Atlas
1. Create a free M0 cluster on [MongoDB Atlas](https://www.mongodb.com/atlas).
2. Under **Database Access**, create a database user with a strong password.
3. Under **Network Access**, allow connections from your backend host (or `0.0.0.0/0` if using dynamic IPs on Render/Railway).
4. Copy the connection string and replace `<password>` and database name (`.../secretchat?retryWrites=true&w=majority`).
5. TTL indexes on `Room.createdAt` and `Message.createdAt` are created automatically on startup (`autoIndex: true`).

### 2. Backend — Render or Railway
1. Push the repository to GitHub.
2. Create a new Web Service pointing to the `server/` root directory:
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
3. Set environment variables:
   - `NODE_ENV=production`
   - `PORT=5000` (or leave unset if the platform injects `PORT`)
   - `MONGODB_URI=<your-atlas-uri>`
   - `JWT_SECRET=<random-48-byte-hex>`
   - `PIN_PEPPER=<different-random-48-byte-hex>`
   - `JWT_EXPIRES_IN=6h`
   - `CLIENT_ORIGIN=https://your-app.vercel.app` (comma-separate multiple origins if needed)
   - `MAX_ROOM_USERS=10`
   - `TRUST_PROXY=true` *(important so rate limiting reads the real client IP behind Render/Railway's proxy)*
4. Both Render and Railway terminate TLS automatically (`https://` and `wss://`).

### 3. Frontend — Vercel
1. Import the GitHub repository into [Vercel](https://vercel.com).
2. Set **Root Directory** to `client`.
   - **Framework Preset**: Vite
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
3. Add environment variable:
   - `VITE_SERVER_URL=https://your-backend.onrender.com` *(use `https://` so Socket.io upgrades to `wss://`)*
   - `VITE_MAX_ROOM_USERS=10`
4. `client/vercel.json` is already included so deep links like `/room/482913` and `/chat/:roomId` rewrite to `index.html`.
5. Redeploy if you update `CLIENT_ORIGIN` on the backend.

> **Security note on HTTPS/WSS:** The Web Crypto API (`crypto.subtle`) requires a secure context (`https://` in production or `http://localhost` in development).

---

## Testing Checklist

- [ ] **Create room**: Click "Create a room", set/keep display name, verify a 6-digit PIN is shown (e.g. `Room 482 913`) and can be copied.
- [ ] **Join with shared link**: Open the copied invite link in an incognito window — verify it redirects to `/` with the Join box highlighted and does **not** let you in without the PIN.
- [ ] **Join with wrong PIN**: Enter an incorrect 6-digit PIN — verify error shake animation and `"Invalid PIN"`. Repeat 5 times to confirm 15-minute IP lockout.
- [ ] **Join with correct PIN**: Enter the 6-digit PIN (also test pasting all 6 digits and backspace navigation) — verify both browsers join and `"<Name> joined the room"` appears.
- [ ] **Real-time messaging**: Send messages both ways (also test `Enter` to send and `Shift+Enter` for newline). Inspect MongoDB directly to confirm only `ciphertext` and `iv` are stored (no plaintext).
- [ ] **Typing indicator**: Type in Browser A and confirm Browser B shows `"<Name> is typing..."` in the header & below messages, disappearing 2 seconds after stopping.
- [ ] **Status ticks**:
  - Single gray tick when sent (or receiver offline).
  - Double gray tick when delivered to receiver's socket.
  - Double blue tick once the receiver scrolls the message into view.
- [ ] **Reply & Emoji & Image**: Send an emoji, reply to a message (click quote to jump to original), and send a small image (≤ 2 MB). Confirm > 2 MB image is rejected with a toast.
- [ ] **Delete for me**: Hover (or long-press on mobile) -> "Delete for me" -> confirm -> verify it vanishes for you only and does **not** reappear after refresh.
- [ ] **Delete for everyone**: On your own message -> "Delete for everyone" -> confirm -> verify both browsers replace it with *"This message was deleted"* (gray italic) and MongoDB has empty `ciphertext`/`iv`.
- [ ] **Clear all chat**: Click the eraser icon in the header -> confirm -> verify messages are hidden for you and stay hidden after refresh, while the other user still sees theirs.
- [ ] **Refresh persistence**: Refresh the page while in a room — confirm you stay logged into the room and previous messages decrypt cleanly.
- [ ] **Online/offline & Last seen**: Close Browser B's tab — confirm Browser A updates the online count and shows `"Last seen at HH:MM"` in the header and member list.
- [ ] **Dark/light mode**: Toggle theme on both Home and ChatRoom screens and confirm persistence after refresh.
