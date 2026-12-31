(() => {
  const $ = (id) => document.getElementById(id);
  const backdrop = $('login-backdrop');
  const card = $('login-card');
  const form = $('login-form');
  const userInput = $('login-username');
  const passInput = $('login-password');
  const togglePass = $('toggle-pass');
  const errBox = $('login-error');
  const errText = $('login-error-text');
  const submitBtn = $('login-submit');
  const submitLabel = $('login-submit-label');
  let authed = false;
  let submitting = false;

  const track = $('filmstrip-track');
  if (track) {
    const clones = Array.from(track.children).map((el) => el.cloneNode(true));
    clones.forEach((el) => { el.setAttribute('aria-hidden', 'true'); track.appendChild(el); });
  }

  const nav = $('site-nav');
  const onScroll = () => { if (nav) nav.classList.toggle('scrolled', window.scrollY > 18); };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (en.isIntersecting) { en.target.classList.add('in-view'); io.unobserve(en.target); }
      });
    }, { threshold: 0.12 });
    document.querySelectorAll('.reveal').forEach((el) => io.observe(el));
  } else {
    document.querySelectorAll('.reveal').forEach((el) => el.classList.add('in-view'));
  }

  const stage = $('stage-wrap');
  const heroVis = $('hero-visual');
  const finePointer = window.matchMedia && window.matchMedia('(pointer: fine)').matches;
  const noMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (stage && heroVis && finePointer && !noMotion) {
    heroVis.addEventListener('pointermove', (e) => {
      const r = heroVis.getBoundingClientRect();
      const nx = (e.clientX - r.left) / r.width - 0.5;
      const ny = (e.clientY - r.top) / r.height - 0.5;
      stage.style.setProperty('--ry', `${-6 + nx * 7}deg`);
      stage.style.setProperty('--rx', `${3 - ny * 6}deg`);
    });
    heroVis.addEventListener('pointerleave', () => {
      stage.style.setProperty('--ry', '-6deg');
      stage.style.setProperty('--rx', '3deg');
    });
  }

  function setAuthedUI(isAuthed, username) {
    authed = !!isAuthed;
    const ctaLabel = authed ? 'Open Studio' : 'Enter the Studio';
    document.querySelectorAll('[data-cta-label]').forEach((el) => { el.textContent = ctaLabel; });
    document.querySelectorAll('.btn-nav-cta').forEach((el) => { el.textContent = authed ? 'Open Studio' : 'Sign in'; });
    const fs = $('footer-status');
    if (fs && authed) fs.textContent = `Signed in as ${username || 'TechLIT'} · Session active on this browser`;
  }

  function cleanLoginUrlParam() {
    try {
      const u = new URL(window.location.href);
      if (u.pathname === '/login') u.pathname = '/';
      if (u.searchParams.has('login')) {
        u.searchParams.delete('login');
        const s = u.searchParams.toString();
        u.search = s ? `?${s}` : '';
      }
      window.history.replaceState({}, '', u.pathname + u.search + u.hash);
    } catch {}
  }

  function showError(msg) {
    if (errText) errText.textContent = msg || 'Invalid username or password';
    if (errBox) errBox.classList.remove('is-hidden');
    if (card) {
      card.classList.remove('shake');
      void card.offsetWidth;
      card.classList.add('shake');
    }
  }

  function clearError() {
    if (errBox) errBox.classList.add('is-hidden');
    if (errText) errText.textContent = '';
  }

  function openLogin() {
    clearError();
    if (backdrop) backdrop.classList.remove('is-hidden');
    document.body.style.overflow = 'hidden';
    const u = userInput ? userInput.value.trim() : '';
    setTimeout(() => {
      if (u && passInput) passInput.focus();
      else if (userInput) userInput.focus();
    }, 50);
  }

  function closeLogin() {
    if (submitting) return;
    if (backdrop) backdrop.classList.add('is-hidden');
    document.body.style.overflow = '';
    cleanLoginUrlParam();
  }

  document.querySelectorAll('[data-enter-studio]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (authed) window.location.href = '/studio';
      else openLogin();
    });
  });
  document.querySelectorAll('a[href="/login"]').forEach((a) => {
    a.addEventListener('click', (e) => { e.preventDefault(); openLogin(); });
  });

  if ($('login-close')) $('login-close').addEventListener('click', closeLogin);
  if (backdrop) backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) closeLogin(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && backdrop && !backdrop.classList.contains('is-hidden')) closeLogin();
  });

  if (togglePass) {
    togglePass.addEventListener('click', () => {
      if (!passInput) return;
      const show = passInput.type === 'password';
      passInput.type = show ? 'text' : 'password';
      togglePass.textContent = show ? 'Hide' : 'Show';
      togglePass.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
  }

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (submitting) return;
      const username = userInput ? userInput.value.trim() : '';
      const password = passInput ? passInput.value : '';
      if (!username || !password) {
        showError('Enter both username and password.');
        return;
      }
      submitting = true;
      clearError();
      if (submitBtn) submitBtn.disabled = true;
      if (submitLabel) submitLabel.textContent = 'Checking credentials…';
      try {
        const res = await fetch('/api/v1/auth/login', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password }),
        });
        let data = {};
        try { data = await res.json(); } catch {}
        if (res.ok && data && data.ok) {
          setAuthedUI(true, data.username || username);
          if (submitLabel) submitLabel.textContent = 'Signed in — opening Studio…';
          window.location.assign('/studio');
          return;
        }
        const msg = (data && (data.detail || data.message)) || (res.status === 401 ? 'Invalid username or password.' : `Sign in failed (HTTP ${res.status})`);
        showError(msg);
        if (passInput) { passInput.focus(); passInput.select(); }
      } catch {
        showError('Could not reach the studio server — check that it is running.');
      } finally {
        submitting = false;
        if (submitBtn) submitBtn.disabled = false;
        if (submitLabel) submitLabel.textContent = 'Sign in & enter Studio';
      }
    });
  }

  (async () => {
    let session = { authenticated: false };
    try {
      const r = await fetch('/api/v1/auth/session', { credentials: 'same-origin', cache: 'no-store' });
      if (r.ok) session = await r.json();
    } catch {}
    setAuthedUI(!!session.authenticated, session.username);
    const params = new URLSearchParams(window.location.search);
    const wantLogin = params.get('login') === '1' || window.location.pathname === '/login';
    if (wantLogin && session.authenticated) {
      window.location.replace('/studio');
      return;
    }
    if (wantLogin) openLogin();
  })();
})();
