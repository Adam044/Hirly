const { generateEmailHtmlWrapperRTL } = require('./layout');

const escapeHtml = (value) => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const sendInterviewCompletedEmailTemplate = (jobTitle, candidateName, appBaseUrl = process.env.APP_BASE_URL || 'https://hirly.net') => {
    const subject = `اكتملت مقابلة ${candidateName || ''}`;
    const mainContentHtml = `
      <h2>اكتملت المقابلة</h2>
      <p>انتهت المقابلة الخاصة بوظيفة <strong>${escapeHtml(jobTitle || 'وظيفتك')}</strong> مع <strong>${escapeHtml(candidateName || 'المرشح')}</strong>.</p>
      <p>يمكنك مراجعة نص المقابلة والتقييم من لوحة تحكم صاحب العمل.</p>
      <p><a href="${escapeHtml(appBaseUrl)}/hire_dashboard.html">فتح لوحة التحكم</a></p>`;
    const text = `اكتملت المقابلة\n\nانتهت المقابلة الخاصة بوظيفة "${jobTitle || 'وظيفتك'}" مع "${candidateName || 'المرشح'}".\n\nيمكنك مراجعة نص المقابلة والتقييم من لوحة تحكم صاحب العمل:\n${appBaseUrl}/hire_dashboard.html`;
    return { subject, html: generateEmailHtmlWrapperRTL(subject, mainContentHtml, appBaseUrl), text };
};

module.exports = sendInterviewCompletedEmailTemplate;
