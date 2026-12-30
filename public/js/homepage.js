/* public/js/homepage.js */
// This script contains logic specific to the homepage (index.html)

// Get specific homepage elements
const featuredCompaniesGrid = document.getElementById('featuredCompaniesGrid');
const homepageCategoriesGrid = document.getElementById('homepageCategories');

// Talent categories data (populated globally)
let talentCategories = [];

// Main Load Function
window.loadHomepageContent = async function () {
    // Initialize talent categories if needed
    if (talentCategories.length === 0 && typeof window.globalCategoriesAndProfessions !== 'undefined') {
        talentCategories = window.globalCategoriesAndProfessions;
    }

    if (window.location.pathname === '/' || window.location.pathname === '/index.html') {
        await window.checkAuthStatus();
        fetchFeaturedCompanies();
        renderHomepageCategories();
    }
};

/**
 * Renders the homepage categories dynamically to ensure they link to talent.html
 */
function renderHomepageCategories() {
    if (!homepageCategoriesGrid) return;
    
    // We use the real categories from the global list if available, or fallback to a default list
    let categoriesToRender = [];
    
    if (talentCategories.length > 0) {
        categoriesToRender = talentCategories.slice(0, 6); // Take first 6
    } else {
        // Fallback categories
        categoriesToRender = [
            { id: 'programming', name: { ar: 'برمجة وتطوير', en: 'Programming & Tech' }, icon: 'fas fa-code' },
            { id: 'design', name: { ar: 'تصميم وجرافيك', en: 'Graphics & Design' }, icon: 'fas fa-paint-brush' },
            { id: 'marketing', name: { ar: 'تسويق إلكتروني', en: 'Digital Marketing' }, icon: 'fas fa-bullhorn' },
            { id: 'writing', name: { ar: 'كتابة وترجمة', en: 'Writing & Translation' }, icon: 'fas fa-language' },
            { id: 'video', name: { ar: 'فيديو وأنيميشن', en: 'Video & Animation' }, icon: 'fas fa-video' },
            { id: 'business', name: { ar: 'أعمال واستشارات', en: 'Business' }, icon: 'fas fa-chart-line' }
        ];
    }

    homepageCategoriesGrid.innerHTML = '';
    const lang = window.currentLanguage || 'ar';

    categoriesToRender.forEach(cat => {
        const catName = cat.name[lang] || cat.name['en'] || cat.name; // Handle both object and string
        // If it's a real category object from global list, it might not have an icon property directly, 
        // so we map some common ones or use a default
        let iconClass = cat.icon || 'fas fa-briefcase'; 
        
        // Simple mapping if using real data which might not have icons
        if (!cat.icon) {
            const lowerName = (cat.name['en'] || '').toLowerCase();
            if (lowerName.includes('program') || lowerName.includes('tech')) iconClass = 'fas fa-code';
            else if (lowerName.includes('design') || lowerName.includes('art')) iconClass = 'fas fa-paint-brush';
            else if (lowerName.includes('market')) iconClass = 'fas fa-bullhorn';
            else if (lowerName.includes('writ') || lowerName.includes('translat')) iconClass = 'fas fa-language';
            else if (lowerName.includes('video') || lowerName.includes('animat')) iconClass = 'fas fa-video';
            else if (lowerName.includes('busin')) iconClass = 'fas fa-chart-line';
        }

        // Link to talent.html with category filter
        // The talent page expects a JSON array string for 'category'
        const filterParam = JSON.stringify([cat.name.en || cat.name]); // Use English name for filter if possible

        const card = document.createElement('a');
        card.href = `/talent.html?category=${encodeURIComponent(filterParam)}`;
        card.className = 'category-card';
        card.innerHTML = `
            <div class="icon-box"><i class="${iconClass}"></i></div>
            <h3>${catName}</h3>
        `;
        homepageCategoriesGrid.appendChild(card);
    });
}


/**
 * Creates a Marquee Logo item for a company
 */
function createCompanyLogoItem(company) {
    const item = document.createElement('a');
    const slug = company.slug;
    item.href = slug ? `/${slug}` : `/employer_profile.html?id=${company.user_id}`;
    item.target = '_blank';
    item.className = 'marquee-logo-item';
    
    let logoContent = '';
    if (company.company_logo_path) {
        logoContent = `<div class="marquee-logo-box"><img src="${company.company_logo_path}" alt="${company.company_name}" loading="lazy"></div>`;
    } else {
        logoContent = `<div class="marquee-logo-placeholder"><i class="fa-solid fa-building"></i></div>`;
    }

    item.innerHTML = `
        ${logoContent}
        <span class="marquee-company-name">${company.company_name}</span>
    `;
    
    return item;
}

/**
 * Fetches and displays featured companies for marquee.
 */
async function fetchFeaturedCompanies() {
    if (!featuredCompaniesGrid) return;
    
    // If already populated, don't re-render
    if (featuredCompaniesGrid.children.length > 0) return;

    try {
        const response = await fetch('/api/companies/featured');
        const data = await response.json();

        let validCompanies = [];
        if (data && data.companies && data.companies.length > 0) {
            validCompanies = data.companies.filter(c => c.company_name && c.company_name.trim() !== '' && c.company_name.toLowerCase() !== 'hirly');
        }

        const trustedSection = document.querySelector('.trusted-section');
        
        // If no valid companies from API, hide the entire section
        if (validCompanies.length === 0) {
            if (trustedSection) trustedSection.style.display = 'none';
            return;
        }
            
        if (trustedSection) trustedSection.style.display = 'block';
        renderMarquee(validCompanies);
    } catch (error) {
        console.error('Error fetching companies:', error);
        // Hide section on error if empty
        const trustedSection = document.querySelector('.trusted-section');
        if (trustedSection) trustedSection.style.display = 'none';
    }
}

/**
 * Helper to render the marquee items with seamless looping
 */
function renderMarquee(companies) {
    featuredCompaniesGrid.innerHTML = '';
    
    // Ensure loop is seamless by making the array large enough to fill wide screens
    let itemsToRender = [...companies];
    while(itemsToRender.length < 12) {
        itemsToRender = itemsToRender.concat(companies);
    }

    // Double the items for a seamless 50% scroll loop
    const fullSet = [...itemsToRender, ...itemsToRender];
    
    const fragment = document.createDocumentFragment();
    fullSet.forEach(company => {
        fragment.appendChild(createCompanyLogoItem(company));
    });
    featuredCompaniesGrid.appendChild(fragment);
}

// Initialize
document.addEventListener('DOMContentLoaded', function () {
    const initializeHomepageContentOnce = () => {
        if ((window.location.pathname === '/' || window.location.pathname === '/index.html') && !window._homepageContentLoaded) {
            window.loadHomepageContent();
            window._homepageContentLoaded = true;
        }
    };

    window.addEventListener('translationsApplied', initializeHomepageContentOnce);

    if (window.currentLanguage) {
        initializeHomepageContentOnce();
    }
});
