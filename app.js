// ============================================================
// WORLD CUP PICK'EM — app.js
// ============================================================

// Guard against this script being included/executed more than once
// (e.g. duplicate <script> tags), which would otherwise throw
// "Identifier has already been declared" on consts below.
if (window.__wcPickemAppLoaded) {
  console.warn('app.js already loaded — skipping duplicate execution.');
  throw new Error('__wc_pickem_duplicate_load__');
}
window.__wcPickemAppLoaded = true;

// Use a name that can't collide with the global `window.supabase` SDK namespace.
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let currentUser = null;
let currentProfile = null;
let allProfiles = [];
let allTeams = [];
let allPicks = [];
let draftState = null;

// ------------------------------------------------------------
// TAB NAVIGATION
// ------------------------------------------------------------
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById('panel-' + tab.dataset.tab).classList.add('active');

    if (tab.dataset.tab === 'draft') refreshDraft();
    if (tab.dataset.tab === 'standings') refreshStandings();
    if (tab.dataset.tab === 'teams') refreshTeams();
    if (tab.dataset.tab === 'admin') refreshAdmin();
  });
});

// ------------------------------------------------------------
// AUTH
// ------------------------------------------------------------
async function initAuth() {
  const { data } = await sb.auth.getSession();
  currentUser = data.session?.user || null;
  await onAuthChange();

  sb.auth.onAuthStateChange(async (_event, session) => {
    currentUser = session?.user || null;
    await onAuthChange();
  });
}

async function onAuthChange() {
  const statusEl = document.getElementById('authStatus');
  const signOutBtn = document.getElementById('signOutBtn');
  const myProfileCard = document.getElementById('myProfileCard');

  if (currentUser) {
    const { data: profile } = await sb
      .from('profiles')
      .select('*')
      .eq('id', currentUser.id)
      .maybeSingle();

    currentProfile = profile;

    statusEl.textContent = profile
      ? `Signed in as ${profile.display_name} (${profile.team_name})`
      : `Signed in as ${currentUser.email}`;
    signOutBtn.style.display = 'inline-block';

    if (profile) {
      myProfileCard.style.display = 'block';
      document.getElementById('myProfileInfo').innerHTML = renderMyProfile(profile);
    }

    document.getElementById('adminTab').style.display = profile?.is_admin ? 'inline-block' : 'none';
  } else {
    currentProfile = null;
    statusEl.textContent = 'Not signed in';
    signOutBtn.style.display = 'none';
    myProfileCard.style.display = 'none';
    document.getElementById('adminTab').style.display = 'none';
  }

  // Refresh whatever panel is currently visible
  const activeTab = document.querySelector('.tab.active')?.dataset.tab;
  if (activeTab === 'draft') refreshDraft();
  if (activeTab === 'standings') refreshStandings();
}

function renderMyProfile(profile) {
  const myPicks = allPicks.filter(p => p.profile_id === profile.id);
  let html = `<p><strong>Manager:</strong> ${escapeHtml(profile.display_name)}<br>`;
  html += `<strong>Squad name:</strong> ${escapeHtml(profile.team_name)}<br>`;
  html += `<strong>Draft position:</strong> ${profile.draft_position ?? 'Not yet assigned'}</p>`;

  if (myPicks.length) {
    html += '<p><strong>Your picks:</strong></p><ul>';
    ['high', 'medium', 'low'].forEach(tier => {
      const pick = myPicks.find(p => p.tier === tier);
      const teamName = pick ? (allTeams.find(t => t.id === pick.team_id)?.name ?? '—') : '— not yet drafted —';
      html += `<li><strong>${capitalize(tier)}:</strong> ${escapeHtml(teamName)}</li>`;
    });
    html += '</ul>';
  } else {
    html += `<p class="card-hint">You haven't drafted yet. Head to the Draft tab when it's your turn.</p>`;
  }
  return html;
}

document.getElementById('signOutBtn').addEventListener('click', async () => {
  await sb.auth.signOut();
});

