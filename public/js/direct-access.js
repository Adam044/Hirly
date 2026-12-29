(() => {
  const params = new URLSearchParams(location.search);
  const job = params.get('job_id') || params.get('jobId');
  if (params.get('mode') !== 'direct' || !job) return;

  const pilot = document.currentScript.dataset.view === 'pilot';
  const gate = document.createElement('dialog');
  gate.id = 'secureAccessGate';
  gate.lang = 'en';
  gate.dir = 'ltr';
  gate.setAttribute('aria-labelledby', 'accessTitle');
  gate.innerHTML = `
    <div class="access-bar">
      <div class="access-brand"><img src="/assets/logo.jpg" alt="Hirly"></div>
      <a href="https://wa.me/970594444403" target="_blank" rel="noopener noreferrer">
        Contact support
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 15 15 5M5 5h10v10"/></svg>
      </a>
    </div>
    <div class="access-body">
      <form novalidate>
        <h1 id="accessTitle">${pilot ? 'Candidate analysis' : 'Review applicants'}</h1>
        <p>Enter the password for this review link.</p>
        <label for="directAccessKey">Password</label>
        <div class="access-field">
          <input id="directAccessKey" type="password" autocomplete="current-password" required
            autocapitalize="off" spellcheck="false" aria-describedby="accessErrorMessage">
          <button id="accessVisibility" type="button" aria-label="Show password">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M2 12Q6 5 12 5T22 12Q18 19 12 19T2 12Z"/><circle cx="12" cy="12" r="3"/>
              <path class="access-slash" d="M3 3 21 21"/>
            </svg>
          </button>
        </div>
        <p id="accessErrorMessage" role="alert"></p>
        <button id="verifyAccessBtn" type="submit">Continue</button>
        <p class="access-help">Missing the password? Ask the sender for it.</p>
      </form>
    </div>`;
  if (matchMedia('(pointer: fine)').matches) gate.querySelector('input').autofocus = true;
  document.body.append(gate);
  gate.addEventListener('cancel', event => event.preventDefault());

  const field = gate.querySelector('input');
  const toggle = gate.querySelector('#accessVisibility');
  const submit = gate.querySelector('#verifyAccessBtn');
  const error = gate.querySelector('#accessErrorMessage');
  toggle.onclick = () => {
    const reveal = field.type === 'password';
    field.type = reveal ? 'text' : 'password';
    toggle.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
    field.focus();
  };
  function feedback(message, invalid = false) {
    field.setAttribute('aria-invalid', String(invalid));
    error.textContent = message;
    if (invalid) field.focus();
  }
  field.oninput = () => feedback('');
  gate.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const accessKey = field.value.trim();
    if (!accessKey) return feedback('Enter your password.', true);
    feedback('');
    submit.disabled = true;
    submit.textContent = 'Checking…';
    try {
      const response = await fetch('/api/jobs/' + encodeURIComponent(job) + '/verify-access', {
        method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ accessKey })
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result.success) {
        location.reload();
        return;
      }
      if (response.status === 429) feedback('Too many attempts. Please try again later.');
      else if ([401,403,404].includes(response.status)) feedback('Check the password or ask the sender if this link is still active.', true);
      else feedback('We couldn’t verify your password. Please try again.');
    } catch {
      feedback('Check your connection and try again.');
    }
    submit.disabled = false;
    submit.textContent = 'Continue';
  };
})();
