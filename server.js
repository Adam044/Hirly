require('dotenv').config();

const { createClient } = require('@supabase/supabase-js');
const express = require('express');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);
const cookieParser = require('cookie-parser');
const { Pool } = require('pg');
const path = require('path');
const multer = require('multer');
const nodemailer = require('nodemailer');
const cron = require('node-cron');
const crypto = require('crypto');
const winston = require('winston'); // Import winston for logging
const fs = require('fs'); // Keep fs for routes
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { body, validationResult, param, query } = require('express-validator');
const morgan = require('morgan');
const helmet = require('helmet');
const compression = require('compression');
const logger = require('./utils/logger');
const { initRealtime, trackVisitor, logLiveEvent } = require('./realtime/manager');
const errorHandler = require('./middleware/errorHandler');
const localSessionCookie = require('./middleware/localSessionCookie');

// Log server start with current settings
logger.info(`Hirly server is starting in ${process.env.NODE_ENV || 'development'} mode`);
logger.info(`Log level set to: ${logger.level}`);

const app = express();
const PORT = process.env.PORT || 8080;

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: {
        autoRefreshToken: false,
        persistSession: false
    }
});

// Standard Supabase client for non-admin auth operations
const supabase = createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: {
        autoRefreshToken: false,
        persistSession: false
    }
});


if (process.env.NODE_ENV === 'production') {
    app.set('trust proxy', 1);
}

// Professional Security Headers
app.use(helmet({
    contentSecurityPolicy: false, // Custom enforced policy below.
    crossOriginEmbedderPolicy: false,
}));

app.use((req, res, next) => {
    const protocol = req.protocol === 'https' ? 'wss' : 'ws';
    const host = req.get('host');
    const wsOrigin = `${protocol}://${host}`;

    const cspPolicy = [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' cdn.tailwindcss.com cdnjs.cloudflare.com cdn.jsdelivr.net www.googletagmanager.com unpkg.com",
        "style-src 'self' 'unsafe-inline' cdnjs.cloudflare.com fonts.googleapis.com cdn.tailwindcss.com unpkg.com",
        "img-src 'self' data: blob: ecxvfjceuynwtpjvmxpw.supabase.co www.jobs.ps www.googletagmanager.com *.basemaps.cartocdn.com placehold.co images.pexels.com www.google.com *.gstatic.com icons.duckduckgo.com *.google-analytics.com ui-avatars.com *.ui-avatars.com",
        "font-src 'self' fonts.gstatic.com cdnjs.cloudflare.com data:",
        "connect-src 'self' www.googletagmanager.com *.google-analytics.com cdn.jsdelivr.net cdnjs.cloudflare.com ui-avatars.com " + wsOrigin,
        "frame-src 'none'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'"
    ].join('; ');

    res.setHeader('Content-Security-Policy', cspPolicy);
    next();
});

// "Fast AF" Compression
app.use(compression());

const {
    sendVerificationEmail,
    sendContactFormEmail,
    sendPasswordResetEmail,
    sendPasswordResetConfirmationEmail,
    sendAccountActivationEmail,
    sendEmployerLeadOTPEmail,
    sendApplicationAcceptedEmail,
    sendApplicationRejectedEmail,
    sendApplicationInterviewScheduledEmail,
    sendJobOfferEmail,
    sendManualJobAlerts,
    sendEmailCampaign,
    sendEmailCampaignTest,
    sendEmailCampaignWithProgress,
    sendIdVerificationReminder,
    sendEmailVerificationReminder,
    sendGeneralWelcomeEmail,
    sendAdminVerificationEmail,
    generateEmailHtmlWrapper,
    sendUserToProfessionalEmail,
    sendEmail
} = require('./utils/emailService');

// Import performance monitoring
const PerformanceMonitor = require('./utils/monitoring');
const performanceMonitor = new PerformanceMonitor();
const { supportsWebP, getCacheDuration } = require('./utils/fileOptimization');

// Import Supabase Storage utilities
const {
    uploadProfilePicture,
    uploadCV,
    uploadCompanyLogo,
    uploadServiceImage,
    uploadJobImage,
    uploadIDDocument,
    deleteFile,
    getOptimizedImageUrl,
    extractFilePathFromUrl,
    validateFile
} = require('./utils/supabaseStorage');

const { resetSequence, initializeDatabaseSchema, cleanupLegacyEducationColumns } = require('./database/schema');
const JobAggregationService = require('./services/jobAggregationService');
const AIEvaluationService = require('./services/aiEvaluationService');
const EmployerOutreachService = require('./services/employerOutreachService');

const pool = new Pool({
    ...require('./config/postgres')(),
    max: Math.max(1, Number.parseInt(process.env.PG_POOL_MAX,10) || 30),
    idleTimeoutMillis: 10000, // Faster reclamation
    connectionTimeoutMillis: 15000, // More forgiving handshake
    maxUses: 7500
});



const operations = require('./services/operations');
app.use((req,res,next) => {
    res.once('finish', () => {
        if (res.statusCode >= 500) void operations.record('http', true);
    });
    next();
});
const setReady = require('./middleware/readiness')(app, pool);

