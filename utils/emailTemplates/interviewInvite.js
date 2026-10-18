const { generateEmailHtmlWrapperRTL } = require('./layout');

const escapeHtml = (value) => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const sendInterviewInviteEmailTemplate = (jobTitle, interviewLink, opts = {}, appBaseUrl) => {
    const { expiresAt, durationMinutes, instructions } = opts;
    const safeJobTitle = escapeHtml(jobTitle);
    const subject = `دعوة لمقابلة تمهيدية — ${jobTitle}`;
    const safeInstructions = instructions ? escapeHtml(instructions) : '';
    const mainContentHtml = `
        <p style="color:#334155;font-size:14px;">الوظيفة: <strong><bdi dir="auto">${safeJobTitle}</bdi></strong></p>
        <div style="background:#0f172a; color:#ffffff; padding:18px 20px; border-radius:12px 12px 0 0;">
            <div style="font-weight:800; font-size:18px;">دعوة لإجراء مقابلة تعريفية عبر هايرلي</div>
            <p style="margin:8px 0 0; font-size:13px; color:#cbd5e1;">هذه المقابلة موجهة بواسطة الذكاء الاصطناعي وتهدف لفهم توقعاتك وأسلوب عملك.</p>
        </div>
        <div style="padding:18px 20px;">
            <p style="margin:0 0 10px; color:#334155; font-size:14px;">سيُطرح عليك أسئلة عامة وغير تقنية حول:</p>
            <ul style="padding-right:18px; margin:0; color:#334155; font-size:14px;">
                <li>طريقة تفكيرك واتخاذ القرار</li>
                <li>التوقعات حول الميزانية والأجر</li>
                <li>التوفر والالتزام</li>
                <li>نقاط أخرى ذات صلة بمتطلبات الوظيفة</li>
            </ul>
            <div style="margin-top:14px;">
                <a href="${escapeHtml(interviewLink)}" class="button" style="background:#10b981; color:#0f172a; display:inline-block; padding:10px 24px; border-radius:999px; font-weight:800; font-size:15px; text-decoration:none;">ابدأ المقابلة الآن</a>
            </div>
            <p style="margin-top:10px; color:#64748b; font-size:12px;">${expiresAt ? `يرجى إتمام الجلسة قبل <bdi dir="auto">${new Date(expiresAt).toLocaleString('ar')}</bdi>.` : 'يرجى إتمام الجلسة خلال 7 أيام من استلام هذه الدعوة.'}</p>
            ${durationMinutes ? `<p style="margin-top:4px; color:#64748b; font-size:12px;">المدة المتوقعة: <bdi dir="auto">${escapeHtml(durationMinutes)}</bdi> دقيقة.</p>` : ''}
            ${safeInstructions ? `<div dir="auto" style="margin-top:12px; background:#f1f5f9; border:1px solid #e2e8f0; padding:12px; border-radius:8px; color:#334155; font-size:13px;"><b>تركيز المقابلة:</b><br>${safeInstructions}</div>` : ''}
        </div>
    `;
    const text = [
        `دعوة لإجراء مقابلة تعريفية لوظيفة ${jobTitle}.`,
        'تهدف المقابلة إلى فهم توقعاتك وأسلوب عملك.',
        expiresAt ? `يرجى إتمام الجلسة قبل ${new Date(expiresAt).toLocaleString('ar')}.` : 'يرجى إتمام الجلسة خلال 7 أيام من استلام هذه الدعوة.',
        durationMinutes ? `المدة المتوقعة: ${durationMinutes} دقيقة.` : '',
        instructions ? `تركيز المقابلة:\n${instructions}` : '',
        `ابدأ المقابلة: ${interviewLink}`
    ].filter(Boolean).join('\n\n');
    return { subject, html: generateEmailHtmlWrapperRTL(subject, mainContentHtml, appBaseUrl), text };
};

module.exports = sendInterviewInviteEmailTemplate;