// ------------------------------------------------------------
// SIGN UP
// ------------------------------------------------------------
document.getElementById('signupForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = document.getElementById('signupMsg');
  msg.textContent = '';
  msg.className = 'form-msg';

  const email = document.getElementById('suEmail').value.trim();
  const password = document.getElementById('suPassword').value;
  const displayName = document.getElementById('suDisplayName').value.trim();
  const teamName = document.getElementById('suTeamName').value.trim();

  const { data, error } = await sb.auth.signUp({ email, password });
  if (error) {
    msg.textContent = error.message;
    msg.className = 'form-msg error';
    return;
  }

  // If email confirmation is required, there may be no session yet.
  if (data.session) {
    const { error: profileError } = await sb.from('profiles').insert({
      id: data.user.id,
      display_name: displayName,
      team_name: teamName
    });
    if (profileError) {
      msg.textContent = `Account created, but profile setup failed: ${profileError.message}`;
      msg.className = 'form-msg error';
      return;
    }
    msg.textContent = 'Signed up! You can now head to the Draft tab once the draft begins.';
    msg.className = 'form-msg success';
  } else {
    msg.textContent = 'Check your email to confirm your account, then sign in.';
    msg.className = 'form-msg success';
  }
});

// ------------------------------------------------------------
// LOGIN
// ------------------------------------------------------------
document.getElementById('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = document.getElementById('loginMsg');
  msg.textContent = '';
  msg.className = 'form-msg';

  const email = document.getElementById('liEmail').value.trim();
  const password = document.getElementById('liPassword').value;

  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) {
    msg.textContent = error.message;
    msg.className = 'form-msg error';
    return;
  }
  msg.textContent = 'Signed in!';
  msg.className = 'form-msg success';

  // If the user signed up before email confirmation completed, create profile now if missing.
  const { data: existing } = await sb
    .from('profiles')
    .select('id')
    .eq('id', (await sb.auth.getUser()).data.user.id)
    .maybeSingle();

  if (!existing) {
    msg.textContent = 'Signed in — but no squad profile found. Please contact the admin.';
    msg.className = 'form-msg error';
  }
});

// ------------------------------------------------------------
// SHARED DATA LOADERS
// ------------------------------------------------------------
async function loadTeams() {
  const { data, error } = await sb.from('teams').select('*').order('tier').order('name');
  if (!error) allTeams = data;
}

async function loadProfiles() {
  const { data, error } = await sb.from('profiles')
    .select('*')
    .order('draft_position', { nullsFirst: false });
  if (!error) allProfiles = data;
}

async function loadPicks() {
  const { data, error } = await sb.from('picks').select('*').order('pick_number');
  if (!error) allPicks = data;
}

async function loadDraftState() {
  const { data, error } = await sb.from('draft_state').select('*').eq('id', 1).maybeSingle();
  if (!error) draftState = data;
}

// ------------------------------------------------------------
// DRAFT TAB
// ------------------------------------------------------------
async function refreshDraft() {
  await Promise.all([loadTeams(), loadProfiles(), loadPicks(), loadDraftState()]);

  const banner = document.getElementById('draftStatusBanner');
  const onClock = document.getElementById('onClock');
  const pickPanel = document.getElementById('pickPanel');

  if (!draftState || draftState.status === 'not_started') {
    banner.textContent = 'Draft has not started yet.';
    onClock.style.display = 'none';
    pickPanel.style.display = 'none';
  } else if (draftState.status === 'completed') {
    banner.textContent = 'Draft complete! See the board below.';
    onClock.style.display = 'none';
    pickPanel.style.display = 'none';
  } else if (draftState.status === 'paused') {
    banner.textContent = 'Draft is paused.';
    onClock.style.display = 'none';
    pickPanel.style.display = 'none';
  } else {
    const total = allProfiles.filter(p => p.draft_position).length;
    const tier = draftState.round_order[draftState.current_round - 1];
    const positionInRound = ((draftState.current_pick_number - 1) % total) + 1;
    const expectedPos = (draftState.current_round % 2 === 1)
      ? positionInRound
      : total - positionInRound + 1;
    const onClockProfile = allProfiles.find(p => p.draft_position === expectedPos);

    banner.textContent = `Round ${draftState.current_round} of ${draftState.round_order.length} — Pick #${draftState.current_pick_number}`;

    onClock.style.display = 'block';
    document.getElementById('onClockName').textContent = onClockProfile
      ? `${onClockProfile.team_name} (${onClockProfile.display_name})`
      : '—';
    document.getElementById('onClockRound').innerHTML =
      `Round ${draftState.current_round} &middot; <span id="onClockTier">${tier}</span> tier`;

    const isMyTurn = currentProfile && onClockProfile && currentProfile.id === onClockProfile.id;

    if (isMyTurn) {
      pickPanel.style.display = 'block';
      document.getElementById('pickTierLabel').textContent = tier;
      renderTeamPool(tier);
    } else {
      pickPanel.style.display = 'none';
    }
  }

  renderDraftBoard();
  renderDraftOrder();
}