// Only static asset directories bypass the session and visitor middleware.
require('./middleware/publicStyles')(app);
const publicAssets = express.static(path.join(__dirname,'public'), {
    maxAge: '1h', index: false, redirect: false
});
app.use((req, res, next) => {
    if ((/^\/(assets|styling|language|js|fonts|images)\//.test(req.path) || ['/auth.js','/components.js','/script.js'].includes(req.path)) &&
        /\.(css|js|woff2?|png|svg|webp|jpe?g|ico)$/i.test(req.path)) return publicAssets(req,res,next);
    next();
});

async function initializeDatabase() {
    await pool.query('SELECT 1');
    await initializeDatabaseSchema(pool);
    if (process.env.REPAIR_SEQUENCES_ON_START === 'true') await resetSequence(pool);
    await populateSlugs();
    await populateEmailPreferences();
    logger.info('Database initialization completed successfully');
}

function slugify(text) {
    if (!text) return '';
    return text
        .toString()
        .toLowerCase()
        .trim()
        .replace(/\s+/g, '-')     // Replace spaces with -
        .replace(/[^\w\u0621-\u064A-]+/g, '') // Remove all non-word chars (allow Arabic characters)
        .replace(/--+/g, '-')     // Replace multiple - with single -
        .replace(/^-+/, '')       // Trim - from start of text
        .replace(/-+$/, '');      // Trim - from end of text
}

async function populateSlugs() {
    let client;
    try {
        client = await pool.connect();
        // Fixed ambiguous id by using u.id
        const usersWithoutSlugs = await client.query('SELECT u.id, u.first_name, u.last_name, e.company_name, u.user_type FROM users u LEFT JOIN employers e ON u.id = e.user_id WHERE u.slug IS NULL');

        for (const user of usersWithoutSlugs.rows) {
            let baseName = '';
            if (user.user_type === 'employer' && user.company_name) {
                baseName = user.company_name;
            } else {
                baseName = `${user.first_name} ${user.last_name}`;
            }

            let baseSlug = slugify(baseName);
            if (!baseSlug) baseSlug = 'user';

            // To make it look "nice and personally done", we'll try the name first, 
            // and if it exists, we'll append the ID which is cleaner than a counter
            let finalSlug = baseSlug;

            const check = await client.query('SELECT id FROM users WHERE slug = $1 AND id != $2', [finalSlug, user.id]);
            if (check.rows.length > 0) {
                finalSlug = `${baseSlug}-${user.id}`;
            }

            await client.query('UPDATE users SET slug = $1 WHERE id = $2', [finalSlug, user.id]);
            logger.info(`Populated slug for user ${user.id}: ${finalSlug}`);
        }
    } catch (error) {
        logger.error('Error populating slugs:', error);
    } finally {
        if (client) client.release();
    }
}

async function migrateEducationData() {
    let client;
    try {
        client = await pool.connect();
        
        const existingCount = await client.query('SELECT COUNT(*) FROM education');
        if (parseInt(existingCount.rows[0].count) > 0) {
            logger.info('Education data already exists in new table. Skipping migration.');
            return;
        }

        logger.info('Starting education data migration...');
        
        // 1. Check if legacy columns exist before querying
        const checkCols = await client.query(`
            SELECT column_name 
            FROM information_schema.columns 
            WHERE table_name='professionals' 
            AND column_name IN ('education_history', 'university', 'degree', 'degree_field', 'student_type', 'school_grade', 'university_year', 'study_status')
        `);

        if (checkCols.rowCount === 0) {
            logger.info('Legacy education columns not found. Migration may have already completed or columns were dropped.');
            return;
        }

        const cols = checkCols.rows.map(r => r.column_name);
        const hasHistory = cols.includes('education_history');
        const hasUni = cols.includes('university');
        const hasDegree = cols.includes('degree');
        const hasStudentType = cols.includes('student_type');

        // Build a dynamic query based on existing columns
        const selectFields = ['user_id'];
        if (hasHistory) selectFields.push('education_history');
        if (hasUni) selectFields.push('university');
        if (hasDegree) selectFields.push('degree');
        if (cols.includes('degree_field')) selectFields.push('degree_field');
        if (cols.includes('university_year')) selectFields.push('university_year');
        if (hasStudentType) selectFields.push('student_type');
        if (cols.includes('school_grade')) selectFields.push('school_grade');
        if (cols.includes('study_status')) selectFields.push('study_status');

        const result = await client.query(`SELECT ${selectFields.join(', ')} FROM professionals`);
        
        let migratedCount = 0;
        for (const row of result.rows) {
            const userId = row.user_id;
            const entries = [];

            // A. Process JSONB history if exists
            if (hasHistory && row.education_history) {
                let history = row.education_history;
                if (typeof history === 'string') {
                    try { history = JSON.parse(history); } catch (e) { history = []; }
                }
                if (Array.isArray(history)) {
                    history.forEach(item => {
                        entries.push({
                            type: (item.type || 'university').toLowerCase(),
                            institution_name: item.organization || item.university || 'Unknown',
                            institution_id: item.orgId || null,
                            title: item.title || item.degree || 'Unknown',
                            field_of_study: item.field || item.degree_field || null,
                            end_date: item.date || item.graduation_year || null,
                            credential_url: item.link || null,
                            is_current: false
                        });
                    });
                }
            }

            // B. Process flat fields if they have data and aren't redundant
            if (hasStudentType && row.student_type === 'University' && (row.university || row.degree)) {
                entries.push({
                    type: 'university',
                    institution_name: row.university || 'Unknown University',
                    title: row.degree || 'Student',
                    field_of_study: row.degree_field || null,
                    grade_score: row.university_year ? `${row.university_year} Year` : null,
                    is_current: row.study_status !== 'Graduated',
                    description: 'Migrated from profile status'
                });
            } else if (hasStudentType && row.student_type === 'School' && row.school_grade) {
                entries.push({
                    type: 'school',
                    institution_name: row.university || 'My School',
                    title: `${row.school_grade} Grade`,
                    is_current: true,
                    description: 'Migrated from school status'
                });
            }

            // C. Insert all unique entries
            for (const entry of entries) {
                const validTypes = ['university', 'school', 'certificate', 'course'];
                const finalType = validTypes.includes(entry.type) ? entry.type : 'university';

                await client.query(`
                    INSERT INTO education (
                        user_id, type, institution_name, institution_id, title, 
                        field_of_study, end_date, credential_url, is_current, grade_score, description
                    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
                `, [
                    userId, finalType, entry.institution_name, entry.institution_id, 
                    entry.title, entry.field_of_study, entry.end_date, 
                    entry.credential_url, entry.is_current || false, 
                    entry.grade_score || null, entry.description || null
                ]);
                migratedCount++;
            }
        }
        
        logger.info(`Successfully migrated ${migratedCount} education entries to the new table.`);
    } catch (error) {
        logger.error('Error migrating education data:', error);
    } finally {
        if (client) client.release();
    }
}

async function populateEmailPreferences() {
    let client;
    try {
        client = await pool.connect();
        logger.info('Seeding default email preferences for all users...');
        
        // Insert default preferences for all users who don't have them yet
        const result = await client.query(`
            INSERT INTO email_preferences (user_id, notifications_enabled, notification_frequency)
            SELECT id, true, 'daily'
            FROM users
            ON CONFLICT (user_id) DO NOTHING
            RETURNING user_id
        `);
        
        if (result.rowCount > 0) {
            logger.info(`Seeded default email preferences for ${result.rowCount} new users.`);
        } else {
            logger.info('All users already have email preferences set.');
        }
    } catch (error) {
        logger.error('Error seeding email preferences:', error);
    } finally {
        if (client) client.release();
    }
}

// Remove the old synchronous database connection code
// pool.connect((err, client, release) => { ... });


// --- Core Middleware Stack (Ordered for Security & Reliability) ---
app.use((req,res,next) => {
    const start = performance.now();
    res.once('finish', () => {
        const elapsed = Math.round(performance.now() - start);
        if (elapsed >= 2000 || res.statusCode >= 500) {
            // Report route templates only, never request bodies, query strings or IDs.
            logger.warn('Slow or failed response', {
                method: req.method, route: req.route?.path || 'unmatched',
                status: res.statusCode, elapsedMs: elapsed, poolWaiters: pool.waitingCount
            });
        }
    });
    next();
});
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Helper to determine if we are in a production/secure environment
const isProduction = process.env.NODE_ENV === 'production';

// Initialize Session BEFORE CSRF and Static Assets that need SEO/Auth
const sessions = session({
    store: new pgSession({
        pool,
        tableName: 'user_sessions',
        createTableIfMissing: true
    }),
    secret: process.env.SESSION_SECRET || (() => {
        if (isProduction) {
            throw new Error('FATAL: SESSION_SECRET is not set in production!');
        }
        return 'a_very_strong_default_secret_for_dev';
    })(),
    resave: false, 
    saveUninitialized: false,
    rolling: true, 
    proxy: true, 
    cookie: {
        secure: isProduction, // Use secure cookies in production (HTTPS)
        httpOnly: true,
        sameSite: 'lax', // 'lax' is safer and works for same-domain requests
        maxAge: 30 * 24 * 60 * 60 * 1000, 
        path: '/'
    }
});
app.use(sessions);

// --- CSRF Protection Implementation ---
app.use(localSessionCookie);
const setCsrfCookie = (req, res) => {
    if (!req.session.csrfToken) return;
    const useSecure = req.session.cookie.secure;
    
    res.cookie('XSRF-TOKEN', req.session.csrfToken, {
        secure: useSecure,
        sameSite: 'lax',
        httpOnly: false,
        path: '/'
    });
};

const csrfProtection = (req, res, next) => {
    const safeMethods = ['GET', 'HEAD', 'OPTIONS'];

    // 1. Generate CSRF token if missing for safe methods
    if (safeMethods.includes(req.method) && !req.session.csrfToken) {
        req.session.csrfToken = crypto.randomBytes(32).toString('hex');
        // Force save to ensure the token is persisted immediately before proceeding
        return req.session.save((err) => {
            if (err) {
                logger.error('Error saving session after CSRF generation:', err);
                return res.status(503).json({ success: false, error: 'Unable to initialize your session. Please try again.' });
            }
            
            // Set cookie and proceed
            setCsrfCookie(req, res);
            next();
        });
    }

    // 2. Always set the cookie if token exists, ensuring it's available to client
    if (req.session.csrfToken) {
        setCsrfCookie(req, res);
    }

    // 3. Skip validation for safe methods
    if (safeMethods.includes(req.method)) {
        return next();
    }

    // 4. Validate token for state-changing methods
    const clientToken = req.headers['x-xsrf-token'] || req.headers['x-csrf-token'];
    
    // Exception for specific admin actions or logout if needed
    // Use req.path instead of originalUrl to avoid query string issues, and normalize trailing slashes
    const cleanPath = req.path.replace(/\/$/, '');
    const isSpecialAction =
                            (cleanPath === '/api/logout') ||
                            (cleanPath === '/api/auth/logout');

    if (!isSpecialAction && (!clientToken || !req.session.csrfToken || clientToken !== req.session.csrfToken)) {
        logger.warn('CSRF validation failed', {
            method: req.method,
            path: cleanPath,
            url: req.originalUrl,
            isSpecialAction,
            clientTokenPresent: !!clientToken,
            sessionTokenPresent: !!req.session.csrfToken,
            tokenMatch: clientToken === req.session.csrfToken,
            ip: req.ip
        });
        
        return res.status(403).json({ 
            success: false, 
            error: 'Invalid or missing CSRF token. Please refresh the page.' 
        });
    }

    next();
};

app.use(csrfProtection);
app.use(trackVisitor);

// Morgan middleware for logging HTTP requests
const morganFormat = ':method :url :status :res[content-length] - :response-time ms';
app.use(morgan(morganFormat, {
    stream: {
        write: (message) => logger.http(message.trim()),
    },
    skip: (req, res) => {
        const staticExtensions = ['.css', '.js', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico', '.woff', '.woff2', '.ttf', '.otf'];
        const urlPath = req.url.split('?')[0].toLowerCase();
        const isStatic = staticExtensions.some(ext => urlPath.endsWith(ext));
        const isStaticDir = urlPath.startsWith('/styling/') ||
            urlPath.startsWith('/js/') ||
            urlPath.startsWith('/css/') ||
            urlPath.startsWith('/images/') ||
            urlPath.startsWith('/uploads/') ||
            urlPath.startsWith('/components/') ||
            urlPath.startsWith('/language/');

        const shouldSkip = isStatic || isStaticDir;
        if (shouldSkip && process.env.DEBUG === 'true') {
            logger.debug(`Skipping log for static asset: ${req.url}`);
        }
        return shouldSkip;
    }
}));

app.use(express.static(path.join(__dirname, 'public'), {
    setHeaders: (res, path) => {
        if (path.endsWith('.js')) {
            res.setHeader('Content-Type', 'application/javascript');
        }
        if (path.endsWith('.css')) {
            res.setHeader('Content-Type', 'text/css');
        }
    }
}));
app.use('/public', express.static(path.join(__dirname, 'public')));

// Explicitly serve favicon
app.get('/favicon.ico', (req, res) => {
    res.sendFile(path.join(__dirname, 'favicon.ico'));
});

// Rate limiting for authentication endpoints
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 100, // Limit each IP to 100 requests per windowMs for auth endpoints
    message: {
        error: 'Too many authentication attempts, please try again later.',
        retryAfter: '15 minutes'
    },
    standardHeaders: true,
    legacyHeaders: false,
    // Skip successful requests
    skipSuccessfulRequests: true
});

