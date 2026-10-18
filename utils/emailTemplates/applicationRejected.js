const { generateEmailHtmlWrapperRTL } = require('./layout');

const escapeHtml = (value) => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const sendApplicationRejectedEmailTemplate = (recipientName, jobTitle, rejectionReason, appBaseUrl) => {
    const subject = `تحديث بخصوص طلبك للوظيفة في هايرلي`;
    const safeRecipientName = escapeHtml(recipientName);
    const safeJobTitle = escapeHtml(jobTitle);
    const reason = rejectionReason && rejectionReason.trim() ? rejectionReason.trim() : '';
    let rejectionReasonHtml = '';
    if (reason) {
        rejectionReasonHtml = `
            <div style="background-color: #f8f9fa; border-right: 4px solid #dc3545; padding: 15px; margin: 20px 0; border-radius: 5px;">
                <h4 style="color: #dc3545; margin: 0 0 10px 0; font-size: 16px;">رسالة من صاحب العمل:</h4>
                <p style="margin: 0; font-size: 15px; line-height: 1.5; color: #495057; white-space: pre-wrap;">${escapeHtml(reason)}</p>
            </div>
        `;
    }
    
    const mainContentHtml = `
        <p style="font-size: 16px;">مرحبًا <bdi dir="auto">${safeRecipientName}</bdi>،</p>
        <p style="font-size: 16px;">شكرًا لاهتمامك بفرصة العمل: <strong>«<bdi dir="auto">${safeJobTitle}</bdi>»</strong>. بعد مراجعة طلبك، نأسف لإبلاغك بأننا لن نتمكن من المتابعة بطلبك في هذه المرحلة.</p>
        ${rejectionReasonHtml}
        <p style="font-size: 16px;">نشجعك على الاستمرار في البحث عن فرص أخرى على منصة هايرلي التي قد تكون مناسبة لخبراتك ومهاراتك.</p>
        <p style="margin-top: 30px; text-align: center;">
            <a href="${appBaseUrl}/jobs.html" style="background-color: #4A90E2; color: white; padding: 12px 25px; text-decoration: none; border-radius: 5px; display: inline-block; font-size: 16px; font-weight: bold;">
                استعرض المزيد من الوظائف
            </a>
        </p>
        <p style="font-size: 16px; margin-top: 20px;">نتمنى لك كل التوفيق في بحثك المستقبلي.</p>
        <p style="font-size: 16px;">مع أطيب التحيات,<br>فريق هايرلي</p>
    `;
    const text = [
        `مرحبًا ${recipientName}،`,
        `شكرًا لاهتمامك بفرصة العمل: «${jobTitle}». بعد مراجعة طلبك، نأسف لإبلاغك بأننا لن نتمكن من المتابعة بطلبك في هذه المرحلة.`,
        reason ? `رسالة من صاحب العمل:\n${reason}` : '',
        'نشجعك على الاستمرار في البحث عن فرص أخرى على منصة هايرلي.',
        `${appBaseUrl}/jobs.html`,
        'مع أطيب التحيات، فريق هايرلي'
    ].filter(Boolean).join('\n\n');
    return { subject, html: generateEmailHtmlWrapperRTL(subject, mainContentHtml, appBaseUrl), text };
};

module.exports = sendApplicationRejectedEmailTemplate;
