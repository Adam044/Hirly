/**
 * Job Sources Configuration
 * 
 * Centralized configuration for all job aggregation sources.
 * These configurations are seeded into the job_sources database table
 * and can be managed via the admin dashboard.
 * 
 * Add new sources here for Palestine, Jordan, and other MENA regions.
 */

const logger = require('../utils/logger');

// Platform APIs (Jooble, Adzuna, and Remote Hub) are maintained by their
// dedicated adapters. This list is reserved for configurable RSS/scraper
// sources that can be safely managed from the admin dashboard.
const jobSources = [

    // ==========================================
    // NEW PALESTINE & REGIONAL SOURCES (Phase 2)
    // ==========================================
    
    // Note: These are placeholders for future implementation
    // When you find actual RSS feeds or APIs for Palestine, uncomment and configure
    
    /*
    {
        name: 'PalJobs RSS',
        type: 'rss',
        country_code: 'ps',
        base_url: 'https://paljobs.ps/feed',
        active: false, // Set to true when ready
        priority: 15,
        config: {
            feed_type: 'rss',
            parser_config: {
                customFields: {
                    item: ['job_type', 'salary', 'company']
                }
            }
        }
    },
    {
        name: 'Wazzuf Palestine',
        type: 'api',
        country_code: 'ps',
        base_url: 'https://api.wuzzuf.net/v1/jobs',
        active: false,
        priority: 25,
        config: {
            api_key_env: 'WUZZUF_API_KEY',
            country_filter: 'Palestine'
        }
    },
    {
        name: 'LinkedIn Jobs API',
        type: 'api',
        country_code: 'ps',
        base_url: 'https://api.linkedin.com/v2/jobs',
        active: false,
        priority: 40,
        config: {
            client_id_env: 'LINKEDIN_CLIENT_ID',
            client_secret_env: 'LINKEDIN_CLIENT_SECRET',
            geo_urns: ['urn:li:geo:106725866'] // Palestine geo URN
        }
    },
    {
        name: 'RemoteOK Palestine',
        type: 'api',
        country_code: 'ps',
        base_url: 'https://remoteok.io/api',
        active: false,
        priority: 50,
        config: {
            tags: ['remote', 'palestine', 'arabic']
        }
    }
    */
];

/**
 * Seed job sources into database
 * Run this once during setup to populate job_sources table
 */
async function seedJobSources(pool) {
    const client = await pool.connect();
    
    try {
        await client.query('BEGIN');
        
        for (const source of jobSources) {
            // Check if source already exists
            const existing = await client.query(
                'SELECT id FROM job_sources WHERE name = $1',
                [source.name]
            );
            
            if (existing.rows.length === 0) {
                await client.query(
                    `INSERT INTO job_sources 
                     (name, type, country_code, base_url, active, priority, config, last_sync)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, NULL)`,
                    [
                        source.name,
                        source.type,
                        source.country_code,
                        source.base_url,
                        source.active,
                        source.priority,
                        JSON.stringify(source.config)
                    ]
                );
                logger.info(`Seeded job source: ${source.name}`);
            }
        }
        
        await client.query('COMMIT');
        logger.info('Job sources seeding complete');
        
    } catch (error) {
        await client.query('ROLLBACK');
        logger.error('Error seeding job sources:', error);
        throw error;
    } finally {
        client.release();
    }
}

module.exports = {
    jobSources,
    seedJobSources
};