// Rate limiting for password reset endpoints
const passwordResetLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 10, // Limit each IP to 10 password reset actions per 15 minutes
    message: {
        error: 'Too many password reset attempts. Try again in 15 minutes.',
        retryAfter: '15 minutes'
    },
    standardHeaders: true,
    legacyHeaders: false
});

// Rate limiting for resend verification code
const resendVerificationLimiter = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 hour
    max: 3, // Limit each IP to 3 resend verification requests per hour
    message: {
        error: 'Too many resend verification attempts, please try again later.',
        retryAfter: '1 hour'
    },
    standardHeaders: true,
    legacyHeaders: false
});

// General API rate limiting
const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 500, // Limit each IP to 500 requests per windowMs
    message: {
        error: 'Too many requests, please try again later.',
        retryAfter: '15 minutes'
    },
    standardHeaders: true,
    legacyHeaders: false
});

// Apply general rate limiting to all API routes
app.use('/api', apiLimiter);
app.use(require('./middleware/directAccess').refreshGrants(pool));

// Validation middleware
const handleValidationErrors = (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        logger.warn('Validation failed', {
            errors: errors.array(),
            path: req.path,
            method: req.method
        });
        return res.status(400).json({
            success: false,
            message: 'Validation failed',
            errors: errors.array()
        });
    }
    next();
};

// Common validation rules
const emailValidation = body('email')
    .isEmail()
    .withMessage('Please provide a valid email address');

const passwordValidation = body('password')
    .isLength({ min: 8 })
    .withMessage('Password must be at least 8 characters long')
    .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/)
    .withMessage('Password must contain at least one lowercase letter, one uppercase letter, and one number');

// Validation for newPassword field used in reset-password flow
const newPasswordValidation = body('newPassword')
    .isLength({ min: 8 })
    .withMessage('Password must be at least 8 characters long')
    .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/)
    .withMessage('Password must contain at least one lowercase letter, one uppercase letter, and one number');

