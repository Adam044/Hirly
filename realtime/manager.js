const { installLiveAccess, refreshAdmin } = require('./adminAccess');
const socketIo = require('socket.io');
const logger = require('../utils/logger');
const axios = require('axios');

const os = require('os');

let io;
let dbPool;
let statsCache = { data: null, lastUpdate: 0 };
const CACHE_TTL = 60000; // Increased to 60s for "Fast AF" efficiency

const activeVisitors = new Map(); // visitorId -> visitorData
const socketToVisitor = new Map(); // socket.id -> visitorId

/**
 * Gets real-time server health metrics
 */
const getServerHealth = () => {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const memUsage = ((usedMem / totalMem) * 100).toFixed(1);
    
    // CPU load (1 min average)
    const load = os.loadavg()[0].toFixed(2);
    
    return {
        memUsage,
        cpuLoad: load,
        uptime: Math.floor(os.uptime() / 3600) // hours
    };
};

/**
 * Maps raw referrers to friendly names
 */
const getFriendlySource = (referrer) => {
    if (!referrer || referrer === 'Direct') return 'Direct';
    
    const r = referrer.toLowerCase();
    
    // Social
    if (r.includes('instagram.com')) return 'Instagram';
    if (r.includes('facebook.com') || r.includes('fb.me')) return 'Facebook';
    if (r.includes('t.co') || r.includes('twitter.com') || r.includes('x.com')) return 'Twitter / X';
    if (r.includes('linkedin.com')) return 'LinkedIn';
    if (r.includes('whatsapp.com')) return 'WhatsApp';
    if (r.includes('tiktok.com')) return 'TikTok';
    
    // Search
    if (r.includes('google.com')) return 'Google Search';
    if (r.includes('bing.com')) return 'Bing';
    if (r.includes('yahoo.com')) return 'Yahoo';
    
    // Email Apps
    if (r.includes('com.google.android.gm') || r.includes('mail.google.com')) return 'Gmail';
    if (r.includes('outlook.live.com') || r.includes('outlook.office.com')) return 'Outlook';
    
    // Mobile Apps (common patterns)
    if (r.startsWith('android-app://')) {
        const pkg = r.split('://')[1];
        if (pkg.includes('whatsapp')) return 'WhatsApp';
        if (pkg.includes('instagram')) return 'Instagram';
        if (pkg.includes('facebook')) return 'Facebook';
        if (pkg.includes('linkedin')) return 'LinkedIn';
        if (pkg.includes('messenger')) return 'Messenger';
        return 'Android App';
    }

    // Internal (don't show Hirly as a source if it's within the same domain)
    if (r.includes('hirly.net')) return 'Internal';

    // Extract domain as fallback
    try {
        const url = new URL(referrer);
        return url.hostname.replace('www.', '');
    } catch (e) {
        return 'Other';
    }
};

/**
 * Gets visit statistics from the database with per-period conversion rates
 */
