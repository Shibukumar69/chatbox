import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import Home from './pages/Home';
import ChatRoom from './pages/ChatRoom';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { ChatProvider } from './context/ChatContext';

/**
 * Shared invite link handler (e.g. /room/482913).
 * Never lets anyone in directly — redirects to Home with the Join box highlighted.
 */
function SharedRoomRedirect() {
  return <Navigate to="/" replace state={{ highlightJoin: true }} />;
}

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <ChatProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/room/:pinCode" element={<SharedRoomRedirect />} />
              <Route path="/chat/:roomId" element={<ChatRoom />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </ChatProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
