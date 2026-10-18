const { generateEmailHtmlWrapperRTL } = require('./layout');

const escapeHtml = (value) => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const sendJobApplicationNotificationEmailTemplate = (employerName, jobTitle, applicationCount, jobPostedDate) => {
    const subject = 'تم استلام طلبات جديدة لوظيفتك في هايرلي';
    const appBaseUrl = process.env.BASE_URL || 'https://hirly.net';
    const safeEmployerName = escapeHtml(employerName);
    const safeJobTitle = escapeHtml(jobTitle);
    const safePostedDate = escapeHtml(jobPostedDate);
    const count = escapeHtml(applicationCount);
    const mainContentHtml = `
        <h2 style="font-size:20px;color:#1e293b;">طلبات جديدة لوظيفتك</h2>
        <p>مرحبًا <bdi dir="auto">${safeEmployerName}</bdi>،</p>
        <p>نود إعلامك بأن وظيفتك «<strong><bdi dir="auto">${safeJobTitle}</bdi></strong>» استقبلت طلبات جديدة من مرشحين مهتمين.</p>
        <div style="background:#f3f4f6;padding:15px;border-radius:8px;margin:20px 0;">
            <h3 style="margin-top:0;color:#4f46e5;">تفاصيل الوظيفة:</h3>
            <ul style="list-style-type:none;padding:0;">
                <li><strong>عنوان الوظيفة:</strong> ${safeJobTitle}</li>
                <li><strong>عدد الطلبات الجديدة:</strong> <bdi dir="auto">${count}</bdi></li>
                <li><strong>تاريخ النشر:</strong> <bdi dir="auto">${safePostedDate}</bdi></li>
            </ul>
        </div>
        <p>يمكنك مراجعة الطلبات والتواصل مع المرشحين المناسبين من خلال لوحة التحكم.</p>
        <p style="text-align:center;margin:30px 0;">
            <a href="${escapeHtml(appBaseUrl)}/hire_dashboard.html" style="display:inline-block;background:#6366f1;color:#fff;padding:12px 25px;text-decoration:none;border-radius:8px;font-weight:bold;">عرض الطلبات الآن</a>
        </p>
        <p>لا تفوت الفرصة للعثور على أفضل المواهب لشركتك!</p>
        <p>مع أطيب التحيات،<br>فريق هايرلي</p>
    `;
    const text = `مرحبًا ${employerName}،\n\nاستقبلت وظيفتك "${jobTitle}" عدد ${applicationCount} من الطلبات الجديدة.\n\nيمكنك مراجعة الطلبات من لوحة التحكم: ${appBaseUrl}/hire_dashboard.html\n\nمع أطيب التحيات، فريق هايرلي`;

    return { subject, html: generateEmailHtmlWrapperRTL(subject, mainContentHtml, appBaseUrl), text };
};

module.exports = sendJobApplicationNotificationEmailTemplate;