const getVisitStats = async () => {
    if (!dbPool) return null;
    
    // Efficiency: Return cached stats if they are still fresh
    const now = Date.now();
    if (statsCache.data && (now - statsCache.lastUpdate < CACHE_TTL)) {
        return { ...statsCache.data, health: getServerHealth() };
    }

    try {
        const client = await dbPool.connect();
        try {
            const [counts, deviceDistribution, topReferrers, hourlyHistory] = await Promise.all([
                client.query(`
                    WITH visits AS (
                        SELECT min(created_at) AS start_at,
                          count(DISTINCT visitor_id) AS total_v,
                          count(DISTINCT visitor_id) FILTER (WHERE created_at > now()-interval '1 day') AS daily_v,
                          count(DISTINCT visitor_id) FILTER (WHERE created_at > now()-interval '7 days') AS weekly_v,
                          count(DISTINCT visitor_id) FILTER (WHERE created_at > now()-interval '5 minutes') AS active_v
                        FROM visitor_logs
                    )
                    SELECT visits.*, signups.* FROM visits CROSS JOIN LATERAL (
                        SELECT count(*) FILTER (WHERE created_at >= visits.start_at) AS total_u,
                          count(*) FILTER (WHERE created_at > now()-interval '1 day') AS daily_u,
                          count(*) FILTER (WHERE created_at > now()-interval '7 days') AS weekly_u
                        FROM users
                    ) signups
                `),
                // New: Distribution of devices in the last 7 days
                client.query("SELECT device_type, COUNT(*) FROM (SELECT DISTINCT ON (visitor_id) visitor_id, device_type FROM visitor_logs WHERE created_at > NOW() - INTERVAL '7 days' ORDER BY visitor_id, created_at DESC) sub GROUP BY device_type"),
                // New: Top referrers in the last 7 days
                client.query("SELECT referrer, COUNT(*) FROM (SELECT DISTINCT ON (visitor_id) visitor_id, referrer FROM visitor_logs WHERE created_at > NOW() - INTERVAL '7 days' ORDER BY visitor_id, created_at DESC) sub GROUP BY referrer ORDER BY count DESC LIMIT 5"),
                // New: Hourly traffic history for the last 24 hours
                client.query(`
                    SELECT 
                        TO_CHAR(hour, 'HH24:00') as label,
                        COUNT(DISTINCT visitor_id) as count
                    FROM 
                        generate_series(
                            date_trunc('hour', NOW()) - interval '23 hours',
                            date_trunc('hour', NOW()),
                            interval '1 hour'
                        ) AS hour
                    LEFT JOIN visitor_logs ON created_at >= hour AND created_at < hour + interval '1 hour'
                    GROUP BY hour
                    ORDER BY hour ASC
                `),
            ]);

            const row = counts.rows[0];
            const totalV = Number(row.total_v), dailyV = Number(row.daily_v), weeklyV = Number(row.weekly_v);
            const totalU = Number(row.total_u), dailyU = Number(row.daily_u), weeklyU = Number(row.weekly_u);

            // Helper to calculate rate safely
            const calcRate = (u, v) => {
                if (v === 0) return "0";
                const rate = (u / v) * 100;
                return Math.min(rate, 100).toFixed(1);
            };

            const stats = {
                total: totalV,
                daily: dailyV,
                weekly: weeklyV,
                fiveMin: Number(row.active_v),
                counts: {
                    total: totalU,
                    daily: dailyU,
                    weekly: weeklyU
                },
                rates: {
                    total: calcRate(totalU, totalV),
                    daily: calcRate(dailyU, dailyV),
                    weekly: calcRate(weeklyU, weeklyV)
                },
                history: hourlyHistory.rows.map(row => ({
                    label: row.label,
                    count: parseInt(row.count) || 0
                })),
                devices: deviceDistribution.rows.reduce((acc, row) => {
                    acc[row.device_type || 'Unknown'] = parseInt(row.count);
                    return acc;
                }, {}),
                referrers: topReferrers.rows
                    .map(row => ({
                        source: getFriendlySource(row.referrer),
                        count: parseInt(row.count)
                    }))
                    .filter(ref => ref.source !== 'Internal') // Don't show internal navigation as a traffic source
                    .reduce((acc, current) => {
                        // Merge duplicates after friendly mapping (e.g. l.instagram.com and instagram.com both become Instagram)
                        const existing = acc.find(item => item.source === current.source);
                        if (existing) {
                            existing.count += current.count;
                        } else {
                            acc.push(current);
                        }
                        return acc;
                    }, [])
                    .sort((a, b) => b.count - a.count)
                    .slice(0, 5), // Keep top 5 after merging
                health: getServerHealth()
            };

            // Update cache
            statsCache = { data: stats, lastUpdate: now };
            return stats;
        } finally {
            client.release();
        }
    } catch (err) {
        logger.error(`Error fetching visit stats: ${err.message}`);
        return { ...statsCache.data, health: getServerHealth() }; 
    }
};

