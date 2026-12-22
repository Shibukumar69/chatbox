import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowLeft,
  Check,
  Copy,
  Eraser,
  Image as ImageIcon,
  Link2,
  Lock,
  Moon,
  MoreVertical,
  Send,
  ShieldOff,
  Smile,
  Sun,
  Users,
  X,
} from 'lucide-react';
import socket, { SERVER_URL } from '../socket';
import { useChat } from '../context/ChatContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { decryptPayload, encryptPayload } from '../utils/crypto';
import {
  copyToClipboard,
  formatLastSeen,
  formatPin,
  readImageFile,
  removeCreatorKey,
} from '../utils/helpers';
import MessageBubble from '../components/MessageBubble';
import TypingIndicator from '../components/TypingIndicator';
import MemberList from '../components/MemberList';
import EmojiPicker from '../components/EmojiPicker';
import ConfirmDialog from '../components/ConfirmDialog';

const TYPING_STOP_DELAY_MS = 2000;

export default function ChatRoom() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const { session, clearSession, getRoomCryptoKey } = useChat();
  const { isDark, toggleTheme } = useTheme();
  const { showToast } = useToast();

  const [messages, setMessages] = useState([]);
  const [systemNotes, setSystemNotes] = useState([]); // { id, text, timestamp }
  const [members, setMembers] = useState([]);
  const [roomName, setRoomName] = useState(session?.roomName || 'Private Room');
  const [isCreator, setIsCreator] = useState(Boolean(session?.isCreator));
  const [creatorId, setCreatorId] = useState(null);
  const [typingUsers, setTypingUsers] = useState([]); // [{ userId, userName }]
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(true);
  const [sending, setSending] = useState(false);

  const [draft, setDraft] = useState('');
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );
  const [replyTarget, setReplyTarget] = useState(null); // decrypted message being replied to
  const [editingTarget, setEditingTarget] = useState(null); // own message being edited within 1m
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [memberListOpen, setMemberListOpen] = useState(false);
  const [shareMenuOpen, setShareMenuOpen] = useState(false);
  const [copiedField, setCopiedField] = useState(null);

  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  const [confirmState, setConfirmState] = useState({ open: false, type: null, message: null, mode: null });
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [clearChoiceOpen, setClearChoiceOpen] = useState(false);
  const [lightboxImage, setLightboxImage] = useState(null); // { src, name }

  const cryptoKeyRef = useRef(null);
  const messagesContainerRef = useRef(null);
  const messagesEndRef = useRef(null);
  const isNearBottomRef = useRef(true);
  const typingTimerRef = useRef(null);
  const isTypingRef = useRef(false);
  const seenSentRef = useRef(new Set());
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  const shareMenuRef = useRef(null);
  const mobileMenuRef = useRef(null);

  // Guard: must have an authenticated session matching this roomId
  const validSession = session && session.roomId === roomId && session.token && session.pin && session.salt;

  useEffect(() => {
    if (!validSession) {
      navigate('/', { replace: true, state: { highlightJoin: true } });
    }
  }, [validSession, navigate]);

  const scrollToBottom = useCallback((behavior = 'smooth') => {
    messagesEndRef.current?.scrollIntoView({ behavior, block: 'end' });
    setUnreadCount(0);
    setShowScrollBottom(false);
  }, []);

  const handleScroll = useCallback(() => {
    const el = messagesContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 120;
    isNearBottomRef.current = nearBottom;
    setShowScrollBottom(!nearBottom);
    if (nearBottom) {
      setUnreadCount(0);
    }
  }, []);

  // Helper to decrypt a single raw message (and its encrypted reply preview)
  const decryptMessageObject = useCallback(async (rawMsg, key) => {
    if (rawMsg.deleted) {
      return {
        ...rawMsg,
        decrypted: { type: 'text', text: '' },
        replyTo: null,
      };
    }

    const decrypted = await decryptPayload(key, rawMsg.ciphertext, rawMsg.iv);
    let replyTo = null;
    if (rawMsg.replyTo && rawMsg.replyTo.messageId) {
      let preview = 'This message was deleted';
      if (rawMsg.replyTo.ciphertext && rawMsg.replyTo.iv) {
        const replyDec = await decryptPayload(key, rawMsg.replyTo.ciphertext, rawMsg.replyTo.iv);
        preview = replyDec.text || (replyDec.type === 'image' ? 'Photo' : 'Original message');
      }
      replyTo = {
        messageId: rawMsg.replyTo.messageId,
        senderName: rawMsg.replyTo.senderName,
        decryptedPreview: preview,
      };
    }

    return {
      ...rawMsg,
      decrypted,
      replyTo,
    };
  }, []);

  // Track viewport width so placeholder never clips on small phones
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  // Close share menu on outside click
  useEffect(() => {
    if (!shareMenuOpen) return;
    const handler = (e) => {
      const inDesktop = shareMenuRef.current?.contains(e.target);
      const inMobile = mobileMenuRef.current?.contains(e.target);
      if (!inDesktop && !inMobile) {
        setShareMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [shareMenuOpen]);

  // Main effect: derive E2EE key, load encrypted history, connect Socket.io & bind events
  useEffect(() => {
    if (!validSession) return;
    let active = true;

    async function init() {
      try {
        // 1. Derive AES-GCM key from PIN + per-room salt
        const key = await getRoomCryptoKey(session.pin, session.salt);
        if (!active) return;
        cryptoKeyRef.current = key;

        // 2. Load message history (filtered server-side for deletedFor)
        const res = await fetch(`${SERVER_URL}/api/rooms/${roomId}/messages`, {
          headers: { Authorization: `Bearer ${session.token}` },
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          if (res.status === 401 || res.status === 404) {
            clearSession();
            showToast(errData.error || 'Room expired or session invalid.', 'error');
            navigate('/', { replace: true });
            return;
          }
          throw new Error(errData.error || 'Failed to load chat history.');
        }

        const data = await res.json();
        if (!active) return;

        const decryptedHistory = await Promise.all(
          (data.messages || []).map((m) => decryptMessageObject(m, key))
        );

        if (!active) return;
        setMessages((prev) => {
          const map = new Map();
          for (const m of decryptedHistory) map.set(m._id, m);
          for (const m of prev) {
            if (!map.has(m._id)) map.set(m._id, m);
          }
          return Array.from(map.values()).sort(
            (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
          );
        });
        setMembers(data.members || []);
        if (data.roomName) setRoomName(data.roomName);
        if (typeof data.isCreator === 'boolean') setIsCreator(data.isCreator);
        setLoading(false);

        // Mark already-received history messages as delivered if still "sent"
        for (const msg of decryptedHistory) {
          if (msg.senderId !== session.userId && !msg.deleted && msg.status === 'sent') {
            socket.emit('messageDelivered', { messageId: msg._id });
          }
        }

        setTimeout(() => scrollToBottom('auto'), 40);
      } catch (err) {
        if (!active) return;
        setLoading(false);
        showToast(err.message || 'Unable to load messages.', 'error');
      }
    }

    init();

    // 3. Configure and connect socket
    socket.auth = { token: session.token };

    const handleConnect = () => {
      setConnecting(false);
      socket.emit('joinRoom', { token: session.token });
    };

    const handleDisconnect = () => {
      setConnecting(true);
    };

    const handleJoinSuccess = (data) => {
      setConnecting(false);
      if (data.members) setMembers(data.members);
      if (data.roomName) setRoomName(data.roomName);
      if (typeof data.isCreator === 'boolean') setIsCreator(data.isCreator);
      if (data.creatorId) setCreatorId(data.creatorId);
    };

    const handleRoomDisbanded = async (data) => {
      await removeCreatorKey(session.pin);
      clearSession();
      showToast(data?.message || 'This room has been disbanded by the creator.', 'info');
      navigate('/', { replace: true });
    };

    const handleJoinError = (data) => {
      showToast(data.error || 'Connection error.', 'error');
      if (data.code === 'ROOM_NOT_FOUND' || data.code === 'TOKEN_EXPIRED' || data.code === 'UNAUTHORIZED') {
        clearSession();
        navigate('/', { replace: true });
      }
    };

    const handleNewMessage = async (rawMsg) => {
      const key = cryptoKeyRef.current;
      const decMsg = await decryptMessageObject(rawMsg, key);
      if (!active) return;

      setMessages((prev) => {
        if (prev.some((m) => m._id === decMsg._id)) return prev;
        return [...prev, decMsg];
      });

      const isMine = decMsg.senderId === session.userId;
      if (!isMine) {
        // Acknowledge delivery immediately
        socket.emit('messageDelivered', { messageId: decMsg._id });
      }

      if (isMine || isNearBottomRef.current) {
        setTimeout(() => scrollToBottom('smooth'), 40);
      } else {
        setUnreadCount((c) => c + 1);
      }
    };

    const handleStatusUpdate = ({ messageId, status, seenBy }) => {
      setMessages((prev) =>
        prev.map((m) =>
          m._id === messageId ? { ...m, status, seenBy: seenBy || m.seenBy } : m
        )
      );
    };

    const handleMessageEdited = async ({ messageId, ciphertext, iv, edited, editedAt }) => {
      const key = cryptoKeyRef.current;
      const decrypted = await decryptPayload(key, ciphertext, iv);
      if (!active) return;
      setMessages((prev) =>
        prev.map((m) =>
          m._id === messageId
            ? {
                ...m,
                ciphertext,
                iv,
                decrypted,
                edited: Boolean(edited),
                editedAt: editedAt || m.editedAt,
              }
            : m
        )
      );
    };

    const handleMessageDeleted = ({ messageId, mode }) => {
      if (mode === 'me') {
        setMessages((prev) => prev.filter((m) => m._id !== messageId));
        return;
      }
      // Mode: "everyone" — replace bubble with deleted tombstone and clear quoted previews
      setMessages((prev) =>
        prev.map((m) => {
          if (m._id === messageId) {
            return {
              ...m,
              deleted: true,
              ciphertext: '',
              iv: '',
              replyTo: null,
              decrypted: { type: 'text', text: '' },
            };
          }
          if (m.replyTo?.messageId === messageId) {
            return {
              ...m,
              replyTo: {
                ...m.replyTo,
                decryptedPreview: 'This message was deleted',
              },
            };
          }
          return m;
        })
      );
      setReplyTarget((prev) => (prev?._id === messageId ? null : prev));
      setEditingTarget((prev) => (prev?._id === messageId ? null : prev));
    };

    const handleUserTyping = ({ userId, userName }) => {
      if (userId === session.userId) return;
      setTypingUsers((prev) => {
        if (prev.some((u) => u.userId === userId)) return prev;
        return [...prev, { userId, userName }];
      });
    };

    const handleUserStoppedTyping = ({ userId }) => {
      setTypingUsers((prev) => prev.filter((u) => u.userId !== userId));
    };

    const handleMemberList = ({ members: nextMembers }) => {
      if (Array.isArray(nextMembers)) setMembers(nextMembers);
    };

    const handleUserOnline = ({ userId, userName, lastSeen }) => {
      setMembers((prev) =>
        prev.map((m) =>
          m.userId === userId ? { ...m, name: userName || m.name, online: true, lastSeen } : m
        )
      );
    };

    const handleUserOffline = ({ userId, lastSeen }) => {
      setTypingUsers((prev) => prev.filter((u) => u.userId !== userId));
      setMembers((prev) =>
        prev.map((m) => (m.userId === userId ? { ...m, online: false, lastSeen } : m))
      );
    };

    const handleSystemMessage = (note) => {
      if (!note?.text) return;
      setSystemNotes((prev) => [...prev, note]);
      if (isNearBottomRef.current) {
        setTimeout(() => scrollToBottom('smooth'), 40);
      }
    };

    const handleChatCleared = (data) => {
      setMessages([]);
      setSystemNotes([]);
      setReplyTarget(null);
      setEditingTarget(null);
      setUnreadCount(0);
      seenSentRef.current.clear();
      showToast(data?.message || 'Chat was cleared for everyone by the creator.', 'info');
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('joinSuccess', handleJoinSuccess);
    socket.on('joinError', handleJoinError);
    socket.on('roomDisbanded', handleRoomDisbanded);
    socket.on('chatCleared', handleChatCleared);
    socket.on('newMessage', handleNewMessage);
    socket.on('statusUpdate', handleStatusUpdate);
    socket.on('messageEdited', handleMessageEdited);
    socket.on('messageDeleted', handleMessageDeleted);
    socket.on('userTyping', handleUserTyping);
    socket.on('userStoppedTyping', handleUserStoppedTyping);
    socket.on('memberList', handleMemberList);
    socket.on('userOnline', handleUserOnline);
    socket.on('userOffline', handleUserOffline);
    socket.on('systemMessage', handleSystemMessage);

    if (socket.connected) {
      handleConnect();
    } else {
      socket.connect();
    }

    return () => {
      active = false;
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      if (isTypingRef.current) {
        socket.emit('typingStop');
        isTypingRef.current = false;
      }
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('joinSuccess', handleJoinSuccess);
      socket.off('joinError', handleJoinError);
      socket.off('roomDisbanded', handleRoomDisbanded);
      socket.off('chatCleared', handleChatCleared);
      socket.off('newMessage', handleNewMessage);
      socket.off('statusUpdate', handleStatusUpdate);
      socket.off('messageEdited', handleMessageEdited);
      socket.off('messageDeleted', handleMessageDeleted);
      socket.off('userTyping', handleUserTyping);
      socket.off('userStoppedTyping', handleUserStoppedTyping);
      socket.off('memberList', handleMemberList);
      socket.off('userOnline', handleUserOnline);
      socket.off('userOffline', handleUserOffline);
      socket.off('systemMessage', handleSystemMessage);
      socket.disconnect();
    };
  }, [
    validSession,
    roomId,
    session?.token,
    session?.pin,
    session?.salt,
    session?.userId,
    getRoomCryptoKey,
    decryptMessageObject,
    clearSession,
    navigate,
    showToast,
    scrollToBottom,
  ]);

  // Typing debounce logic (stops after 2s of inactivity)
  const stopTypingNow = useCallback(() => {
    if (typingTimerRef.current) {
      clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
    }
    if (isTypingRef.current) {
      socket.emit('typingStop');
      isTypingRef.current = false;
    }
  }, []);

  const handleDraftChange = (e) => {
    const val = e.target.value;
    setDraft(val);

    // Auto-resize textarea
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 128)}px`;
    }

    if (!val.trim()) {
      stopTypingNow();
      return;
    }

    if (!isTypingRef.current) {
      socket.emit('typingStart');
      isTypingRef.current = true;
    }

    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      if (isTypingRef.current) {
        socket.emit('typingStop');
        isTypingRef.current = false;
      }
    }, TYPING_STOP_DELAY_MS);
  };

  // Emit messageSeen once per visible incoming message
  const handleMessageVisible = useCallback(
    (messageId) => {
      if (seenSentRef.current.has(messageId)) return;
      const target = messages.find((m) => m._id === messageId);
      if (!target || target.deleted || target.senderId === session?.userId) return;
      if (target.seenBy?.includes(session?.userId)) {
        seenSentRef.current.add(messageId);
        return;
      }
      seenSentRef.current.add(messageId);
      socket.emit('messageSeen', { messageId });
    },
    [messages, session?.userId]
  );

  // Build encrypted replyTo metadata so even quoted text stays E2EE
  const buildEncryptedReply = async (key) => {
    if (!replyTarget) return null;
    const previewText =
      replyTarget.decrypted?.text?.slice(0, 120) ||
      (replyTarget.decrypted?.type === 'image' ? 'Photo' : '');
    const encryptedPreview = await encryptPayload(key, { type: 'text', text: previewText });
    return {
      messageId: replyTarget._id,
      senderName: replyTarget.senderName,
      ciphertext: encryptedPreview.ciphertext,
      iv: encryptedPreview.iv,
    };
  };

  // Start editing an own message (allowed within 1 minute of sending)
  const handleStartEdit = (msg) => {
    const elapsed = Date.now() - new Date(msg.createdAt).getTime();
    if (elapsed > 60 * 1000) {
      showToast('Messages can only be edited within 1 minute of sending.', 'error');
      return;
    }
    setReplyTarget(null);
    setEditingTarget(msg);
    setDraft(msg.decrypted?.text || '');
    setTimeout(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.style.height = 'auto';
        textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 128)}px`;
      }
    }, 30);
  };

  const handleCancelEdit = () => {
    setEditingTarget(null);
    setDraft('');
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
  };

  // Send encrypted text message OR submit edit for an existing message
  const handleSendText = async (e) => {
    if (e) e.preventDefault();
    const text = draft.trim();
    if (!text || sending || !cryptoKeyRef.current) return;

    setSending(true);
    stopTypingNow();

    try {
      const key = cryptoKeyRef.current;

      // Edit existing message (server verifies ownership + 1-minute window)
      if (editingTarget) {
        const existingContent = editingTarget.decrypted || { type: 'text' };
        const updatedPayload =
          existingContent.type === 'image' && existingContent.imageData
            ? {
                type: 'image',
                imageData: existingContent.imageData,
                imageName: existingContent.imageName,
                mimeType: existingContent.mimeType,
                text,
              }
            : { type: 'text', text };

        const { ciphertext, iv } = await encryptPayload(key, updatedPayload);
        socket.emit('editMessage', { messageId: editingTarget._id, ciphertext, iv }, (ack) => {
          setSending(false);
          if (ack && !ack.ok) {
            showToast(ack.error || 'Could not edit message.', 'error');
            return;
          }
          setEditingTarget(null);
          setDraft('');
          if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
            textareaRef.current.focus();
          }
          showToast('Message edited', 'success', 2000);
        });
        return;
      }

      const [{ ciphertext, iv }, replyTo] = await Promise.all([
        encryptPayload(key, { type: 'text', text }),
        buildEncryptedReply(key),
      ]);

      socket.emit('sendMessage', { ciphertext, iv, replyTo }, (ack) => {
        setSending(false);
        if (ack && !ack.ok) {
          showToast(ack.error || 'Failed to send message.', 'error');
          return;
        }
        setDraft('');
        setReplyTarget(null);
        if (textareaRef.current) {
          textareaRef.current.style.height = 'auto';
          textareaRef.current.focus();
        }
      });
    } catch {
      setSending(false);
      showToast('Encryption error while sending message.', 'error');
    }
  };

  // Send encrypted image message (max 2 MB)
  const handleImageSelected = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !cryptoKeyRef.current) return;

    try {
      const img = await readImageFile(file);
      setSending(true);
      stopTypingNow();

      const key = cryptoKeyRef.current;
      const [{ ciphertext, iv }, replyTo] = await Promise.all([
        encryptPayload(key, {
          type: 'image',
          imageData: img.dataUrl,
          imageName: img.name,
          mimeType: img.mimeType,
          text: draft.trim(),
        }),
        buildEncryptedReply(key),
      ]);

      socket.emit('sendMessage', { ciphertext, iv, replyTo }, (ack) => {
        setSending(false);
        if (ack && !ack.ok) {
          showToast(ack.error || 'Failed to send image.', 'error');
          return;
        }
        setDraft('');
        setReplyTarget(null);
        if (textareaRef.current) textareaRef.current.style.height = 'auto';
      });
    } catch (err) {
      setSending(false);
      showToast(err.message || 'Could not process image.', 'error');
    }
  };

  const handleTextareaKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendText();
    }
  };

  const handleEmojiSelect = (emoji) => {
    setDraft((prev) => `${prev}${emoji}`);
    setEmojiOpen(false);
    textareaRef.current?.focus();
  };

  // Copy PIN or shareable link (link alone never grants access!)
  const handleCopy = async (kind) => {
    const text =
      kind === 'pin'
        ? session.pin
        : `${window.location.origin}/room/${session.roomId}`;
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedField(kind);
      showToast(
        kind === 'pin'
          ? `PIN ${formatPin(session.pin)} copied`
          : 'Shareable link copied (PIN still required to join)',
        'success'
      );
      setTimeout(() => setCopiedField(null), 1800);
    } else {
      showToast('Could not copy to clipboard.', 'error');
    }
    setShareMenuOpen(false);
  };

  // Jump to quoted message
  const handleJumpToMessage = (messageId) => {
    const target = document.getElementById(`msg-${messageId}`);
    if (!target) {
      showToast('Original message is no longer visible.', 'info');
      return;
    }
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target.classList.add('ring-2', 'ring-blue-400/60', 'rounded-2xl');
    setTimeout(() => {
      target.classList.remove('ring-2', 'ring-blue-400/60', 'rounded-2xl');
    }, 1200);
  };

  // Confirmation handlers (delete message / clear chat / leave room)
  const executeConfirmAction = async () => {
    setConfirmLoading(true);
    try {
      if (confirmState.type === 'delete') {
        const { message, mode } = confirmState;
        await new Promise((resolve) => {
          socket.emit('deleteMessage', { messageId: message._id, mode }, (ack) => {
            if (ack && !ack.ok) {
              showToast(ack.error || 'Could not delete message.', 'error');
            }
            resolve();
          });
        });
      } else if (confirmState.type === 'clear') {
        const res = await fetch(`${SERVER_URL}/api/rooms/${roomId}/clear`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${session.token}` },
        });
        if (!res.ok) throw new Error('Failed to clear chat.');
        setMessages([]);
        setSystemNotes([]);
        setReplyTarget(null);
        setEditingTarget(null);
        setUnreadCount(0);
        seenSentRef.current.clear();
        showToast('Chat cleared for you.', 'success');
      } else if (confirmState.type === 'clearEveryone') {
        await new Promise((resolve) => {
          socket.emit('clearChatForEveryone', (ack) => {
            if (ack && !ack.ok) {
              showToast(ack.error || 'Only the creator can clear chat for everyone.', 'error');
            }
            resolve();
          });
        });
      } else if (confirmState.type === 'disband') {
        await new Promise((resolve) => {
          socket.emit('disbandRoom', async (ack) => {
            if (ack && !ack.ok) {
              showToast(ack.error || 'Only the creator can disband this room.', 'error');
              resolve();
              return;
            }
            await removeCreatorKey(session.pin);
            clearSession();
            showToast('Room disbanded and permanently deleted.', 'success');
            navigate('/', { replace: true });
            resolve();
          });
        });
      } else if (confirmState.type === 'leave') {
        stopTypingNow();
        socket.emit('leaveRoom');
        clearSession();
        navigate('/', { replace: true });
      }
    } catch (err) {
      showToast(err.message || 'Action failed.', 'error');
    } finally {
      setConfirmLoading(false);
      setConfirmState({ open: false, type: null, message: null, mode: null });
    }
  };

  // Merge messages and system notifications chronologically
  const timeline = useMemo(() => {
    const items = [
      ...messages.map((m) => ({
        kind: 'message',
        sortKey: new Date(m.createdAt).getTime(),
        id: m._id,
        data: m,
      })),
      ...systemNotes.map((s) => ({
        kind: 'system',
        sortKey: new Date(s.timestamp).getTime(),
        id: s.id,
        data: s,
      })),
    ];
    return items.sort((a, b) => a.sortKey - b.sortKey);
  }, [messages, systemNotes]);

  // Derived header status line (green for typing/online)
  const onlineCount = members.filter((m) => m.online).length;
  const headerStatus = useMemo(() => {
    if (connecting) return { text: 'Connecting...', active: false };
    if (typingUsers.length === 1) {
      return { text: `${typingUsers[0].userName} is typing...`, active: true };
    }
    if (typingUsers.length > 1) {
      return { text: `${typingUsers.length} people typing...`, active: true };
    }
    if (onlineCount > 1) {
      return { text: `${onlineCount} online`, active: true };
    }
    const lastOffline = members
      .filter((m) => m.userId !== session?.userId && !m.online)
      .sort((a, b) => new Date(b.lastSeen) - new Date(a.lastSeen))[0];
    if (lastOffline) {
      return { text: formatLastSeen(lastOffline.lastSeen), active: false };
    }
    return { text: 'Waiting for others...', active: true };
  }, [connecting, typingUsers, onlineCount, members, session?.userId]);

  if (!validSession) return null;

  const confirmDialogProps = (() => {
    if (confirmState.type === 'delete') {
      const everyone = confirmState.mode === 'everyone';
      return {
        title: everyone ? 'Delete for everyone?' : 'Delete for me?',
        description: everyone
          ? 'This will permanently wipe the encrypted message from the server and replace it with "This message was deleted" for everyone.'
          : 'This message will be hidden from your chat permanently, even after refreshing.',
        confirmLabel: everyone ? 'Delete for everyone' : 'Delete for me',
        destructive: true,
      };
    }
    if (confirmState.type === 'clear') {
      return {
        title: 'Clear all chat for me?',
        description:
          'This hides all current messages from your view only. Other members will still see their chat history.',
        confirmLabel: 'Clear for me',
        destructive: true,
      };
    }
    if (confirmState.type === 'clearEveryone') {
      return {
        title: 'Clear chat for everyone?',
        description:
          'Only you (the creator) can do this. All messages in this room will be permanently deleted from the server for everyone. The room itself will stay open.',
        confirmLabel: 'Delete for everyone',
        destructive: true,
      };
    }
    if (confirmState.type === 'disband') {
      return {
        title: 'Disband this room?',
        description:
          'Only you (the creator) can do this. Everyone will be disconnected and the room plus all messages will be permanently deleted.',
        confirmLabel: 'Disband room',
        destructive: true,
      };
    }
    if (confirmState.type === 'leave') {
      return {
        title: 'Leave this room?',
        description: isCreator
          ? 'Leaving keeps the room active so others can keep chatting. Use the red Disband button to delete it permanently.'
          : 'You will leave the chat, but the room stays active until the creator disbands it.',
        confirmLabel: 'Leave room',
        destructive: false,
      };
    }
    return { title: '', description: '' };
  })();

  return (
    <div className="relative h-[100dvh] flex flex-col overflow-hidden bg-slate-100/70 dark:bg-slate-950 transition-colors">
      {/* Subtle ambient background glow inside chat */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -top-24 right-0 w-64 h-64 sm:w-80 sm:h-80 rounded-full bg-blue-500/10 dark:bg-blue-500/12 blur-3xl" />
        <div className="absolute bottom-0 -left-20 w-64 h-64 sm:w-80 sm:h-80 rounded-full bg-indigo-500/10 dark:bg-indigo-500/12 blur-3xl" />
      </div>

      {/* Top Bar */}
      <header className="relative shrink-0 z-20 flex items-center justify-between gap-2 px-2.5 sm:px-4 pt-[env(safe-area-inset-top)] min-h-[4rem] bg-white/85 dark:bg-slate-900/85 backdrop-blur-xl border-b border-slate-200/80 dark:border-slate-800/90 shadow-sm shadow-slate-900/5 dark:shadow-black/20">
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setConfirmState({ open: true, type: 'leave', message: null, mode: null })}
            aria-label="Leave room"
            title="Leave room"
            className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition-all shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          {/* Room gradient avatar circle */}
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center text-sm font-bold shadow-md shadow-blue-600/20 shrink-0">
            {(roomName || 'R').charAt(0).toUpperCase()}
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-emerald-500 shrink-0" aria-label="End-to-end encrypted" />
              <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                {roomName}
              </h1>
              {isCreator && (
                <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/50 border border-blue-200/70 dark:border-blue-800/60 text-[10px] font-semibold text-blue-600 dark:text-blue-300 tabular-nums shrink-0">
                  PIN {formatPin(session.pin)}
                </span>
              )}
            </div>
            <p
              className={`text-xs truncate flex items-center gap-1 ${
                headerStatus.active
                  ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {headerStatus.active && !connecting && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
              )}
              <span className="truncate">{headerStatus.text}</span>
            </p>
          </div>
        </div>

        {/* Right actions */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {/* Online count badge -> opens member list */}
          <button
            type="button"
            onClick={() => setMemberListOpen(true)}
            aria-label={`${onlineCount} online members. View member list`}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors"
          >
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            <Users className="w-3.5 h-3.5" />
            <span className="tabular-nums">{onlineCount}</span>
          </button>

          {/* Desktop inline actions */}
          <div className="hidden sm:flex items-center gap-1">
            {/* Copy PIN / Link menu (Creator ONLY — other users never see the PIN) */}
            {isCreator && (
              <div className="relative" ref={shareMenuRef}>
                <button
                  type="button"
                  onClick={() => setShareMenuOpen((prev) => !prev)}
                  aria-label="Copy room PIN or link"
                  title="Share room"
                  className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  {copiedField ? (
                    <Check className="w-4 h-4 text-emerald-500" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>

                {shareMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-1.5 w-52 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl py-1 z-40 animate-fade-in"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => handleCopy('pin')}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <Copy className="w-4 h-4 text-slate-500" />
                      Copy PIN ({formatPin(session.pin)})
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => handleCopy('link')}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <Link2 className="w-4 h-4 text-slate-500" />
                      Copy invite link
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Clear chat (creator gets choice: for me vs for everyone) */}
            <button
              type="button"
              onClick={() =>
                isCreator
                  ? setClearChoiceOpen(true)
                  : setConfirmState({ open: true, type: 'clear', message: null, mode: null })
              }
              aria-label={isCreator ? 'Clear chat options' : 'Clear all chat for me'}
              title={isCreator ? 'Clear chat (me or everyone)' : 'Clear all chat'}
              className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Eraser className="w-4 h-4" />
            </button>

            {/* Disband room button (visible strictly to the room creator) */}
            {isCreator && (
              <button
                type="button"
                onClick={() => setConfirmState({ open: true, type: 'disband', message: null, mode: null })}
                aria-label="Disband room permanently"
                title="Disband room (Creator only)"
                className="p-2 rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
              >
                <ShieldOff className="w-4 h-4" />
              </button>
            )}

            {/* Theme toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>

          {/* Mobile compact overflow menu (keeps room name readable on 320px–390px screens) */}
          <div className="relative sm:hidden" ref={mobileMenuRef}>
            <button
              type="button"
              onClick={() => setShareMenuOpen((prev) => !prev)}
              aria-label="Room options"
              className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <MoreVertical className="w-5 h-5" />
            </button>

            {shareMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-1.5 w-56 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl py-1.5 z-40 animate-fade-in"
              >
                {isCreator && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => handleCopy('pin')}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <Copy className="w-4 h-4 text-slate-500" />
                      Copy PIN ({formatPin(session.pin)})
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => handleCopy('link')}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <Link2 className="w-4 h-4 text-slate-500" />
                      Copy invite link
                    </button>
                    <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                  </>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShareMenuOpen(false);
                    if (isCreator) {
                      setClearChoiceOpen(true);
                    } else {
                      setConfirmState({ open: true, type: 'clear', message: null, mode: null });
                    }
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <Eraser className="w-4 h-4 text-slate-500" />
                  {isCreator ? 'Clear chat' : 'Clear chat (for me)'}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    toggleTheme();
                    setShareMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  {isDark ? <Sun className="w-4 h-4 text-slate-500" /> : <Moon className="w-4 h-4 text-slate-500" />}
                  {isDark ? 'Light mode' : 'Dark mode'}
                </button>
                {isCreator && (
                  <>
                    <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShareMenuOpen(false);
                        setConfirmState({ open: true, type: 'disband', message: null, mode: null });
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                    >
                      <ShieldOff className="w-4 h-4" />
                      Disband room
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Message Stream */}
      <main className="relative flex-1 min-h-0 flex flex-col chat-wallpaper">
        <div
          ref={messagesContainerRef}
          onScroll={handleScroll}
          className="flex-1 overflow-y-auto chat-scroll px-3 sm:px-6 py-4 space-y-2.5 max-w-4xl w-full mx-auto"
        >
          {/* E2EE badge */}
          <div className="flex justify-center mb-3">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/80 dark:bg-slate-900/75 border border-slate-200/70 dark:border-slate-800/80 backdrop-blur text-[11px] text-slate-600 dark:text-slate-400 shadow-sm">
              <Lock className="w-3 h-3 text-emerald-500 shrink-0" />
              <span className="truncate">End-to-end encrypted with the room PIN</span>
            </span>
          </div>

          {loading ? (
            <div className="flex flex-col items-center justify-center py-20 gap-3 text-slate-400">
              <div className="w-8 h-8 rounded-full border-2 border-blue-500 border-t-transparent animate-spin" />
              <p className="text-sm font-medium">Unlocking encrypted messages...</p>
            </div>
          ) : timeline.length === 0 ? (
            /* Friendly frosted empty state */
            <div className="flex flex-col items-center justify-center py-10 sm:py-16 px-4 text-center animate-fade-in-up">
              <div className="w-full max-w-sm rounded-3xl bg-white/80 dark:bg-slate-900/75 backdrop-blur-xl border border-slate-200/80 dark:border-slate-800/80 shadow-xl shadow-slate-900/5 dark:shadow-black/30 p-6 sm:p-7 flex flex-col items-center">
                <div className="relative mb-4">
                  <div className="absolute inset-0 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 blur-md opacity-30" />
                  <div className="relative w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-lg shadow-blue-600/25">
                    <Lock className="w-6 h-6" />
                  </div>
                </div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  {roomName}
                </h2>
                {isCreator ? (
                  <>
                    <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-xs leading-relaxed">
                      Share this 6-digit PIN to invite someone into the room.
                    </p>

                    <div className="mt-5 px-5 py-3 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 shadow-inner w-full">
                      <p className="text-2xl sm:text-3xl font-extrabold tracking-[0.24em] text-slate-900 dark:text-white tabular-nums">
                        {formatPin(session.pin)}
                      </p>
                    </div>

                    <div className="mt-4 flex items-center gap-2 w-full">
                      <button
                        type="button"
                        onClick={() => handleCopy('pin')}
                        className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-xs font-semibold shadow-md shadow-blue-600/20 active:scale-[0.98] transition-all"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        Copy PIN
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopy('link')}
                        className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold active:scale-[0.98] transition-all"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        Copy link
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-xs leading-relaxed">
                    No messages yet. Say hello to start the encrypted conversation!
                  </p>
                )}
              </div>
            </div>
          ) : (
            timeline.map((item, idx) => {
              if (item.kind === 'system') {
                return (
                  <div key={item.id} className="flex justify-center py-1 animate-fade-in">
                    <span className="px-3 py-1 rounded-full bg-slate-200/70 dark:bg-slate-800/80 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      {item.data.text}
                    </span>
                  </div>
                );
              }

              const msg = item.data;
              const prevItem = timeline[idx - 1];
              const showSenderName =
                msg.senderId !== session.userId &&
                (!prevItem || prevItem.kind !== 'message' || prevItem.data.senderId !== msg.senderId);

              return (
                <MessageBubble
                  key={msg._id}
                  message={msg}
                  isMine={msg.senderId === session.userId}
                  showSenderName={showSenderName}
                  onReply={(m) => {
                    setEditingTarget(null);
                    setReplyTarget(m);
                    textareaRef.current?.focus();
                  }}
                  onEdit={handleStartEdit}
                  onDeleteRequest={(m, mode) =>
                    setConfirmState({ open: true, type: 'delete', message: m, mode })
                  }
                  onVisible={handleMessageVisible}
                  onJumpToMessage={handleJumpToMessage}
                  onPreviewImage={(src, name) => setLightboxImage({ src, name })}
                />
              );
            })
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Scroll to bottom floating button */}
        {showScrollBottom && (
          <button
            type="button"
            onClick={() => scrollToBottom('smooth')}
            aria-label="Scroll to latest message"
            className="absolute bottom-3 right-3 sm:right-5 z-20 flex items-center gap-1.5 px-3 py-2 rounded-full bg-white/90 dark:bg-slate-800/90 backdrop-blur-xl border border-slate-200/80 dark:border-slate-700 shadow-lg text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700 active:scale-95 transition-all animate-zoom-in"
          >
            {unreadCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-gradient-to-r from-blue-600 to-indigo-600 text-white text-[10px] font-bold tabular-nums animate-pulse">
                {unreadCount}
              </span>
            )}
            <ArrowDown className="w-4 h-4" />
          </button>
        )}

        {/* Typing indicator bar */}
        <TypingIndicator typingUsers={typingUsers} />
      </main>

      {/* Frosted Composer Footer */}
      <footer className="relative shrink-0 z-20 bg-white/90 dark:bg-slate-900/90 backdrop-blur-xl border-t border-slate-200/80 dark:border-slate-800/90 px-2.5 sm:px-4 pt-2 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
        {/* Emoji picker anchored cleanly above the footer (never trapped by backdrop-blur fixed bug) */}
        <EmojiPicker
          isOpen={emojiOpen}
          onClose={() => setEmojiOpen(false)}
          onSelect={handleEmojiSelect}
        />

        {/* Editing message banner */}
        {editingTarget && (
          <div className="mb-2 flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/40 border-l-2 border-blue-500 animate-fade-in">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                Editing message (allowed within 1 min)
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                {editingTarget.decrypted?.text ||
                  (editingTarget.decrypted?.type === 'image' ? 'Photo caption' : '')}
              </p>
            </div>
            <button
              type="button"
              onClick={handleCancelEdit}
              aria-label="Cancel editing"
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Quoted reply banner */}
        {!editingTarget && replyTarget && (
          <div className="mb-2 flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border-l-2 border-blue-500 animate-fade-in">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 truncate">
                Replying to {replyTarget.senderId === session.userId ? 'yourself' : replyTarget.senderName}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                {replyTarget.decrypted?.text ||
                  (replyTarget.decrypted?.type === 'image' ? 'Photo' : '')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setReplyTarget(null)}
              aria-label="Cancel reply"
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <form onSubmit={handleSendText} className="relative flex items-end gap-2 max-w-4xl mx-auto">
          {/* Sleek WhatsApp-style pill input wrapper */}
          <div className="flex-1 min-w-0 flex items-end gap-1 rounded-[24px] bg-slate-100/95 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 px-1.5 py-1 focus-within:bg-white dark:focus-within:bg-slate-800 focus-within:border-blue-500/60 focus-within:ring-2 focus-within:ring-blue-500/20 transition-all shadow-sm">
            {/* Emoji picker button */}
            <button
              type="button"
              data-emoji-toggle="true"
              onClick={() => setEmojiOpen((prev) => !prev)}
              aria-label="Toggle emoji picker"
              className={`shrink-0 w-9 h-9 flex items-center justify-center rounded-full active:scale-95 transition-all ${
                emojiOpen
                  ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                  : 'text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-700/70'
              }`}
            >
              <Smile className="w-5 h-5" />
            </button>

            {/* Auto-growing message input (16px on mobile prevents iOS Safari auto-zoom) */}
            <textarea
              ref={textareaRef}
              rows={1}
              value={draft}
              onChange={handleDraftChange}
              onKeyDown={handleTextareaKeyDown}
              onFocus={() => {
                setEmojiOpen(false);
                if (isNearBottomRef.current) {
                  setTimeout(() => scrollToBottom('smooth'), 180);
                }
              }}
              placeholder={
                editingTarget
                  ? isMobile
                    ? 'Edit message...'
                    : 'Update your message...'
                  : isMobile
                  ? 'Message...'
                  : 'Write an encrypted message...'
              }
              aria-label="Message input"
              className="flex-1 min-w-0 resize-none max-h-32 min-h-[36px] py-1.5 px-1 bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 placeholder:truncate text-base sm:text-sm leading-6 outline-none overflow-y-auto chat-scroll"
            />

            {/* Image upload button (hidden while editing an existing message) */}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/gif,image/webp"
              className="hidden"
              onChange={handleImageSelected}
            />
            {!editingTarget && (
              <button
                type="button"
                disabled={sending}
                onClick={() => fileInputRef.current?.click()}
                aria-label="Share image (max 2 MB)"
                title="Share image (max 2 MB)"
                className="shrink-0 w-9 h-9 flex items-center justify-center rounded-full text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-700/70 active:scale-95 transition-all disabled:opacity-50"
              >
                <ImageIcon className="w-5 h-5" />
              </button>
            )}
          </div>

          {/* Circular Send / Save edit button */}
          <button
            type="submit"
            disabled={!draft.trim() || sending}
            aria-label={editingTarget ? 'Save edited message' : 'Send message'}
            className="shrink-0 w-11 h-11 flex items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow-md shadow-blue-600/25 transition-all disabled:opacity-40 disabled:cursor-not-allowed disabled:shadow-none active:scale-95"
          >
            {editingTarget ? <Check className="w-5 h-5" /> : <Send className="w-5 h-5" />}
          </button>
        </form>
      </footer>

      {/* Member list drawer */}
      <MemberList
        isOpen={memberListOpen}
        onClose={() => setMemberListOpen(false)}
        members={members}
        currentUserId={session.userId}
        creatorId={creatorId || (isCreator ? session.userId : null)}
        maxUsers={session.maxUsers || Number(import.meta.env.VITE_MAX_ROOM_USERS) || 10}
      />

      {/* Creator-only Clear Chat choice sheet (for me vs for everyone) */}
      {clearChoiceOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-choice-title"
        >
          <div
            className="absolute inset-0 bg-slate-950/55 backdrop-blur-[2px] animate-fade-in"
            onClick={() => setClearChoiceOpen(false)}
          />
          <div className="relative z-10 w-full sm:max-w-sm rounded-t-[28px] sm:rounded-3xl bg-white dark:bg-slate-900 border-t sm:border border-slate-200 dark:border-slate-800 shadow-2xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] animate-slide-up">
            <div className="sm:hidden w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto mb-3" />
            <h3
              id="clear-choice-title"
              className="text-base font-bold text-slate-900 dark:text-slate-100"
            >
              Clear chat
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              As the room creator, you can hide chat for yourself or permanently wipe it for everyone.
            </p>
            <div className="mt-4 space-y-2">
              <button
                type="button"
                onClick={() => {
                  setClearChoiceOpen(false);
                  setConfirmState({ open: true, type: 'clear', message: null, mode: null });
                }}
                className="w-full min-h-[46px] px-4 py-2.5 rounded-xl text-sm font-medium text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
              >
                Clear for me only
              </button>
              <button
                type="button"
                onClick={() => {
                  setClearChoiceOpen(false);
                  setConfirmState({ open: true, type: 'clearEveryone', message: null, mode: null });
                }}
                className="w-full min-h-[46px] px-4 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 shadow-md shadow-rose-600/20 transition-all"
              >
                Clear for everyone
              </button>
              <button
                type="button"
                onClick={() => setClearChoiceOpen(false)}
                className="w-full min-h-[42px] px-4 py-2 rounded-xl text-sm font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation dialog */}
      <ConfirmDialog
        isOpen={confirmState.open}
        title={confirmDialogProps.title}
        description={confirmDialogProps.description}
        confirmLabel={confirmDialogProps.confirmLabel}
        destructive={confirmDialogProps.destructive}
        loading={confirmLoading}
        onConfirm={executeConfirmAction}
        onCancel={() => !confirmLoading && setConfirmState({ open: false, type: null, message: null, mode: null })}
      />

      {/* Image preview lightbox */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/92 backdrop-blur-sm p-4 animate-fade-in"
          role="dialog"
          aria-modal="true"
          aria-label="Image preview"
          onClick={() => setLightboxImage(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxImage(null)}
            aria-label="Close image preview"
            className="absolute top-[max(1rem,env(safe-area-inset-top))] right-4 p-2.5 rounded-full bg-white/15 hover:bg-white/25 text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxImage.src}
            alt={lightboxImage.name || 'Preview'}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[86dvh] max-w-[94vw] rounded-2xl object-contain shadow-2xl animate-zoom-in"
          />
        </div>
      )}
    </div>
  );
}
