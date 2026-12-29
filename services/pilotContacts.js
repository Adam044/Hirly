const { palestinianCitiesTranslations } = require('../public/language/cities-translations');

const cities = new Map();
for (const [key, entry] of Object.entries(palestinianCitiesTranslations)) {
  if (!key.startsWith('city_') || key === 'city_other') continue;
  cities.set(entry.en.toLowerCase(), entry.en);
  cities.set(entry.ar, entry.en);
}
cities.set('gaza', 'Gaza City');
cities.set('غزة', 'Gaza City');

const section = /^(?:(?:professional|work|employment|career|technical)\s+)?(?:experience|history|education|summary|skills|projects|references?|objective|profile|about me|التعليم|الخبرات|المهارات|المراجع|نبذة عني)(?:\s*[:：]|$)/i;
const cityLabel = /^(?:current (?:city|location|address)|city|location|address|based in|residence|المدينة|مكان السكن|العنوان|السكن|الإقامة)(?:\s*[:：-]\s*|\s+)/i;
const roleLabel = /^(?:job title|current role|profession|position|occupation|المسمى الوظيفي|المهنة)\s*[:：-]\s*/i;
const roleWord = /\b(engineer|developer|designer|architect|specialist|consultant|analyst|manager|coordinator|administrator|accountant|director|researcher|scientist|officer|lead|teacher|nurse|doctor|lawyer|pharmacist|writer|assistant|technician|intern|recruiter|translator|auditor|supervisor|executive|marketer|programmer|dentist|photographer|editor|student|graduate)\b|^(?:مهندس|مطور|مبرمج|محاسب|طبيب|مدير|مصمم|أخصائي|مسؤول|محلل|منسق|ممرض|معلم|محامي|باحث|مترجم|صيدلاني)/i;
const phoneLabel = /(?:mobile|phone|tel|whatsapp|جوال|هاتف|موبايل)/i;

function extractContacts(text) {
  // Use header evidence only. Dates, past workplaces and reference contacts
  // elsewhere in the document do not establish the candidate's current details.
  const lines = text.slice(0,4000).normalize('NFKC')
    .replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g,'')
    .replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15))
    .split(/[\r\n|•·●▪]+/).map(s => s.replace(/\s+/g,' ').trim()).filter(Boolean);
  const details = {};
  for (const [index,line] of lines.slice(0,18).entries()) {
    if (section.test(line) || /\b(?:references?|referee)\s*:/i.test(line)) break;
    const email = line.match(/[A-Z0-9._%+-]{1,64}\s*@\s*[A-Z0-9-]+(?:\s*\.\s*[A-Z0-9-]+)*\s*\.\s*[A-Z]{2,24}\b/i);
    if (email && !details.email) details.email = email[0].replace(/\s/g,'');
    const rest = line.replace(email?.[0] || '', '');
    for (const match of rest.matchAll(/(?<![\p{L}\d])(?:\+|\()?\d(?:[\d .()-]{5,28}\d)(?![\p{L}\d])/gu)) {
      const phone = match[0].trim();
      const digits = phone.replace(/\D/g,'');
      if (digits.length < 7 || digits.length > 15 || /^(?:19|20)\d\d[ .-]/.test(phone)) continue;
      if (!phoneLabel.test(line) && (!/^(?:\+|0|\()/.test(phone) && digits.length < 10)) continue;
      if (/\b(?:id|passport|dob|birth|postal|fax)\b|هوية|ميلاد/i.test(line)) continue;
      details.phone ||= phone;
    }
    const part = rest.replace(details.phone || '', '').replace(/^[^\p{L}]+|[^\p{L}]+$/gu,'');
    const labeled = cityLabel.test(part);
    const location = part.replace(cityLabel,'').split(/\s*[,،–—]\s*|\s+-\s+/);
    for (const place of location) {
      const city = cities.get(place.toLowerCase());
      if (city) { details.city ||= city; break; }
    }
    if (!details.city && (labeled || (location.length === 2 && /^(?:Palestine|Jordan|Lebanon|Egypt|UAE|USA|UK|Canada|France|Germany|Saudi Arabia|فلسطين|الأردن)$/i.test(location[1])))) {
      if (/^[\p{L}][\p{L} .’'-]{1,48}$/u.test(location[0]) && !roleWord.test(location[0])) details.city = location[0];
    }
    const title = line.replace(roleLabel,'');
    if ((roleLabel.test(line) || (index < 7 && roleWord.test(title))) &&
        /^[\p{L}][\p{L}\d .,+#&/()’'-]{1,79}$/u.test(title) && title.split(' ').length <= 9 &&
        !/\b(?:with|years?|experience|at|since|seeking)\b|(?:19|20)\d\d/i.test(title)) {
      details.profession ||= title;
    }
  }
  return details;
}

module.exports = { extractContacts };