/**
 * Initializes Socket.io for real-time tracking
 */
const initRealtime = (server, pool, sessions) => {
    dbPool = pool;
    io = socketIo(server, { maxHttpBufferSize: 16384 });
    installLiveAccess(io, sessions);

    io.on('connection', (socket) => {
        // --- Admin Handlers ---
        socket.on('join-admin-live-view', async () => {
            if (!await refreshAdmin(socket) || !socket.connected) return;
            await socket.join('admin-live-view');
            const stats = await getVisitStats();
            socket.emit('initial-state', {
                visitorsCount: activeVisitors.size,
                visitors: Array.from(activeVisitors.values(), ({ sockets, ...visitor }) => visitor),
                stats: stats
            });
        });

        // --- Visitor Handlers ---
        socket.on('visitor-presence', async (data) => {
            if (typeof data?.visitorId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(data.visitorId)) return;
            if (typeof data.page !== 'string' || !data.page.startsWith('/')) return;
            const visitorId = data.visitorId;
            if (socketToVisitor.has(socket.id) && socketToVisitor.get(socket.id) !== visitorId) return;
            data.page = data.page.split(/[?#]/)[0].slice(0,250);
            data.userAgent = String(socket.handshake.headers['user-agent'] || '').slice(0,500);
            data.userName = typeof data.userName === 'string' ? data.userName.slice(0,120) : null;
            data.referrer = typeof data.referrer === 'string' ? data.referrer.slice(0,250) : '';
            const ip = (socket.handshake.headers['x-forwarded-for'] || socket.handshake.address).split(',').at(-1).trim();
            
            socketToVisitor.set(socket.id, visitorId);

            // Parse device type from user agent
            const ua = (data.userAgent || '').toLowerCase();
            const deviceType = /mobile|android|iphone|ipad|phone/i.test(ua) ? 'Mobile' : 'Desktop';
            const cleanReferrer = (data.referrer || 'Direct').split('?')[0]; // Strip query params for cleaner stats

            // Log visit to DB
            if (dbPool) {
                dbPool.query(
                    'INSERT INTO visitor_logs (visitor_id, ip_address, user_agent, page_path, referrer, device_type) VALUES ($1, $2, $3, $4, $5, $6)',
                    [visitorId, ip, data.userAgent, data.page, cleanReferrer, deviceType]
                ).catch(err => logger.error(`Failed to log visitor: ${err.message}`));
            }

            // If new device or session
            if (!activeVisitors.has(visitorId)) {
                let location = { city: 'Unknown', country: 'Unknown' };
                
                const isLocal = ip === '::1' || ip === '127.0.0.1' || ip === '::ffff:127.0.0.1';
                
                if (process.env.IP_API_PRO_KEY && !isLocal && require('node:net').isIP(ip)) {
                    try {
                        const geoRes = await axios.get(`https://pro.ip-api.com/json/${ip}?fields=status,city,country,lat,lon`, { params: { key: process.env.IP_API_PRO_KEY }, timeout: 2500 });
                        if (geoRes.data.status === 'success') {
                            location = {
                                city: geoRes.data.city,
                                country: geoRes.data.country,
                                lat: geoRes.data.lat,
                                lon: geoRes.data.lon
                            };
                        }
                    } catch (geoErr) {
                        logger.error(`GeoIP lookup failed: ${geoErr.message}`);
                    }
                }
                if (!socket.connected) return;

                const visitorData = {
                    id: visitorId,
                    userId: data.userId || null,
                    userName: data.userName || null,
                    ip: ip,
                    page: data.page,
                    location: location,
                    firstSeen: Date.now(), // Tracking session start
                    lastSeen: Date.now(),
                    pagesViewed: 1, // Tracking journey depth
                    userAgent: data.userAgent,
                    referrer: cleanReferrer,
                    sockets: new Set([socket.id])
                };

                activeVisitors.set(visitorId, visitorData);
                broadcastUpdate('new-visitor', { ...visitorData, sockets: undefined });
            } else {
                // Already exists, just add this socket to their set
                const visitor = activeVisitors.get(visitorId);
                visitor.sockets.add(socket.id);
                
                // Update identity if they just logged in
                if (data.userId) {
                    visitor.userId = data.userId;
                    visitor.userName = data.userName;
                }
                
                // If page changed, increment journey depth
                if (visitor.page !== data.page) {
                    visitor.pagesViewed++;
                }
                
                visitor.page = data.page;
                visitor.lastSeen = Date.now();
                broadcastUpdate('visitor-update', { ...visitor, sockets: undefined });
            }
        });

        socket.on('disconnect', () => {
            const visitorId = socketToVisitor.get(socket.id);
            if (visitorId && activeVisitors.has(visitorId)) {
                const visitor = activeVisitors.get(visitorId);
                visitor.sockets.delete(socket.id);
                
                // If NO more sockets (tabs) are open for this visitorId, they left
                if (visitor.sockets.size === 0) {
                    activeVisitors.delete(visitorId);
                    broadcastUpdate('visitor-left', { visitorId, totalActive: activeVisitors.size });
                }
                socketToVisitor.delete(socket.id);
            }
        });
    });

    // Periodic full state sync for admins (every 10s for more "live" feel)
    setInterval(async () => {
        const viewers = io?.sockets.adapter.rooms.get('admin-live-view');
        if (viewers?.size) {
            await Promise.all([...viewers].map(async id => {
                const socket = io.sockets.sockets.get(id);
                if (socket && !await refreshAdmin(socket)) socket.disconnect(true);
            }));
            if (!viewers.size) return;
            const cleanVisitors = Array.from(activeVisitors.values()).map(v => {
                const { sockets, ...rest } = v;
                return rest;
            });
            const stats = await getVisitStats();
            io.to('admin-live-view').emit('initial-state', {
                visitorsCount: activeVisitors.size,
                visitors: cleanVisitors,
                stats: stats
            });
        }
    }, 10000).unref();

    logger.info('Real-time Live View initialized');

    // --- Production Maintenance Tasks ---
    
    // Prune old visitor logs every 24 hours to keep the database lean
    // We keep 30 days of data for weekly/monthly trend analysis
    setInterval(async () => {
        if (!dbPool) return;
        try {
            const client = await dbPool.connect();
            try {
                const pruneRes = await client.query("DELETE FROM visitor_logs WHERE created_at < NOW() - INTERVAL '30 days'");
                if (pruneRes.rowCount > 0) {
                    logger.info(`Pruned ${pruneRes.rowCount} old visitor logs for efficiency.`);
                }
            } finally {
                client.release();
            }
        } catch (err) {
            logger.error(`Database pruning failed: ${err.message}`);
        }
    }, 24 * 60 * 60 * 1000).unref(); // Once a day
    return io;
};

/**
 * Middleware to track visitors - NO LONGER USED for counting, 
 * but kept for backward compatibility if needed for logs.
 */
const trackVisitor = async (req, res, next) => {
    next();
};

/**
 * Broadcasts events to the admin room
 */
const broadcastUpdate = (event, data) => {
    if (io) {
        io.to('admin-live-view').emit(event, {
            ...data,
            totalActive: activeVisitors.size
        });
    }
};

/**
 * Log specific events (e.g., signup, job post) to the live feed
 */
const logLiveEvent = (type, message, metadata = {}) => {
    if (io) {
        io.to('admin-live-view').emit('live-event', {
            type,
            message,
            metadata,
            timestamp: new Date()
        });
    }
};

module.exports = {
    initRealtime,
    trackVisitor,
    logLiveEvent
};
