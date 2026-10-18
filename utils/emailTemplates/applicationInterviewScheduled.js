const { generateEmailHtmlWrapperRTL } = require('./layout');

const escapeHtml = (value) => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const sendApplicationInterviewScheduledEmailTemplate = (
    recipientName,
    jobTitle,
    interviewAt,
    timeZone,
    interviewMessage,
    appBaseUrl
) => {
    const date = new Intl.DateTimeFormat('ar', {
        dateStyle: 'full',
        timeStyle: 'short',
        numberingSystem: 'latn',
        timeZone
    }).format(new Date(interviewAt));
    const safeMessage = interviewMessage?.trim() ? escapeHtml(interviewMessage.trim()) : '';
    const subject = `دعوة لإجراء مقابلة لوظيفة ${jobTitle}`;
    const mainContentHtml = `
        <p style="font-size:16px;">مرحبًا <bdi dir="auto">${escapeHtml(recipientName)}</bdi>،</p>
        <p style="font-size:16px;">يسرّنا إبلاغك بأن صاحب العمل يدعوك لإجراء مقابلة بخصوص وظيفة <strong><bdi dir="auto">${escapeHtml(jobTitle)}</bdi></strong>.</p>
        <div style="margin:20px 0;padding:16px;border-right:4px solid #667eea;background:#f8fafc;">
            <p style="margin:0 0 8px;"><strong>موعد المقابلة:</strong> <bdi dir="auto">${escapeHtml(date)}</bdi></p>
            <p style="margin:0;"><strong>المنطقة الزمنية:</strong> <bdi dir="ltr">${escapeHtml(timeZone)}</bdi></p>
        </div>
        <p style="font-size:16px;">يرجى التواصل مع صاحب العمل إذا كنت بحاجة إلى أي توضيح بشأن تفاصيل المقابلة.</p>
        ${safeMessage ? `<div style="margin:20px 0;padding:16px;border-right:4px solid #667eea;background:#f8fafc;"><strong>رسالة من صاحب العمل:</strong><p dir="auto" style="white-space:pre-wrap;margin-bottom:0;">${safeMessage}</p></div>` : ''}
        <p style="font-size:16px;">يمكنك مراجعة طلباتك من خلال <a href="${escapeHtml(appBaseUrl)}/dashboard.html">لوحة التحكم</a>.</p>
        <p style="font-size:16px;">مع أطيب التحيات،<br>فريق هايرلي</p>
    `;
    const text = [
        `مرحبًا ${recipientName}،`,
        `يدعوك صاحب العمل لإجراء مقابلة بخصوص وظيفة «${jobTitle}».`,
        `موعد المقابلة: ${date} (${timeZone})`,
        'يرجى التواصل مع صاحب العمل إذا كنت بحاجة إلى توضيح بشأن تفاصيل المقابلة.',
        interviewMessage?.trim() ? `رسالة من صاحب العمل:\n${interviewMessage.trim()}` : '',
        `لوحة التحكم: ${appBaseUrl}/dashboard.html`,
        'مع أطيب التحيات، فريق هايرلي'
    ].filter(Boolean).join('\n\n');

    return {
        subject,
        html: generateEmailHtmlWrapperRTL(subject, mainContentHtml, appBaseUrl),
        text
    };
};

module.exports = sendApplicationInterviewScheduledEmailTemplate;