const nameValidation = body('name')
    .trim()
    .isLength({ min: 2, max: 50 })
    .withMessage('Name must be between 2 and 50 characters')
    .matches(/^[a-zA-Z\s]+$/)
    .withMessage('Name can only contain letters and spaces');

const phoneValidation = body('phone')
    .optional()
    .matches(/^[\+]?[1-9][\d]{0,15}$/)
    .withMessage('Please provide a valid phone number');

const textValidation = (field, minLength = 1, maxLength = 1000) =>
    body(field)
        .trim()
        .isLength({ min: minLength, max: maxLength })
        .withMessage(`${field} must be between ${minLength} and ${maxLength} characters`)
        .escape(); // Prevent XSS

app.use((req, res, next) => {
    if (req.path.endsWith('/') && req.path.length > 1 && req.path.startsWith('/api')) {
        const newPath = req.path.slice(0, -1);
        req.url = newPath + req.url.substring(req.path.length);
        logger.debug(`Rewriting URL: ${req.path} -> ${req.url}`);
    }
    next();
});

// Remove dangerous root static middleware and redundant views static middleware
// app.use(express.static(path.join(__dirname))); 
// app.use(express.static(path.join(__dirname, 'views')));

app.set('views', path.join(__dirname, 'views'));

app.get('/components/:componentName.html', (req, res) => {
    const componentPath = path.join(__dirname, 'views', 'components', `${req.params.componentName}.html`);
    if (!fs.existsSync(componentPath)) {
        return res.status(404).send(`Component ${req.params.componentName} not found`);
    }
    res.sendFile(componentPath);
});

app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
        res.header('Access-Control-Allow-Origin', origin);
    }
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization, X-XSRF-TOKEN');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS, PATCH');
    res.header('Access-Control-Allow-Credentials', 'true');
    if (req.method === 'OPTIONS') {
        return res.sendStatus(200);
    }
    next();
});

const updateUserSession = async (req, userId) => {
    const client = await pool.connect();
    try {
        const userResult = await client.query('SELECT user_type FROM users WHERE id = $1', [userId]);
        const user = userResult.rows[0];

        if (user) {
            req.session.userType = user.user_type === 'freelancer' ? 'professional' : user.user_type;
        }

        return new Promise((resolve, reject) => {
            req.session.save((err) => {
                if (err) {
                    logger.error('Error saving session after DB update:', err);
                    reject(err);
                } else {
                    logger.debug(`Session for user ${userId} successfully updated.`);
                    resolve();
                }
            });
        });
    } catch (error) {
        logger.error('Error updating user session:', error);
        throw error;
    } finally {
        if (client) client.release();
    }
};



const memoryStorage = multer.memoryStorage();
const upload = multer({ limits: { fields: 200, parts: 200, fieldSize: 1024 * 1024 } });
const uploadProfileFiles = multer({
    storage: memoryStorage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (file.fieldname === 'profilePic') {
            const allowedTypes = /jpeg|jpg|png|gif/;
            const mimetype = allowedTypes.test(file.mimetype);
            const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
            if (mimetype && extname) return cb(null, true);
            cb(new Error('Only JPG, PNG, and GIF image files are allowed for profile pictures.'));
        } else if (file.fieldname === 'cv') {
            const allowedTypes = /pdf|doc|docx/;
            const mimetype = allowedTypes.test(file.mimetype);
            const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
            if (mimetype && extname) return cb(null, true);
            cb(new Error('Only PDF, DOC, and DOCX files are allowed for CVs.'));
        } else {
            cb(null, true);
        }
    }
}).fields([
    { name: 'profilePic', maxCount: 1 },
    { name: 'cv', maxCount: 1 }
]);

const uploadServiceImageMiddleware = multer({
    storage: memoryStorage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const allowedTypes = /jpeg|jpg|png|gif/;
        const mimetype = allowedTypes.test(file.mimetype);
        const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        if (mimetype && extname) return cb(null, true);
        cb(new Error('Only JPG, PNG, and GIF image files are allowed for service images.'));
    }
}).single('serviceImage');

const uploadLogo = multer({
    storage: memoryStorage,
    limits: { fileSize: 2 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const allowedTypes = /jpeg|jpg|png|gif|svg/;
        const mimetype = allowedTypes.test(file.mimetype);
        const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        if (mimetype && extname) return cb(null, true);
        cb(new Error('Only JPG, PNG, GIF, and SVG image files are allowed for logos'));
    }
}).single('file');

const uploadAdminLogo = multer({
    storage: memoryStorage,
    limits: { fileSize: 2 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const allowedTypes = /jpeg|jpg|png|gif|svg/;
        const mimetype = allowedTypes.test(file.mimetype);
        const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        if (mimetype && extname) return cb(null, true);
        cb(new Error('Only JPG, PNG, GIF, and SVG image files are allowed for logos'));
    }
}).fields([{ name: 'logo', maxCount: 1 }, { name: 'company_logo', maxCount: 1 }]);

const uploadJobImageMiddleware = multer({
    storage: memoryStorage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const allowedTypes = /jpeg|jpg|png|gif/;
        const mimetype = allowedTypes.test(file.mimetype);
        const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        if (mimetype && extname) return cb(null, true);
        cb(new Error('Only JPG, PNG, and GIF image files are allowed for job images'));
    }
}).single('job_image');


// Add in-memory cache for frequently accessed files
const fileCache = new Map();
const CACHE_MAX_SIZE = 1000; // Maximum number of files to cache
const CACHE_MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB max file size to cache

// Cache cleanup function
function cleanupCache() {
    if (fileCache.size > CACHE_MAX_SIZE) {
        const oldestKey = fileCache.keys().next().value;
        fileCache.delete(oldestKey);
    }
}

// Rate limiter for file downloads to prevent excessive egress
const fileDownloadLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 100, // Limit each IP to 100 file downloads per windowMs
    message: {
        error: 'Too many file download requests, please try again later.',
        retryAfter: '15 minutes'
    },
    standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
    legacyHeaders: false, // Disable the `X-RateLimit-*` headers
    keyGenerator: (req) => {
        // Normalize IP for IPv6 users to prevent bypass; include user ID if available
        const ipKey = ipKeyGenerator(req.ip);
        return req.session?.user?.id ? `${ipKey}-${req.session.user.id}` : ipKey;
    }
});

// Supabase Storage file handling functions
async function storeFileInSupabase(userId, fileType, file) {
    try {
        let uploadResult;

        switch (fileType) {
            case 'profile_picture':
                uploadResult = await uploadProfilePicture(file.buffer, file.originalname, file.mimetype, userId);
                break;
            case 'cv':
                uploadResult = await uploadCV(file.buffer, file.originalname, file.mimetype, userId);
                break;
            case 'company_logo':
                uploadResult = await uploadCompanyLogo(file.buffer, file.originalname, file.mimetype, userId);
                break;
            case 'service_image':
                uploadResult = await uploadServiceImage(file.buffer, file.originalname, file.mimetype, userId);
                break;
            case 'job_image':
                uploadResult = await uploadJobImage(file.buffer, file.originalname, file.mimetype, userId);
                break;
            case 'id_verification':
                uploadResult = await uploadIDDocument(file.buffer, file.originalname, file.mimetype, userId);
                break;
            default:
                throw new Error(`Unsupported file type: ${fileType}`);
        }

        return uploadResult.publicUrl;
    } catch (error) {
        logger.error('Error uploading file to Supabase:', error);
        throw error;
    }
}

