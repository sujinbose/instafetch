const express = require('express');
const cors    = require('cors');
const axios   = require('axios');
const path    = require('path');

const app  = express();
const PORT = process.env.PORT || 8080;

app.use(cors());
app.use(express.json());

// Serve static files, disable all caching so browser always loads fresh JS/CSS
app.use(express.static(path.join(__dirname), {
    etag: false,
    lastModified: false,
    setHeaders(res) {
        res.setHeader('Cache-Control', 'no-store');
    },
}));

// ── RapidAPI (posts/reels only) ───────────────────────────────────────────────
const RAPID_KEY  = '9c735c51cbmsh0b6414d1495a6cbp1d3b55jsn284746052281';
const RAPID_HOST = 'instagram-downloader-v2-scraper-reels-igtv-posts-stories.p.rapidapi.com';

// ── Build Instagram auth headers with a session cookie ────────────────────────
// Instagram's API needs sessionid + csrftoken cookies.
// We parse both from the full cookie string the user can paste,
// or fall back to just sessionid if that's all they have.
function igHeaders(cookieString) {
    const headers = {
        'User-Agent'      : 'Mozilla/5.0 (Linux; Android 12; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/112.0.0.0 Mobile Safari/537.36',
        'Accept'          : 'application/json, text/plain, */*',
        'Accept-Language' : 'en-US,en;q=0.9',
        'Referer'         : 'https://www.instagram.com/',
        'x-ig-app-id'    : '936619743392459',
        'X-Requested-With': 'XMLHttpRequest',
    };
    if (cookieString) {
        // Accept either raw sessionid value or full Cookie: string
        const isFullCookieStr = cookieString.includes('=') && (cookieString.includes(';') || cookieString.includes('sessionid'));
        if (isFullCookieStr) {
            headers['Cookie'] = cookieString;
            // Extract csrftoken from full cookie string and set header
            const csrf = cookieString.match(/csrftoken=([^;]+)/);
            if (csrf) headers['X-CSRFToken'] = csrf[1];
        } else {
            // Bare sessionid value — wrap it
            headers['Cookie'] = `sessionid=${cookieString}; csrftoken=missing`;
        }
    }
    return headers;
}

// ── Make an Instagram API GET request (no redirects — they mean auth failure) ──
async function igGet(url, cookieString, extraConfig = {}) {
    try {
        return await axios.get(url, {
            headers     : igHeaders(cookieString),
            timeout     : 15000,
            maxRedirects: 0,          // Instagram redirects to login = bad session
            ...extraConfig,
        });
    } catch (err) {
        // axios throws on redirect when maxRedirects=0
        const s = err.response?.status;
        if (s === 301 || s === 302 || s === 303) {
            const authErr = new Error('Session cookie is invalid or expired. Instagram redirected to login.');
            authErr.isAuthError = true;
            throw authErr;
        }
        throw err;
    }
}