function renderTeamPool(tier) {
  const pool = document.getElementById('teamPool');
  pool.innerHTML = '';

  const myTier = currentProfile
    ? allPicks.find(p => p.profile_id === currentProfile.id && p.tier === tier)
    : null;

  allTeams.filter(t => t.tier === tier).forEach(team => {
    const btn = document.createElement('button');
    btn.className = 'team-chip';
    btn.innerHTML = `<span>${escapeHtml(team.name)}</span><span class="slots">${team.draft_count}/2 drafted</span>`;
    btn.disabled = team.draft_count >= 2 || !!myTier;
    btn.addEventListener('click', () => makePick(team.id));
    pool.appendChild(btn);
  });
}

async function makePick(teamId) {
  const { error } = await sb.rpc('make_pick', { team_id_input: teamId });
  if (error) {
    alert(`Pick failed: ${error.message}`);
    return;
  }
  await refreshDraft();
}

function renderDraftBoard() {
  const tbody = document.querySelector('#draftBoardTable tbody');
  tbody.innerHTML = '';

  // Order squads by draft_position for display
  const ordered = [...allProfiles].sort((a, b) => (a.draft_position ?? 999) - (b.draft_position ?? 999));

  ordered.forEach(profile => {
    const tr = document.createElement('tr');
    if (currentProfile && profile.id === currentProfile.id) tr.classList.add('highlight-row');

    const cells = [profile.draft_position ?? '—', `${profile.team_name} (${profile.display_name})`];
    ['high', 'medium', 'low'].forEach(tier => {
      const pick = allPicks.find(p => p.profile_id === profile.id && p.tier === tier);
      const teamName = pick ? allTeams.find(t => t.id === pick.team_id)?.name : '';
      cells.push(teamName || '—');
    });

    cells.forEach(c => {
      const td = document.createElement('td');
      td.textContent = c;
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
}

function renderDraftOrder() {
  const list = document.getElementById('draftOrderList');
  list.innerHTML = '';

  const ordered = [...allProfiles]
    .filter(p => p.draft_position)
    .sort((a, b) => a.draft_position - b.draft_position);

  if (!ordered.length) {
    list.innerHTML = '<li>Draft order not yet assigned.</li>';
    return;
  }

  const total = ordered.length;
  let currentExpectedPos = null;
  if (draftState && draftState.status === 'in_progress') {
    const positionInRound = ((draftState.current_pick_number - 1) % total) + 1;
    currentExpectedPos = (draftState.current_round % 2 === 1)
      ? positionInRound
      : total - positionInRound + 1;
  }

  ordered.forEach(profile => {
    const li = document.createElement('li');
    if (profile.draft_position === currentExpectedPos) li.classList.add('current');
    li.innerHTML = `<span><span class="pos">${profile.draft_position}.</span> ${escapeHtml(profile.team_name)}</span><span>${escapeHtml(profile.display_name)}</span>`;
    list.appendChild(li);
  });
}

// ------------------------------------------------------------
// STANDINGS TAB
// ------------------------------------------------------------
async function refreshStandings() {
  const { data: leaderboard, error } = await sb
    .from('leaderboard')
    .select('*')
    .order('total_points', { ascending: false });

  const tbody = document.querySelector('#standingsTable tbody');
  tbody.innerHTML = '';

  if (!error && leaderboard) {
    leaderboard.forEach((row, i) => {
      const tr = document.createElement('tr');
      if (currentProfile && row.profile_id === currentProfile.id) tr.classList.add('highlight-row');
      [i + 1, row.team_name, row.display_name, Number(row.total_points)].forEach(v => {
        const td = document.createElement('td');
        td.textContent = v;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  }

  // Recent finished matches with points
  await loadTeams();
  const { data: matches } = await sb
    .from('matches')
    .select('*')
    .eq('status', 'finished')
    .order('match_date', { ascending: false })
    .limit(15);

  const { data: scoringEvents } = await sb.from('scoring_events').select('*');

  const resultsBody = document.querySelector('#resultsTable tbody');
  resultsBody.innerHTML = '';

  (matches || []).forEach(m => {
    const home = allTeams.find(t => t.id === m.home_team_id)?.name ?? '—';
    const away = allTeams.find(t => t.id === m.away_team_id)?.name ?? '—';
    const events = (scoringEvents || []).filter(se => se.match_id === m.id);

    const pointsSummary = events.length
      ? events.map(se => {
          const profile = allProfiles.find(p => p.id === se.profile_id);
          const team = allTeams.find(t => t.id === se.team_id)?.name;
          return `${profile?.team_name ?? '?'} +${Number(se.points)} (${team})`;
        }).join(', ')
      : '—';

    const tr = document.createElement('tr');
    [`${home} vs ${away}`, `${m.home_score} – ${m.away_score}`, pointsSummary].forEach(v => {
      const td = document.createElement('td');
      td.textContent = v;
      tr.appendChild(td);
    });
    resultsBody.appendChild(tr);
  });
}

// ------------------------------------------------------------
// TEAMS TAB
// ------------------------------------------------------------
async function refreshTeams() {
  await Promise.all([loadTeams(), loadProfiles(), loadPicks()]);

  const container = document.getElementById('tierColumns');
  container.innerHTML = '';

  ['high', 'medium', 'low'].forEach(tier => {
    const col = document.createElement('div');
    col.className = `tier-col tier-${tier}`;

    const header = document.createElement('div');
    header.className = 'tier-col-header';
    header.textContent = `${capitalize(tier)} tier`;
    col.appendChild(header);

    allTeams.filter(t => t.tier === tier).forEach(team => {
      const row = document.createElement('div');
      row.className = 'tier-team';

      const drafters = allPicks
        .filter(p => p.team_id === team.id)
        .map(p => allProfiles.find(pr => pr.id === p.profile_id)?.team_name)
        .filter(Boolean);

      row.innerHTML = `<span>${escapeHtml(team.name)}</span><span class="drafted-by">${drafters.length ? escapeHtml(drafters.join(', ')) : 'undrafted'}</span>`;
      col.appendChild(row);
    });

    container.appendChild(col);
  });
}

// ------------------------------------------------------------
// ADMIN TAB
// ------------------------------------------------------------
async function refreshAdmin() {
  await loadDraftState();
  document.getElementById('adminDraftStatus').textContent = draftState?.status ?? '—';
}

document.getElementById('assignPositionsBtn').addEventListener('click', async () => {
  const msg = document.getElementById('adminMsg');
  const { error } = await sb.rpc('assign_draft_positions');
  msg.textContent = error ? error.message : 'Draft positions assigned.';
  msg.className = error ? 'form-msg error' : 'form-msg success';
  await refreshAdmin();
});

document.getElementById('startDraftBtn').addEventListener('click', async () => {
  const msg = document.getElementById('adminMsg');
  const { error } = await sb.from('draft_state').update({ status: 'in_progress' }).eq('id', 1);
  msg.textContent = error ? error.message : 'Draft started.';
  msg.className = error ? 'form-msg error' : 'form-msg success';
  await refreshAdmin();
});

document.getElementById('pauseDraftBtn').addEventListener('click', async () => {
  const msg = document.getElementById('adminMsg');
  await loadDraftState();
  const newStatus = draftState.status === 'paused' ? 'in_progress' : 'paused';
  const { error } = await sb.from('draft_state').update({ status: newStatus }).eq('id', 1);
  msg.textContent = error ? error.message : `Draft is now ${newStatus}.`;
  msg.className = error ? 'form-msg error' : 'form-msg success';
  await refreshAdmin();
});

// ------------------------------------------------------------
// REALTIME SUBSCRIPTIONS
// Keep the draft board and standings live without manual refresh.
// ------------------------------------------------------------
function setupRealtime() {
  sb.channel('public:picks')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'picks' }, () => {
      if (document.getElementById('panel-draft').classList.contains('active')) refreshDraft();
    })
    .subscribe();

  sb.channel('public:draft_state')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'draft_state' }, () => {
      if (document.getElementById('panel-draft').classList.contains('active')) refreshDraft();
    })
    .subscribe();

  sb.channel('public:matches')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'matches' }, () => {
      if (document.getElementById('panel-standings').classList.contains('active')) refreshStandings();
    })
    .subscribe();

  sb.channel('public:scoring_events')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'scoring_events' }, () => {
      if (document.getElementById('panel-standings').classList.contains('active')) refreshStandings();
    })
    .subscribe();
}

// ------------------------------------------------------------
// UTILITIES
// ------------------------------------------------------------
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str ?? '';
  return div.innerHTML;
}

function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ------------------------------------------------------------
// INIT
// ------------------------------------------------------------
(async function init() {
  await initAuth();
  await refreshTeams();
  setupRealtime();
})();