const { generateJobSlug } = require('./utils/seoHelper');
const { generateJobsRss } = require('./utils/rssHelper');

// Sitemap generation utility
async function generateSitemap(pool) {
    let client;
    try {
        client = await pool.connect();
        const siteUrl = require('./services/publicSite').publicOrigin();
        
        // Static pages
        const staticPages = [
            '', '/jobs', '/talent', '/about', '/contact', '/employers', 
            '/for-individuals', '/for-companies', '/for-professionals', '/pilot', '/services'
        ];

        // Fetch dynamic jobs with company names for slug generation
        const jobsResult = await client.query(`
            SELECT 
                j.id, 
                j.title, 
                j.updated_at,
                COALESCE(j.external_company_name, e.company_name, 'Company') as company_name
            FROM jobs j
            LEFT JOIN employers e ON j.employer_id = e.user_id
            WHERE j.status = 'open' 
            AND (j.deadline IS NULL OR j.deadline >= CURRENT_DATE)
        `);
        
        // Fetch dynamic companies
        const companiesResult = await client.query(`
            SELECT u.slug, u.updated_at 
            FROM users u
            JOIN employers e ON u.id = e.user_id
            WHERE u.slug IS NOT NULL
        `);

        // Fetch dynamic talent profiles (professionals)
        const talentsResult = await client.query(`
            SELECT u.id, u.first_name, u.last_name, u.updated_at 
            FROM users u
            WHERE u.user_type IN ('professional', 'freelancer')
            AND u.id_verified = true
        `);

        let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
        xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';

        // Add static pages
        staticPages.forEach(page => {
            xml += '  <url>\n';
            xml += `    <loc>${siteUrl}${page}</loc>\n`;
            xml += '    <changefreq>daily</changefreq>\n';
            xml += '    <priority>1.0</priority>\n';
            xml += '  </url>\n';
        });

        // Add jobs with SEO-friendly slugs
        jobsResult.rows.forEach(job => {
            const slug = generateJobSlug(job);
            xml += '  <url>\n';
            xml += `    <loc>${siteUrl}/jobs/${job.id}/${slug}</loc>\n`;
            xml += `    <lastmod>${new Date(job.updated_at || Date.now()).toISOString()}</lastmod>\n`;
            xml += '    <changefreq>weekly</changefreq>\n';
            xml += '    <priority>0.9</priority>\n';
            xml += '  </url>\n';
        });

        // Add companies
        companiesResult.rows.forEach(company => {
            xml += '  <url>\n';
            xml += `    <loc>${siteUrl}/${company.slug}</loc>\n`;
            xml += `    <lastmod>${new Date(company.updated_at || Date.now()).toISOString()}</lastmod>\n`;
            xml += '    <changefreq>weekly</changefreq>\n';
            xml += '    <priority>0.8</priority>\n';
            xml += '  </url>\n';
        });

        // Add talent profiles
        talentsResult.rows.forEach(talent => {
            xml += '  <url>\n';
            xml += `    <loc>${siteUrl}/profile.html?id=${talent.id}</loc>\n`;
            xml += `    <lastmod>${new Date(talent.updated_at || Date.now()).toISOString()}</lastmod>\n`;
            xml += '    <changefreq>weekly</changefreq>\n';
            xml += '    <priority>0.6</priority>\n';
            xml += '  </url>\n';
        });

        xml += '</urlset>';
        return xml;
    } catch (error) {
        logger.error('Sitemap generation error:', error);
        return null;
    } finally {
        if (client) client.release();
    }
}

app.get('/sitemap.xml', async (req, res) => {
    const sitemap = await generateSitemap(pool);
    if (sitemap) {
        res.header('Content-Type', 'application/xml');
        res.send(sitemap);
    } else {
        res.status(500).send('Error generating sitemap');
    }
});

app.get('/jobs/rss', async (req, res) => {
    let client;
    try {
        client = await pool.connect();
        const siteUrl = require('./services/publicSite').publicOrigin();
        const result = await client.query(`
            SELECT 
                j.id, j.title, j.description, j.created_at,
                COALESCE(j.external_company_name, e.company_name, 'Company') as company_name,
                COALESCE(j.external_company_logo, e.company_logo_path) as company_logo
            FROM jobs j
            LEFT JOIN employers e ON j.employer_id = e.user_id
            WHERE j.status = 'open' 
            AND (j.deadline IS NULL OR j.deadline >= CURRENT_DATE)
            ORDER BY j.created_at DESC
            LIMIT 50
        `);

        const jobs = result.rows.map(job => ({
            ...job,
            slug: generateJobSlug(job)
        }));

        const rss = generateJobsRss(jobs, siteUrl);
        res.header('Content-Type', 'application/rss+xml');
        res.send(rss);
    } catch (error) {
        logger.error('RSS generation error:', error);
        res.status(500).send('Error generating RSS feed');
    } finally {
        if (client) client.release();
    }
});

app.get('/robots.txt', (req, res) => {
    const siteUrl = require('./services/publicSite').publicOrigin();
    let robots = 'User-agent: *\n';
    robots += 'Allow: /\n';
    robots += 'Disallow: /admin/\n';
    robots += 'Disallow: /api/\n';
    robots += 'Disallow: /dashboard.html\n';
    robots += 'Disallow: /hire_dashboard.html\n';
    robots += 'Disallow: /profile.html\n';
    robots += `Sitemap: ${siteUrl}/sitemap.xml\n`;
    res.header('Content-Type', 'text/plain');
    res.send(robots);
});

async function deleteFileFromSupabase(fileUrl, bucket = 'uploads') {
    try {
        if (!fileUrl) return false;

        // 1. Try to extract path from full Supabase URL
        let filePath = extractFilePathFromUrl(fileUrl);
        
        // 2. If it's not a URL, it might be a direct path or a legacy ID
        if (!filePath) {
            if (typeof fileUrl === 'string' && fileUrl.includes('/')) {
                filePath = fileUrl; // It's already a path
            } else {
                // It's likely a legacy file ID from the file_storage table
                const fileId = parseInt(fileUrl);
                if (!isNaN(fileId)) {
                    let client;
                    try {
                        client = await pool.connect();
                        await client.query('DELETE FROM file_storage WHERE id = $1', [fileId]);
                        return true;
                    } catch (err) {
                        logger.error('Error deleting legacy file from database:', err);
                        return false;
                    } finally {
                        if (client) client.release();
                    }
                }
                return false;
            }
        }

        const success = await deleteFile(filePath, bucket);
        return success;
    } catch (error) {
        logger.error('Error deleting file from Supabase:', error);
        return false;
    }
}

