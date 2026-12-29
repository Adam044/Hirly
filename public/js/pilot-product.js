window.addTranslations({
  pilot_name: {"en":"Hirly Pilot","ar":"هايرلي بايلوت"},
  pilot_heading: {"en":"Compare CVs against the job you’re hiring for.","ar":"قارن السير الذاتية بمتطلبات الوظيفة."},
  pilot_intro: {"en":"Hiring on Hirly? Review incoming applications in one place. Already collected CVs? Our team can set up a private review for you.","ar":"تستقبل الطلبات على هايرلي؟ راجعها في مكان واحد. وإذا كانت لديك سير ذاتية جاهزة، نجهّز لفريقك مساحة مراجعة خاصة."},
  pilot_demo: {"en":"Request a demo","ar":"اطلب عرضاً توضيحياً"},
  pilot_post: {"en":"Post a job","ar":"انشر وظيفة"},
  pilot_example: {"en":"Interactive example · Fictional candidates","ar":"مثال تفاعلي · مرشحون افتراضيون"},
  pilot_job: {"en":"Product designer","ar":"مصمم منتجات"},
  pilot_brief: {"en":"Hiring for mobile design, user research and Arabic interfaces.","ar":"المطلوب تصميم تطبيقات الجوّال وأبحاث المستخدمين وواجهات عربية."},
  pilot_select: {"en":"Choose a candidate to see the review.","ar":"اختر مرشحاً لعرض التقييم."},
  pilot_n0: {"en":"Lina Sami","ar":"لينا سامي"},
  pilot_n1: {"en":"Omar Adel","ar":"عمر عادل"},
  pilot_n2: {"en":"Rana Nabil","ar":"رنا نبيل"},
  pilot_e0: {"en":"Led usability tests for a bilingual banking app and built its right-to-left design system.","ar":"قادت اختبارات الاستخدام لتطبيق مصرفي باللغتين وصممت نظام واجهاته من اليمين إلى اليسار."},
  pilot_e1: {"en":"Designed checkout screens for two Android apps. No research methods are listed.","ar":"صمم شاشات الدفع لتطبيقين على أندرويد. لم يذكر أساليب البحث المستخدمة."},
  pilot_e2: {"en":"Ran interviews and usability studies for web products. Mobile design work is unclear.","ar":"أجرت مقابلات ودراسات استخدام لمنتجات الويب. خبرتها في تصميم تطبيقات الجوّال غير واضحة."},
  pilot_q0: {"en":"Which finding changed the Arabic checkout flow?","ar":"ما النتيجة التي غيّرت خطوات الدفع في النسخة العربية؟"},
  pilot_q1: {"en":"How did you validate the design with customers?","ar":"كيف اختبرت التصميم مع العملاء؟"},
  pilot_q2: {"en":"Can you walk us through a mobile prototype?","ar":"هل يمكنك شرح نموذج أولي لتطبيق جوّال؟"},
  pilot_evidence: {"en":"CV evidence","ar":"من السيرة الذاتية"},
  pilot_question: {"en":"Suggested interview question","ar":"سؤال مقترح للمقابلة"},
  pilot_process: {"en":"Two ways to start a review","ar":"طريقتان لبدء المراجعة"},
  pilot_listed: {"en":"Applications on Hirly","ar":"طلبات التوظيف على هايرلي"},
  pilot_listedBody: {"en":"Post a role, then open Pilot from the applicant list. Review strengths, missing skills and interview questions alongside each original CV.","ar":"انشر وظيفة ثم افتح بايلوت من قائمة المتقدمين. راجع نقاط القوة والمهارات الناقصة وأسئلة المقابلة بجانب السيرة الأصلية."},
  pilot_bulk: {"en":"CVs you already have","ar":"سير ذاتية جمعتها مسبقاً"},
  pilot_bulkBody: {"en":"Tell us about the role and the number of applicants. We’ll arrange the transfer of your PDF or DOCX files and set up a password-protected review. Candidates don’t need accounts.","ar":"أخبرنا عن الوظيفة وعدد المتقدمين. ننسّق معك استلام ملفات PDF أو DOCX ونجهّز رابط مراجعة محمياً بكلمة مرور. لا يحتاج المرشحون إلى حسابات."},
  pilot_method: {"en":"How are matches scored?","ar":"كيف تُحسب درجة المطابقة؟"},
  pilot_methodBody: {"en":"Pilot derives weighted criteria from your job description and looks for evidence in each CV. A score reflects the available evidence. It can miss experience that isn’t documented. Verify the original documents and make the hiring decision with your team.","ar":"يستخرج بايلوت معايير موزونة من وصف الوظيفة ويبحث عن أدلة في السيرة الذاتية. تعكس الدرجة المعلومات المتاحة، وقد تفوتها خبرات غير موثقة. راجع المستندات الأصلية واتخذ قرار التوظيف مع فريقك."},
  pilot_privacy: {"en":"Who can access imported CVs?","ar":"من يستطيع الاطلاع على الملفات المستوردة؟"},
  pilot_privacyBody: {"en":"Hirly processes the files and sends extracted text and job requirements to DeepSeek for analysis. Anyone with the active review link and password can see results and download CVs. Share credentials separately. Contact us to arrange deletion.","ar":"تعالج هايرلي الملفات وترسل النص المستخرج ومتطلبات الوظيفة إلى DeepSeek للتحليل. يستطيع كل من لديه رابط مراجعة فعّال وكلمة المرور الاطلاع على النتائج وتنزيل الملفات. شارك كلمة المرور بشكل منفصل وتواصل معنا لترتيب الحذف."},
  pilot_policy: {"en":"Privacy policy","ar":"سياسة الخصوصية"},
  pilot_closing: {"en":"Want to see Pilot with your team?","ar":"تريد تجربة بايلوت مع فريقك؟"},
  pilot_note: {"en":"Please leave CVs and personal information out of the contact form.","ar":"يرجى عدم إرسال السير الذاتية أو بيانات المرشحين عبر نموذج التواصل."}
});
const samples = document.querySelectorAll('.pp-list button');
samples.forEach(button => button.addEventListener('click', () => {
  for (const item of samples) {
    item.setAttribute('aria-pressed', String(item === button));
    document.getElementById(item.getAttribute('aria-controls')).hidden = item !== button;
  }
}));
