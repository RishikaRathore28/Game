/* =========================================
   JUST SAYING! - Shared Frontend API & Socket Helper
   Works both when served from the backend and from Vercel.
   ========================================= */
(function (global) {
    const SESSION_KEY = 'justSayingSession';

    function normalizeBackendUrl(value) {
        const url = new URL(String(value), global.location.href);
        if (url.protocol === 'http:' && url.hostname.endsWith('.vercel.app')) {
            url.protocol = 'https:';
        }
        return url.href.replace(/\/$/, '');
    }

    function resolveBackendUrl() {
        if (global.JUST_SAYING_API_URL) {
            return normalizeBackendUrl(global.JUST_SAYING_API_URL);
        }
        const { protocol, origin, port } = global.location;
        // When served directly by the Node/Express backend (default port 3000 or non-dev server)
        if ((protocol === 'http:' || protocol === 'https:') && origin && port !== '5500' && port !== '5501') {
            return normalizeBackendUrl(origin);
        }
        return 'http://localhost:3000';
    }

    const BACKEND_URL = resolveBackendUrl();

    function getSession() {
        try {
            const raw = global.sessionStorage.getItem(SESSION_KEY);
            return raw ? JSON.parse(raw) : null;
        } catch (_err) {
            return null;
        }
    }

    function saveSession(data) {
        const next = { ...(getSession() || {}), ...data };
        global.sessionStorage.setItem(SESSION_KEY, JSON.stringify(next));
        return next;
    }

    function clearSession() {
        global.sessionStorage.removeItem(SESSION_KEY);
    }

    function getRoomCodeFromUrl() {
        const params = new URLSearchParams(global.location.search);
        const code = params.get('roomCode');
        return code ? code.trim().toUpperCase() : null;
    }

    function escapeHTML(value) {
        return String(value ?? '').replace(/[&<>\"']/g, (char) => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '\"': '&quot;',
            "'": '&#039;',
        })[char]);
    }

    async function apiFetch(path, options = {}) {
        const url = path.startsWith('http') ? path : BACKEND_URL + path;
        const headers = {
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
            ...(options.headers || {}),
        };

        let response;
        try {
            response = await fetch(url, {
                ...options,
                headers,
            });
        } catch (_err) {
            throw new Error(
                `Cannot reach backend server at ${BACKEND_URL}. Start it in a terminal with \"cd Backend; npm.cmd start\" and open http://localhost:3000.`
            );
        }

        let data = {};
        try {
            data = await response.json();
        } catch (_err) {
            data = {};
        }

        if (!response.ok) {
            const error = new Error(data.error || `Request failed (${response.status})`);
            error.status = response.status;
            error.data = data;
            throw error;
        }

        return data;
    }

    let ioLoadPromise = null;
    function loadSocketIO() {
        if (typeof global.io === 'function') {
            return Promise.resolve(global.io);
        }
        if (ioLoadPromise) return ioLoadPromise;

        ioLoadPromise = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = `${BACKEND_URL}/api/socket.io/socket.io.js`;
            script.async = true;
            script.onload = () => {
                if (typeof global.io === 'function') {
                    resolve(global.io);
                } else {
                    reject(new Error('Socket.IO client loaded but io() is unavailable.'));
                }
            };
            script.onerror = () => {
                ioLoadPromise = null;
                reject(new Error('Could not load the Socket.IO client from the backend. Check the connection and reload the page.'));
            };
            document.head.appendChild(script);
        });

        return ioLoadPromise;
    }

    async function connectSocket() {
        const ioClient = await loadSocketIO();
        return ioClient(BACKEND_URL, {
            path: '/api/socket.io',
            transports: ['websocket'],
            reconnection: true,
        });
    }

    function emitAck(socket, event, payload) {
        return new Promise((resolve) => {
            if (payload === undefined) {
                socket.emit(event, (res) => resolve(res || { ok: false, error: 'No response from server.' }));
            } else {
                socket.emit(event, payload, (res) => resolve(res || { ok: false, error: 'No response from server.' }));
            }
        });
    }

    global.JSApp = {
        BACKEND_URL,
        getSession,
        saveSession,
        clearSession,
        getRoomCodeFromUrl,
        escapeHTML,
        apiFetch,
        loadSocketIO,
        connectSocket,
        emitAck,
    };
})(window);