// Endpoint moved to routes/storage.js


const checkAuthStatus = (req, res, next) => {
    if (req.session.userId) {
        next();
    } else {
        res.status(401).json({ isAuthenticated: false, error: 'Unauthorized' });
    }
};

const DIRECT_ACCESS_TTL = 6 * 60 * 60 * 1000; // 6 Hours

// --- Helper for robust Job ID extraction from various request parts ---
function extractJobId(req) {
    // 1. Direct parameters, query, or body
    let jobId = req.params.jobId || req.query.jobId || (req.body && req.body.jobId) || req.query.job_id;
    if (jobId && jobId !== 'null') return jobId;

    // 2. Extract from path segments
    const urlPath = req.originalUrl.split('?')[0];
    const urlParts = urlPath.split('/').filter(Boolean);
    
    // We look from the end to find the first numeric segment that follows a known keyword
    const keywords = ['jobs', 'job', 'overview', 'progress', 'job-dossier', 'analyze-job', 'stop-analysis', 'ai', 'applications'];
    
    for (let i = urlParts.length - 1; i >= 0; i--) {
        // If current segment is a number, check if the previous segment is a keyword
        if (/^\d+$/.test(urlParts[i])) {
            const prev = urlParts[i-1];
            if (prev && keywords.includes(prev)) {
                return urlParts[i];
            }
        }
    }

    // 3. Last-ditch: find ANY numeric segment from the end
    for (let i = urlParts.length - 1; i >= 0; i--) {
        if (/^\d+$/.test(urlParts[i])) {
            return urlParts[i];
        }
    }

    return null;
}

async function isAuthenticated(req, res, next) {
    if (req.session.userId) {
        return next();
    }

    // Allow Direct Access sessions to pass authentication
    const jobId = extractJobId(req);
    
    if (jobId && req.session.jobAccess && (req.session.jobAccess[jobId] || req.session.jobAccess[String(jobId)])) {
        const accessData = req.session.jobAccess[jobId] || req.session.jobAccess[String(jobId)];
        
        if (accessData.unlockedAt && (Date.now() - accessData.unlockedAt < DIRECT_ACCESS_TTL)) {
            return next();
        } else {
            // Session expired
            delete req.session.jobAccess[jobId];
        }
    }

    const isApiRequest = req.originalUrl.startsWith('/api/') || req.originalUrl.startsWith('/admin/');
    if (isApiRequest) {
        return res.status(401).json({ error: 'Not authenticated', redirect: '/login.html' });
    }

    res.redirect('/login.html');
}

function isProfessional(req, res, next) {
    if (req.session.userId && (req.session.userType === 'professional' || req.session.userType === 'freelancer' || req.session.userType === 'admin')) {
        return next();
    }
    
    const isApiRequest = req.originalUrl.startsWith('/api/');
    if (isApiRequest) {
        return res.status(403).json({ error: 'Access Denied: Professional account required.' });
    }
    
    if (req.session.userType === 'employer') {
        return res.redirect('/hire_dashboard.html');
    }
    if (req.session.userType === 'admin') {
        return res.redirect('/admin_dashboard.html');
    }
    res.status(403).send('Access Denied: Professional account required.');
}

function isEmployer(req, res, next) {
    if (req.session.userId && req.session.userType === 'employer') {
        return next();
    }
    
    // Allow Direct Access sessions to pass employer check
    const jobId = extractJobId(req);
    if (jobId && req.session.jobAccess && (req.session.jobAccess[jobId] || req.session.jobAccess[String(jobId)])) {
        const accessData = req.session.jobAccess[jobId] || req.session.jobAccess[String(jobId)];
        
        if (accessData.unlockedAt && (Date.now() - accessData.unlockedAt < DIRECT_ACCESS_TTL)) {
            return next();
        } else {
            // Session expired
            delete req.session.jobAccess[jobId];
        }
    }
    
    const isApiRequest = req.originalUrl.startsWith('/api/') || req.originalUrl.startsWith('/admin/');
    if (isApiRequest) {
        return res.status(403).json({ error: 'Access Denied: Employer account required.' });
    }
    
    if (req.session.userType === 'professional' || req.session.userType === 'freelancer') {
        return res.redirect('/dashboard.html');
    }
    if (req.session.userType === 'admin') {
        return res.redirect('/admin_dashboard.html');
    }
    res.status(403).send('Access Denied: Employer account required.');
}

async function isEmployerOrDirectAccess(req, res, next) {
    if (req.pilotBatch && req.pilotBatch.id === req.params.jobId) return next();
    if (req.params.jobId && req.originalUrl.toLowerCase().startsWith('/api/ai/')) {
        if (req.session.jobAccess?.[req.params.jobId]?.unlockedAt) return next();
        if (req.session.userType === 'admin' && req.session.userId) return next();
        try {
            if (req.session.userType === 'employer' && req.session.userId &&
                (await pool.query('SELECT 1 FROM jobs WHERE id=$1 AND employer_id=$2', [req.params.jobId,req.session.userId])).rowCount) return next();
            return res.status(403).json({ error: 'Job access required.' });
        } catch (error) { return next(error); }
    }
    // 1. Normal employer check
    if (req.session.userId && req.session.userType === 'employer') {
        return next();
    }

    // 2. Direct access check (job-specific)
    const jobId = extractJobId(req);
    
    // Direct mode check: also check if jobId was extracted
    const isDirectMode = req.query.mode === 'direct' || !!jobId;
    const isApiRequest = req.originalUrl.includes('/api/') || req.originalUrl.includes('/admin/');

    // Allow page load in direct mode to show the gate
    if (req.query.mode === 'direct' && jobId && !isApiRequest) {
        return next();
    }

    // Check session-based access
    if (jobId && req.session) {
        if (!req.session.jobAccess) {
            // Auto-initialize if it's missing but we have a session
            // This prevents the 'hasJobAccess: false' issue if the session was just created
            req.session.jobAccess = {};
        }
        
        const accessData = req.session.jobAccess[jobId] || req.session.jobAccess[String(jobId)];
        if (accessData) {
            if (accessData.unlockedAt && (Date.now() - accessData.unlockedAt < DIRECT_ACCESS_TTL)) {
                return next();
            } else {
                logger.info(`Direct access session expired for job ${jobId}`);
                delete req.session.jobAccess[jobId];
            }
        }
    }

    // 3. Fallback for API requests
    if (isApiRequest) {
        logger.warn('Direct access API request denied', {
            path: req.originalUrl,
            jobId,
            hasSession: !!req.session,
            hasJobAccess: !!(req.session && req.session.jobAccess)
        });
        return res.status(403).json({ error: 'Access Denied: Secure access required.' });
    }
    
    res.redirect('/login.html');
}