// ── Detect URL type ───────────────────────────────────────────────────────────
function detectType(url) {
    try {
        const p = new URL(url).pathname;
        if (/^\/stories\/highlights\//.test(p)) return 'highlight';
        if (/^\/stories\//.test(p))             return 'story';
        if (/^\/(p|reel|reels|tv)\//.test(p))  return 'post';
        return 'profile';
    } catch { return 'unknown'; }
}

// ── Extract username from a story URL ─────────────────────────────────────────
function usernameFromStoryUrl(url) {
    // instagram.com/stories/USERNAME/...
    const m = new URL(url).pathname.match(/^\/stories\/([^/]+)/);
    return m ? m[1] : null;
}

// ── Extract highlight ID ──────────────────────────────────────────────────────
function highlightIdFromUrl(url) {
    const m = new URL(url).pathname.match(/\/highlights\/(\d+)/);
    return m ? m[1] : null;
}

// ── Normalize a raw IG story item ─────────────────────────────────────────────
function normalizeItem(item, idx) {
    const isVideo  = !!(item.video_versions?.length);
    const mediaUrl = isVideo
        ? item.video_versions[0].url
        : (item.image_versions2?.candidates?.[0]?.url || '');
    const thumbUrl = item.image_versions2?.candidates?.[0]?.url || '';
    return { id: String(idx), originalUrl: mediaUrl, isVideo, thumbUrl };
}

// ── GET /api/media ────────────────────────────────────────────────────────────
app.get('/api/media', async (req, res) => {
    const { url, session } = req.query;
    if (!url) return res.status(400).json({ error: 'Missing url parameter' });

    const type = detectType(url);
    console.log(`[/api/media] type=${type}  url=${url}  hasSession=${!!session}`);

    if (type === 'profile' || type === 'unknown') {
        return res.status(400).json({ error: 'Please paste a direct story, highlight, post, or reel URL — not a profile page.' });
    }

    // ── Stories ───────────────────────────────────────────────────────────────
    if (type === 'story') {
        const username = usernameFromStoryUrl(url);
        if (!username) return res.status(400).json({ error: 'Could not parse username from story URL.' });

        if (!session) {
            return res.status(401).json({
                error: 'Session cookie required to download stories.',
                needsSession: true,
            });
        }

        try {
            // Step 1: get user ID
            const profile = await igGet(
                `https://www.instagram.com/api/v1/users/web_profile_info/?username=${username}`,
                session
            );
            const user   = profile.data?.data?.user;
            if (!user) return res.status(404).json({ error: `User @${username} not found or is private.` });

            const userId = user.id;
            const author = user.username;

            // Step 2: fetch stories
            const storiesRes = await igGet(
                `https://www.instagram.com/api/v1/feed/reels_media/?reel_ids=${userId}`,
                session
            );
            const reelData  = storiesRes.data?.reels_media?.[0] || storiesRes.data?.reels?.[userId];
            const rawItems  = reelData?.items || [];

            if (!rawItems.length) {
                return res.status(404).json({ error: `@${username} has no active stories right now, or they are private.` });
            }

            const items = rawItems.map(normalizeItem).filter(i => i.originalUrl);
            return res.json({ author, items, type: 'story' });

        } catch (err) {
            const s = err.response?.status;
            console.error('[stories] err', s, err.message);
            if (err.isAuthError || s === 401 || s === 403)
                return res.status(401).json({ error: 'Session cookie is invalid or expired. Please get a fresh one from your browser.', needsSession: true });
            return res.status(s || 500).json({ error: `Instagram API error: ${err.message}` });
        }
    }

    // ── Highlights ─────────────────────────────────────────────────────────────
    if (type === 'highlight') {
        const hlId = highlightIdFromUrl(url);
        if (!hlId) return res.status(400).json({ error: 'Could not parse highlight ID from URL.' });

        if (!session) {
            return res.status(401).json({ error: 'Session cookie required to download highlights.', needsSession: true });
        }

        try {
            const reelId   = `highlight:${hlId}`;
            const mediaRes = await igGet(
                `https://www.instagram.com/api/v1/feed/reels_media/?reel_ids=${encodeURIComponent(reelId)}`,
                session
            );

            const reelKey  = Object.keys(mediaRes.data?.reels || {})[0];
            const reelData = mediaRes.data?.reels_media?.[0] || mediaRes.data?.reels?.[reelKey];
            const rawItems = reelData?.items || [];
            const author   = reelData?.user?.username || 'instagram_user';
            const title    = reelData?.title || 'Highlight';

            if (!rawItems.length) return res.status(404).json({ error: 'No media found in this highlight.' });

            const items = rawItems.map(normalizeItem).filter(i => i.originalUrl);
            return res.json({ author, title, items, type: 'highlight' });

        } catch (err) {
            const s = err.response?.status;
            console.error('[highlight] err', s, err.message);
            if (err.isAuthError || s === 401 || s === 403)
                return res.status(401).json({ error: 'Session cookie is invalid or expired. Please get a fresh one.', needsSession: true });
            return res.status(s || 500).json({ error: `Failed to fetch highlight: ${err.message}` });
        }
    }

    // ── Posts & Reels (via RapidAPI — no session needed) ──────────────────────
    try {
        const apiRes = await axios.get(`https://${RAPID_HOST}/get-post`, {
            params : { url },
            headers: { 'x-rapidapi-host': RAPID_HOST, 'x-rapidapi-key': RAPID_KEY },
            timeout: 25000,
        });
        const data = apiRes.data;
        console.log('[RapidAPI] keys:', Object.keys(data || {}));

        let rawItems = [];
        if (Array.isArray(data?.media)  && data.media.length)  rawItems = data.media;
        else if (Array.isArray(data?.items) && data.items.length) rawItems = data.items;
        else if (Array.isArray(data) && data.length)               rawItems = data;
        else if (data?.url)                                         rawItems = [data];

        const author = data?.owner?.username || data?.author || data?.user?.username || 'instagram_user';
        const items  = rawItems.map((item, id) => ({
            id       : String(id),
            originalUrl: item.url || item.video_url || item.display_url || '',
            isVideo  : item.is_video === true || item.media_type === 2,
            thumbUrl : item.display_url || item.thumbnail_url || item.url || '',
        })).filter(i => i.originalUrl && !/profile_pic/i.test(i.originalUrl));

        if (!items.length) return res.status(404).json({ error: 'No media found. Make sure the post URL is correct and the account is public.' });
        return res.json({ author, items, type: 'post' });

    } catch (err) {
        const s   = err.response?.status;
        const msg = err.response?.data?.message || err.message;
        console.error('[RapidAPI] err', s, msg);
        if (s === 400) return res.status(404).json({ error: 'Post not found. Check the URL and make sure the account is public.' });
        if (s === 429) return res.status(429).json({ error: 'Rate limit reached. Wait a moment and try again.' });
        return res.status(500).json({ error: `API error (${s}): ${msg}` });
    }
});

// ── GET /api/highlights-list — list all highlight albums for a username ────────
app.get('/api/highlights-list', async (req, res) => {
    let { username, session } = req.query;
    if (!username) return res.status(400).json({ error: 'Missing username' });
    if (!session)  return res.status(401).json({ error: 'Session cookie required.', needsSession: true });

    username = username.replace(/^@/, '').trim();
    try {
        // Get user ID
        const profile = await igGet(
            `https://www.instagram.com/api/v1/users/web_profile_info/?username=${username}`,
            session
        );
        const user = profile.data?.data?.user;
        if (!user) return res.status(404).json({ error: `User @${username} not found.` });

        // Get highlights tray
        const trayRes = await igGet(
            `https://www.instagram.com/api/v1/highlights/${user.id}/highlights_tray/`,
            session
        );
        const tray = trayRes.data?.tray || [];
        if (!tray.length) return res.status(404).json({ error: `@${username} has no highlights.` });

        const highlights = tray.map(h => ({
            id      : h.id,                          // "highlight:17848948374305412"
            rawId   : h.id.replace('highlight:', ''), // just the number
            title   : h.title,
            count   : h.media_count || 0,
            coverUrl: h.cover_media?.cropped_image_versions?.[0]?.url
                   || h.cover_media_cropped_thumbnail?.url || '',
        }));

        return res.json({ author: user.username, highlights });
    } catch (err) {
        const s = err.response?.status;
        console.error('[highlights-list] err', s, err.message);
        if (err.isAuthError || s === 401 || s === 403) return res.status(401).json({ error: 'Session cookie invalid or expired.', needsSession: true });
        return res.status(s || 500).json({ error: `Failed to fetch highlights: ${err.message}` });
    }
});

// ── GET /proxy-media ──────────────────────────────────────────────────────────
app.get('/proxy-media', async (req, res) => {
    const { url } = req.query;
    if (!url) return res.status(400).send('Missing url');
    try {
        const r = await axios({
            method      : 'get',
            url,
            responseType: 'stream',
            timeout     : 30000,
            headers     : {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                'Accept'    : 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
                'Referer'   : 'https://www.instagram.com/',
            },
        });
        res.setHeader('Content-Type', r.headers['content-type'] || 'application/octet-stream');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('Access-Control-Allow-Origin', '*');
        r.data.pipe(res);
    } catch (err) {
        console.error('[proxy-media]', err.message);
        res.status(500).send('Proxy error: ' + err.message);
    }
});

if (process.env.NODE_ENV !== 'production' || !process.env.VERCEL) {
    app.listen(PORT, () => console.log(`✅ InstaFetch running at http://localhost:${PORT}`));
}

// Export for Vercel Serverless
module.exports = app;