function isAdmin(req, res, next) {
    if (req.session.userId && req.session.userType === 'admin') {
        return next();
    }
    
    const isApiRequest = req.originalUrl.startsWith('/api/') || req.originalUrl.startsWith('/admin/');
    if (isApiRequest) {
        return res.status(403).json({ error: 'Access Denied: Admin account required.' });
    }
    
    if (req.session.userType === 'professional' || req.session.userType === 'freelancer') {
        return res.redirect('/dashboard.html');
    }
    if (req.session.userType === 'employer') {
        return res.redirect('/hire_dashboard.html');
    }
    res.status(403).send('Access Denied: Admin account required.');
}

async function isEmployerVerified(req, res, next) {
    // ID verification check removed for Unlimited access overhaul
    next();
}

const isEmailVerified = async (req, res, next) => {
    if (!req.session.userId) {
        return res.status(401).json({ success: false, message: 'Unauthorized. Please log in.' });
    }
    let client;
    try {
        client = await pool.connect();
        const result = await client.query('SELECT is_email_verified FROM users WHERE id = $1', [req.session.userId]);

        if (result.rows.length > 0 && result.rows[0].is_email_verified === true) {
            next();
        } else {
            const isApiRequest = req.xhr || req.headers.accept?.includes('application/json') || req.originalUrl.startsWith('/api/');
            if (isApiRequest) {
                return res.status(403).json({ success: false, message: 'Email verification required to perform this action. Please check your inbox.' });
            }
            return res.redirect('/email_verification_pending.html?message=email_verification_required');
        }
    } catch (error) {
        logger.error('Error checking email verification status in middleware:', error);
        res.status(500).json({ success: false, message: 'Internal server error.' });
    } finally {
        if (client) client.release();
    }
};


// Routes are registered below...

















// Endpoint moved to routes/applications.js






// Removed: /api/employer/verify-id (obsolete)

























// Bulk reject all pending applicants for a job








// New endpoint to get services for the authenticated professional.
// --- Contact form submission endpoint ---
app.post('/api/contact', async (req, res) => {
    try {
        const formData = req.body;
        logger.info('Contact form submission received');
        const emailResult = await sendContactFormEmail(formData);
        if (emailResult.success) {
            res.json({ success: true, message: 'Message sent successfully.' });
        } else {
            logger.error('Failed to send contact form email:', emailResult.error);
            res.status(500).json({ success: false, message: 'Failed to send message.' });
        }
    } catch (error) {
        logger.error('Error in /api/contact endpoint:', error);
        res.status(500).json({ success: false, message: 'Internal server error.' });
    }
});














// Endpoint moved to routes/messages.js

// Endpoint moved to routes/messages.js

// Endpoint moved to routes/messages.js

// Endpoint moved to routes/messages.js


// ADMIN DASHBOARD API ROUTES
// ---
// All admin routes should be protected by the `isAuthenticated` and `isAdmin` middleware.
// This ensures that only logged-in administrators can access these endpoints.
// ---

/**
 * Endpoint to get dashboard statistics for the overview section.
 */

/**
 * Endpoint to get all professionals with optional search and filter.
 */

/**
 * Endpoint to get all employers with optional search and filter.
 */

/**
 * Endpoint to update a user's verification status.
 */

/**
 * Endpoint to get all jobs with optional search and filters.
 */

/**
 * Endpoint to get all reviews.
 */

/**
 * Endpoint to get a list of potential recipients for job alerts based on filters.
 */



/**
 * Endpoint to get jobs with applications for admin notifications.
 */

/**
 * Endpoint to send job application notifications to employers.
 */

/**
 * Endpoint to send manual job alerts to a filtered list of users.
 */

/**
 * Endpoint to send a general email campaign.
 */







// Email Campaign Progress Tracking
const emailCampaignProgress = new Map(); // In-memory storage for progress tracking
global.emailCampaignProgress = emailCampaignProgress; // Make it globally accessible

/**
 * Endpoint to get email campaign progress.
 */

/**
 * Endpoint to start a batch email campaign with progress tracking.
 */

/**
 * Endpoint to stop a running email campaign.
 */

// Admin Logo Management Endpoints



// --- Jobs routes registered in routes/jobs.js ---
const registerJobsRoutes = require('./routes/jobs');
require('./routes/pilot')(app, pool, isAdmin);
const { autoCloseExpiredJobs } = registerJobsRoutes(app, pool, {
    isAuthenticated,
    isAdmin,
    isEmployer,
    isEmployerVerified,
    isEmailVerified,
    isProfessional,
    upload,
    uploadJobImageMiddleware,
    storeFileInSupabase,
    deleteFileFromSupabase,
    sendApplicationRejectedEmail,
    handleValidationErrors,
    sendEmail
});

const registerApplicationsRoutes = require('./routes/applications');
registerApplicationsRoutes(app, pool, {
    isAuthenticated,
    isEmployer,
    isEmployerOrDirectAccess,
    isEmployerVerified,
    isProfessional,
    isEmailVerified,
    upload,
    sendApplicationAcceptedEmail,
    sendApplicationRejectedEmail,
    sendApplicationInterviewScheduledEmail,
    handleValidationErrors
});

// AI Assistant routes
const registerAIRoutes = require('./routes/ai');
const EducationService = require('./services/educationService');
const educationService = new EducationService(pool);

registerAIRoutes(app, pool, { 
    isAuthenticated, 
    isEmployer, 
    isEmployerOrDirectAccess,
    handleValidationErrors,
    educationService
});

// Interviews routes
const registerInterviewRoutes = require('./routes/interviews');
registerInterviewRoutes(app, pool, { isAuthenticated, isEmployer });

const registerUserRoutes = require('./routes/user');
const userService = require('./services/userService');

// Initialize Job Aggregation Service early for route registration
const jobAggregator = new JobAggregationService(pool);
app.set('jobAggregator', jobAggregator);

const aiEvaluationService = new AIEvaluationService(pool);
app.set('aiEvaluationService', aiEvaluationService);

const employerOutreach = new EmployerOutreachService(pool, app);
app.set('employerOutreach', employerOutreach);

registerUserRoutes(app, pool, {
    isAuthenticated,
    isProfessional,
    isEmailVerified,
    uploadServiceImageMiddleware,
    uploadProfileFiles,
    storeFileInSupabase,
    deleteFileFromSupabase,
    getOptimizedImageUrl,
    handleValidationErrors,
    userService,
    educationService
});

const registerReviewsRoutes = require('./routes/reviews');
registerReviewsRoutes(app, pool, {
    isAuthenticated,
    isAdmin,
    isEmployer,
    isEmailVerified,
    updateProfessionalRating,
    updateEmployerRating
});

const registerEmployersRoutes = require('./routes/employers');
registerEmployersRoutes(app, pool, {
    isAuthenticated,
    isEmployer,
    isEmailVerified,
    uploadProfileFiles,
    uploadLogo,
    storeFileInSupabase,
    deleteFileFromSupabase,
    autoCloseExpiredJobs
});

const registerServicesRoutes = require('./routes/services');
registerServicesRoutes(app, pool, { getOptimizedImageUrl });

const registerPreferencesRoutes = require('./routes/preferences');
registerPreferencesRoutes(app, pool, { isAuthenticated });

// Messages routes removed per request

const registerAdminRoutes = require('./routes/admin');
registerAdminRoutes(app, pool, {
    isAuthenticated,
    isAdmin,
    uploadAdminLogo,
    storeFileInSupabase,
    deleteFileFromSupabase,
    sendManualJobAlerts,
    sendEmailCampaign,
    sendEmailCampaignTest,
    sendEmailCampaignWithProgress,
    sendVerificationEmail,
    sendEmail,
    employerOutreach,
    supabaseAdmin
});

const registerAutoEmailRoutes = require('./routes/autoEmail');
registerAutoEmailRoutes(app, pool, { isAuthenticated, isAdmin });

// --- Auth routes registered in routes/auth.js ---
const registerAuthRoutes = require('./routes/auth');
registerAuthRoutes(app, pool, {
    authLimiter,
    passwordResetLimiter,
    resendVerificationLimiter,
    emailValidation,
    passwordValidation,
    newPasswordValidation,
    handleValidationErrors,
    sendVerificationEmail,
    sendPasswordResetEmail,
    sendPasswordResetConfirmationEmail,
    sendAccountActivationEmail,
    supabaseAdmin,
    autoCloseExpiredJobs,
    educationService
});

// --- Talent routes registered in routes/talent.js ---
const registerTalentRoutes = require('./routes/talent');
registerTalentRoutes(app, pool, { isAuthenticated, isEmployer, isEmployerVerified, handleValidationErrors });

// --- Storage routes registered in routes/storage.js ---
const registerStorageRoutes = require('./routes/storage');
registerStorageRoutes(app, pool, {
    isAuthenticated,
    isProfessional,
    isEmailVerified,
    deleteFileFromSupabase,
    fileDownloadLimiter,
    performanceMonitor,
    fileCache,
    CACHE_MAX_SIZE,
    CACHE_MAX_FILE_SIZE,
    supportsWebP,
    getCacheDuration,
    cleanupCache
});

// --- Employer Review routes ---
const registerEmployerReviewRoutes = require('./routes/employerReview');
registerEmployerReviewRoutes(app, pool, { 
    sendEmployerLeadOTPEmail,
    logLiveEvent
});

// --- Pages routes (SPA) - Must be registered AFTER all API and Admin routes ---
const registerPagesRoutes = require('./routes/pages');
registerPagesRoutes(app, { isAuthenticated, isProfessional, isEmployer, isEmployerOrDirectAccess, isEmployerVerified, isAdmin, pool });

// Existing endpoints
// ... (All existing routes remain the same)







// New endpoint to add a service








async function updateProfessionalRating(professionalUserId, client) {
    try {
        const reviewsResult = await client.query(`
            SELECT r.rating
            FROM reviews r
            WHERE r.professional_id = $1
        `, [professionalUserId]);

        const ratings = reviewsResult.rows.map(row => row.rating);

        let newAverageRating = 0;
        if (ratings.length > 0) {
            const sum = ratings.reduce((acc, current) => acc + current, 0);
            newAverageRating = sum / ratings.length;
        }

        await client.query(
            'UPDATE professionals SET rating = $1 WHERE user_id = $2',
            [newAverageRating, professionalUserId]
        );
        logger.info(`Professional ${professionalUserId} rating updated to: ${newAverageRating}`);
    } catch (error) {
        logger.error('Error updating professional rating:', error);
    }
}

async function updateEmployerRating(employerUserId, client) {
    try {
        const reviewsResult = await client.query(`
            SELECT r.rating
            FROM employer_reviews r
            WHERE r.employer_id = $1
        `, [employerUserId]);

        const ratings = reviewsResult.rows.map(row => row.rating);

        let newAverageRating = 0;
        if (ratings.length > 0) {
            const sum = ratings.reduce((acc, current) => acc + current, 0);
            newAverageRating = sum / ratings.length;
        }

        await client.query(
            'UPDATE employers SET rating = $1 WHERE user_id = $2',
            [newAverageRating, employerUserId]
        );
        logger.info(`Employer ${employerUserId} rating updated to: ${newAverageRating}`);
    } catch (error) {
        logger.error('Error updating employer rating:', error);
    }
}




// New endpoint to get a professional's services








app.use('/api', (req, res) => {
    res.status(404).json({ error: 'API Endpoint not found' });
});

// Silence DevTools and common noise requests
app.use((req, res, next) => {
    if (req.path.includes('.well-known') || req.path.includes('favicon.ico') || req.path.includes('robots.txt')) {
        return res.status(req.path.includes('favicon') ? 200 : 404).end();
    }
    next();
});

// 404 Handler for undefined routes
app.use((req, res, next) => {
    const err = new Error('Page not found');
    err.statusCode = 404;
    next(err);
});

app.use(errorHandler);

// Start server immediately, initialize database asynchronously
const server = app.listen(PORT, () => {
    logger.info(`Server is live on http://localhost:${PORT}`);
    logger.info('Health check endpoint available at /health');

    // Initialize Socket.io
    initRealtime(server, pool, sessions);

    initializeDatabase().then(async () => {
        operations.install(pool);
        require('./services/pilotQueue').start(pool);
        if (process.env.DISABLE_INTERNAL_CRON === 'true') {
            logger.info('Internal cron scheduler is DISABLED (External trigger mode)');
        } else {
            await jobAggregator.initSchedule();
            employerOutreach.initSchedule();
            logger.info('Internal cron scheduler is ACTIVE');
        }
        setReady(true);
        logger.info('Job Aggregation Service ready for full operation.');
    }).catch(error => {
        setReady(false);
        logger.error('Startup failed. Check migrations and database connectivity.', error);
        process.exit(1);
    });

    // Start performance monitoring
    logger.info('Performance monitoring initialized');

    // Log performance stats every 5 minutes
    setInterval(() => {
        performanceMonitor.updateConnectionPoolStats(pool);
        performanceMonitor.logCurrentStats();
    }, 5 * 60 * 1000);

    // Log initial baseline
    setTimeout(() => {
        logger.info('Logging initial performance baseline');
        performanceMonitor.updateConnectionPoolStats(pool);
        performanceMonitor.logCurrentStats();
    }, 10000); // Wait 10 seconds for initial requests
}).on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
        logger.error(`Port ${PORT} is already in use. Please try a different port.`);
    } else {
        logger.error('Error starting server:', err.message);
    }
    process.exit(1);
});

async function gracefulShutdown(signal) {
    setReady(false);
    logger.info(`Received ${signal}. Performing graceful shutdown...`);

    try {
        await new Promise((resolve) => server.close(resolve));
        logger.info('Server closed.');

        await pool.end();
        logger.info('Database connections closed.');

        logger.info('Graceful shutdown completed.');
        process.exit(0);
    } catch (err) {
        logger.error('Error during graceful shutdown:', err);
        process.exit(1);
    }
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
