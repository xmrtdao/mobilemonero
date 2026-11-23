  // ── API helper: add x-api-key to bypass Cloudflare Access on tunnel ──
  const API_KEY = '${relayApiKey}';
  window.apiFetch = function(url, opts) {
    opts = opts || {};
    opts.headers = opts.headers || {};
    opts.headers['x-api-key'] = API_KEY;
    opts.headers['x-agent-id'] = 'dashboard';
    return fetch(url, opts);
  };

  // ── Quarterdeck Supervisor Watch ──
  function updateQDSupervisor() {
      apiFetch('/api/supervisor/status').then(r=>r.json()).then(d => {
        const up = d.services.filter(s => s.healthy).length;
        const down = d.services.filter(s => !s.healthy).length;
        const flapping = d.services.filter(s => s.flapping).map(s => s.name);
        const taskIssues = d.tasks.filter(t => t.missed > 0 || (t.ageHours > 30));
        const el = function(id) { return document.getElementById(id); };
        const supEl = el('qds-supervisor');
        if (supEl) supEl.textContent = d.supervisor.alive ? '🟢 Online (pid ' + d.supervisor.pid + ')' : '🟡 Task Scheduler (--once mode)';
        if (supEl) supEl.style.color = d.supervisor.alive ? '#8FC97A' : '#DC8A1E';
        const upEl = el('qds-services-up');
        if (upEl) upEl.textContent = up + '/' + d.services.length;
        if (upEl) upEl.style.color = up === d.services.length ? '#8FC97A' : '#DC8A1E';
        const downEl = el('qds-services-down');
        if (downEl) downEl.textContent = down > 0 ? down : '0';
        if (downEl) downEl.style.color = down > 0 ? '#E4695A' : '#8FC97A';
        const flapEl = el('qds-flapping');
        if (flapEl) flapEl.textContent = flapping.length > 0 ? flapping.join(', ') : 'none';
        if (flapEl) flapEl.style.color = flapping.length > 0 ? '#E4695A' : '#8FC97A';
        const taskEl = el('qds-task-issues');
        if (taskEl) taskEl.textContent = taskIssues.length > 0 ? taskIssues.length + ' issue(s)' : 'none';
        if (taskEl) taskEl.style.color = taskIssues.length > 0 ? '#DC8A1E' : '#8FC97A';
        const checkEl = el('qds-last-check');
        if (checkEl) checkEl.textContent = new Date(d.checkedAt).toLocaleTimeString();

        // ── Consolidated stack health score (from /api/supervisor/status health block) ──
        const healthEl = el('qds-health-score');
        if (healthEl && d.health) {
          const sc = d.health.score;
          const st = d.health.status;
          const color = sc >= 80 ? '#8FC97A' : sc >= 50 ? '#DC8A1E' : '#E4695A';
          healthEl.textContent = sc + '/100 (' + st + ')';
          healthEl.style.color = color;
        } else if (healthEl) {
          healthEl.textContent = 'n/a';
          healthEl.style.color = '#9AA091';
        }

        // ── Consolidated services tracker (per-service up/down chips) ──
        const svcTrackerEl = el('qds-services-tracker');
        if (svcTrackerEl) {
          if (!d.services || d.services.length === 0) {
            svcTrackerEl.innerHTML = '<span style="color:#9AA091;">no services</span>';
          } else {
            svcTrackerEl.innerHTML = d.services.map(function(s){
              const ok = s.healthy;
              const c = ok ? '#8FC97A' : '#E4695A';
              const dot = ok ? '●' : '○';
              return '<span style="color:' + c + ';margin-right:6px;white-space:nowrap;" title="' + s.name + (s.pid ? ' (pid ' + s.pid + ')' : '') + '">' + dot + ' ' + s.name + '</span>';
            }).join('');
          }
        }
        // ── Status strip ──────────────────────────────────────────────────
        // Mirrors the four headline readouts above the fold. Same payload, same
        // numbers, separate ids (ss-*) so the strip and the Campus Watch panel
        // can never disagree by being updated from different sources.
        const ssUp = el('ss-up'), ssHealth = el('ss-health'),
              ssDown = el('ss-down'), ssChecked = el('ss-checked');
        if (ssUp) {
          ssUp.textContent = up + '/' + d.services.length;
          ssUp.style.color = up === d.services.length ? '#8FC97A' : '#DC8A1E';
        }
        if (ssHealth) {
          const sc = d.health ? d.health.score : null;
          ssHealth.textContent = sc === null ? 'n/a' : sc + '/100';
          ssHealth.style.color = sc === null ? '#9AA091' : (sc >= 80 ? '#8FC97A' : sc >= 50 ? '#DC8A1E' : '#E4695A');
        }
        if (ssDown) {
          ssDown.textContent = String(down);
          ssDown.style.color = down > 0 ? '#E4695A' : '#8FC97A';
        }
        if (ssChecked) {
          ssChecked.textContent = d.checkedAt ? new Date(d.checkedAt).toLocaleTimeString() : '-';
        }

        // Hand the same payload to the restart control, so its rows come from
        // the supervisor's real service list rather than a second one written
        // out here. That mirror drifted once already.
        QD_RESTART.note(d);
      }).catch(() => {
        const el = function(id) { return document.getElementById(id); };
        const supEl = el('qds-supervisor');
        if (supEl) supEl.textContent = '○ offline';
        if (supEl) supEl.style.color = '#9AA091';
        // The strip must not keep showing the last good reading when the poll
        // itself is failing. A stale green "14/14" on a dead poll is worse than
        // an honest dash: it says everything is fine precisely when we cannot
        // tell.
        ['ss-up', 'ss-health', 'ss-down'].forEach(function (id) {
          const n = el(id); if (n) { n.textContent = '—'; n.style.color = '#E4695A'; }
        });
        const cEl = el('ss-checked'); if (cEl) { cEl.textContent = 'no answer'; cEl.style.color = '#E4695A'; }
        QD_RESTART.note(null);
              });
          }

          setTimeout(function() { updateQDSupervisor(); setInterval(updateQDSupervisor, 10000); }, 0);

  // ── Owner restart control ─────────────────────────────────────────────────
  // The supervisor's powers, in the page. POST /api/supervisor/restart sends
  // SIGTERM to a service's child process; the supervisor respawns it.
  //
  // SUCCESS IS A NEW PID, NOT healthy:true. A flapping service reports healthy
  // without ever having restarted, and "absence of a complaint is not evidence"
  // has been the lesson of this whole system. The row goes green only when the
  // pid actually changed.
  const QD_RESTART = (function () {
    // These take the stack down, so they ask first. Everything else is a single
    // service and a stray click costs one service.
    const DANGEROUS = {
      'relay': 'Restarting the relay drops this page — you will be disconnected and it will reconnect on its own. Every other service stays up.',
      'pg': 'Postgres is the database the whole campus runs on. Agents, chat, tasks and jobs all fail until it comes back.',
      'local-sb': 'The local edge-function REST layer (local-sb) is what fifteen files call. They fail until it comes back.',
    };
    const POLL_MS = 700;
    // The supervisor sleeps 30s between ticks and only starts a dead EXTERNAL
    // service on the tick AFTER it notices the death, so a restart takes up to
    // two ticks plus process startup. The first version of this waited 60s and
    // therefore showed a red "pid never changed" on roughly half of all
    // restarts — while the service was in fact coming back. 150s is two ticks
    // with room for a slow spawn.
    const TIMEOUT_MS = 150000;
    const TICK_SECONDS = 30;
    const RESET_DONE_MS = 5000;
    const RESET_FAIL_MS = 9000;

    let status = null;
    const rows = new Map();     // service name -> row record
    const inFlight = new Set();

    function makeRow(name) {
      const row = document.createElement('div');
      row.className = 'qd-svc';
      row.dataset.svc = name;
      row.innerHTML =
        '<span class="qd-dot"></span>' +
        '<span class="qd-name"></span>' +
        '<span class="qd-pid"></span>' +
        '<span class="qd-bar"><i></i></span>' +
        '<span class="qd-state"></span>' +
        '<button class="qd-btn" type="button">Restart</button>';
      const rec = {
        name: name, row: row,
        dot: row.querySelector('.qd-dot'),
        nameEl: row.querySelector('.qd-name'),
        pidEl: row.querySelector('.qd-pid'),
        bar: row.querySelector('.qd-bar'),
        state: row.querySelector('.qd-state'),
        btn: row.querySelector('.qd-btn'),
        phase: 'idle', msg: '', resetTimer: null
      };
      rec.btn.addEventListener('click', function () { doRestart(name); });
      return rec;
    }

    // Repaint a row from cached status + its own phase. Never rebuilds the DOM,
    // so a click in progress is never interrupted.
    function paint(rec) {
      const svc = status ? (status.services || []).find(function (s) { return s.name === rec.name; }) : null;
      const healthy = svc ? !!svc.healthy : false;
      rec.dot.className = 'qd-dot' + (healthy ? ' ok' : ' bad');
      rec.nameEl.textContent = rec.name;
      rec.nameEl.title = DANGEROUS[rec.name] ? 'stack-critical: confirms before restarting' : rec.name;
      rec.pidEl.textContent = (svc && svc.pid) ? String(svc.pid) : '—';
      rec.pidEl.title = (svc && svc.pid) ? 'pid ' + svc.pid : 'no pid recorded';
      rec.row.classList.toggle('danger', !!DANGEROUS[rec.name]);
      rec.row.classList.toggle('busy', rec.phase === 'work');
      rec.row.classList.toggle('done', rec.phase === 'done');
      rec.row.classList.toggle('fail', rec.phase === 'fail');
      rec.btn.disabled = (rec.phase !== 'idle');
      rec.btn.textContent = (rec.phase === 'idle') ? 'Restart' : '…';
      rec.state.className = 'qd-state' + ((rec.phase !== 'idle') ? ' ' + rec.phase : '');
      rec.state.textContent = rec.msg;
      rec.bar.classList.toggle('show', rec.phase !== 'idle');
    }

    function render() {
      const host = document.getElementById('qds-restart-list');
      if (!host) return;
      if (!status || !status.services || !status.services.length) {
        if (host.dataset.state !== 'empty') {
          host.innerHTML = '<div style="color:#9AA091;font-size:0.6rem;">no supervised services reported</div>';
          host.dataset.state = 'empty';
          rows.forEach(function (rec) { rec.row.remove(); });
          rows.clear();
        }
        return;
      }
      // Clear whatever placeholder is in the host the first time rows arrive —
      // the server-rendered "loading services…", or the "no services" note if a
      // poll blipped. Previously only the empty path cleared anything, so the
      // placeholder sat above the finished list for the life of the page.
      if (host.dataset.state !== 'list') {
        host.innerHTML = '';
        host.dataset.state = 'list';
      }

      const names = status.services.map(function (s) { return s.name; });
      // Drop rows for services the supervisor stopped reporting, so a renamed or
      // removed service cannot leave a button that signals a stale pid.
      rows.forEach(function (rec, n) {
        if (names.indexOf(n) === -1) { rec.row.remove(); rows.delete(n); }
      });
      names.forEach(function (n) {
        let rec = rows.get(n);
        if (!rec) { rec = makeRow(n); rows.set(n, rec); }
        // appendChild moves an existing node, so this also enforces order
        // without rebuilding anything.
        host.appendChild(rec.row);
      });
      rows.forEach(paint);
    }

    function scheduleReset(rec, phase, delay) {
      if (rec.resetTimer) clearTimeout(rec.resetTimer);
      rec.resetTimer = setTimeout(function () {
        if (inFlight.has(rec.name)) return;
        rec.phase = 'idle'; rec.msg = ''; paint(rec);
      }, delay);
    }

    async function doRestart(name) {
      if (inFlight.has(name)) return;
      const rec = rows.get(name);
      if (!rec) return;
      const svc = status ? (status.services || []).find(function (s) { return s.name === name; }) : null;
      const oldPid = svc ? (svc.pid || null) : null;

      if (DANGEROUS[name]) {
        const ok = window.confirm(
          DANGEROUS[name] + '\n\nRestart ' + name + ' now?'
        );
        if (!ok) return;
      }

      inFlight.add(name);
      if (rec.resetTimer) { clearTimeout(rec.resetTimer); rec.resetTimer = null; }
      rec.phase = 'work'; rec.msg = 'signalling…'; paint(rec);

      let accepted = false, why = '';
      try {
        const res = await window.apiFetch('/api/supervisor/restart', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ service: name })
        });
        let body = {};
        try { body = await res.json(); } catch (e) { body = {}; }
        if (!res.ok) {
          why = body.error || ('HTTP ' + res.status);
        } else {
          accepted = true;
          // Say what actually happened: the action is QUEUED. The supervisor
          // drains it on its next tick. Claiming "restarting" here would be a
          // promise the relay has not made yet.
          rec.msg = body.warning
            ? 'queued · ' + body.warning
            : 'queued · supervisor ticks every ' + TICK_SECONDS + 's';
        }
      } catch (e) {
        // Restarting the relay drops the connection this fetch is riding on.
        // That is the expected outcome of the button, not a failure — keep
        // polling and let the page reconnect on its own.
        rec.msg = 'page dropped · reconnecting';
      }
      paint(rec);

      if (!accepted) {
        rec.phase = 'fail'; rec.msg = why || 'could not signal the service'; paint(rec);
        inFlight.delete(name);
        scheduleReset(rec, 'fail', RESET_FAIL_MS);
        return;
      }

      const deadline = Date.now() + TIMEOUT_MS;
      const tick = async function () {
        if (Date.now() > deadline) {
          rec.phase = 'fail';
          // Name the likely reason rather than just "failed". A queued restart
          // that never produced a new pid is usually the supervisor log, not the
          // button.
          rec.msg = 'no new pid in ' + Math.round(TIMEOUT_MS / 1000) + 's — check the supervisor log';
          paint(rec); inFlight.delete(name);
          scheduleReset(rec, 'fail', RESET_FAIL_MS);
          return;
        }
        let snap = null;
        try { snap = await (await window.apiFetch('/api/supervisor/status')).json(); }
        catch (e) { snap = null; }
        if (snap && snap.services) {
          status = snap;                       // keep the shared cache fresh
          const now = snap.services.find(function (s) { return s.name === name; });
          const newPid = now ? (now.pid || null) : null;
          if (newPid && newPid !== oldPid) {
            rec.phase = 'done';
            rec.msg = 'restarted · pid ' + newPid;
            paint(rec); inFlight.delete(name);
            scheduleReset(rec, 'done', RESET_DONE_MS);
            render();                          // chips and dots agree immediately
            return;
          }
          if (now && !now.healthy) { rec.msg = 'down · supervisor is respawning'; paint(rec); }
        }
        setTimeout(tick, POLL_MS);
      };
      setTimeout(tick, POLL_MS);
    }

    return {
      note: function (payload) { status = payload; render(); }
    };
  })();

  // ── Security Tile — band, CAC tier, access ──
  //
  // The three CAC counters are NOT written here. This endpoint reports
  // `registry_agents.cac_tier`, which disagrees with `cac_credentials` for
  // several agents (builder, sovereign, trib, global-communicator). The
  // credential is the record with a status and an expiry, so it wins, and the
  // trust-history fetch owns these three rows. Writing the registry numbers
  // here would overwrite the correct ones twice a minute.
  function updateQDSSecurity() {
    apiFetch('/api/cuttlefishclaws/trust-network', { signal: AbortSignal.timeout(25000) }).then(r=>r.json()).then(d => {
      var agents = d.agents || d.nodes || [];
      var total = agents.length;
      var trusted = 0, cautious = 0, banned = 0;
      var topScore = 0, topName = '—', lowScore = 100, lowName = '—';
      var ialCount = {};
      agents.forEach(function(a) {
        var s = a.trustScore !== undefined ? a.trustScore : 50;
        if (s >= 80) trusted++;
        else if (s >= 40) cautious++;
        else banned++;
        if (s > topScore) { topScore = s; topName = a.name || '?'; }
        if (s < lowScore) { lowScore = s; lowName = a.name || '?'; }
        if (a.ial) ialCount[a.ial] = (ialCount[a.ial] || 0) + 1;
      });
      var el = function(id) { return document.getElementById(id); };
      // The IAL level used to be a hardcoded "IAL2" that no script ever
      // wrote. It is a real field on the registry, so it is read now — and
      // it says what the fleet's level actually is, not what it was assumed
      // to be.
      if (el('sec-ial')) {
        var bestIal = null, bestCount = 0;
        for (var ial in ialCount) {
          if (ialCount[ial] > bestCount) { bestCount = ialCount[ial]; bestIal = ial; }
        }
        el('sec-ial').textContent = bestIal ? bestIal + ' (' + bestCount + ' agents)' : '—';
        el('sec-ial').style.color = bestIal ? '#fbbf24' : '#9AA091';
      }
      if (el('sec-agent-count')) el('sec-agent-count').textContent = total;
      if (el('sec-trusted')) el('sec-trusted').textContent = trusted;
      if (el('sec-cautious')) el('sec-cautious').textContent = cautious;
      if (el('sec-banned')) el('sec-banned').textContent = banned;
      if (el('sec-top-agent')) el('sec-top-agent').textContent = topName + ' (' + topScore.toFixed(1) + ')';
      if (el('sec-low-agent')) el('sec-low-agent').textContent = lowName + ' (' + lowScore.toFixed(1) + ')';
      if (el('sec-tg-status')) { el('sec-tg-status').textContent = '● online'; el('sec-tg-status').style.color = '#8FC97A'; }
    }).catch(function() {
      var el = function(id) { return document.getElementById(id); };
      if (el('sec-tg-status')) { el('sec-tg-status').textContent = '○ offline'; el('sec-tg-status').style.color = '#9AA091'; }
    });
    apiFetch('/api/cuttlefishclaws/university/cert-holders', { signal: AbortSignal.timeout(25000) }).then(function(r){return r.json();}).then(function(certData) {
          var certs = certData.certHolders || certData.holders || certData.certs || [];
          if (!Array.isArray(certs)) certs = [];
          var el = function(id) { return document.getElementById(id); };
          if (el('sec-cert-count')) el('sec-cert-count').textContent = certs.length + ' issued';
          if (el('sec-uni-status')) el('sec-uni-status').textContent = '● ' + certs.length + ' graduates';
        }).catch(function() {
      var el = function(id) { return document.getElementById(id); };
      if (el('sec-cert-count')) el('sec-cert-count').textContent = 'unavailable';
      if (el('sec-uni-status')) el('sec-uni-status').textContent = '○ offline';
    });
  }
  setTimeout(function() { updateQDSSecurity(); setInterval(updateQDSSecurity, 30000); }, 500);

  // ── Activity Log (centralized log viewer) ───────────────────────────────
  //
  // The row format changed on 2026-10-22, and the reason was that the log
  // was showing "unknown" for a third of its rows and nothing else about
  // them. The endpoint now resolves the actor (an agent when one is known,
  // a classified client when one is not) and returns the metadata, so each
  // row can show what it was, who did it, how long it took and what it
  // returned. "unknown" is not an acceptable answer to "who did this".
  function activityColor(type, status) {
    if (type === 'fleet_message' || type === 'fleet-chat') return '#A98AD6';
    if (type === 'ai_chat') return '#8FC97A';
    if (type === 'system_health_check') return status === 'completed' ? '#8FC97A' : '#E4695A';
    if (type === 'rate_limit' || type === 'auth_failure' || type === 'slow_request') return '#DC8A1E';
    if (type === 'db_error' || type === 'email_error' || type === 'fleet_error' || type === 'memory_error'
        || type === 'kg_error' || type === 'system_error' || type === 'http_error' || type === 'tool_failed') return '#E4695A';
    if (type === 'ollama_error' || type === 'mesh_rejection') return '#DC8A1E';
    if (type === 'cron_execution') return '#E4BB3A';
    if (type === 'edge_function') return '#63C7D4';
    if (type === 'tool_execution' || type === 'tool_success' || type === 'tool_running' || type === 'tool_pending') return '#B9BEB0';
    if (status === 'failed' || status === 'error') return '#E4695A';
    if (status === 'success' || status === 'completed') return '#8FC97A';
    if (status === 'in_progress' || status === 'pending' || status === 'warning') return '#DC8A1E';
    return '#63C7D4';
  }
  function activityIcon(type, status) {
    if (type === 'fleet_message' || type === 'fleet-chat') return '📨';
    if (type === 'ai_chat') return '💬';
    if (type === 'system_health_check') return '🏥';
    if (type === 'daemon_scan') return '🔍';
    if (type === 'rate_limit') return '🚦';
    if (type === 'auth_failure') return '🔑';
    if (type === 'db_error') return '🗄️';
    if (type === 'email_error') return '📧';
    if (type === 'fleet_error') return '📡';
    if (type === 'memory_error') return '🧠';
    if (type === 'ollama_error') return '🤖';
    if (type === 'kg_error') return '🕸️';
    if (type === 'mesh_rejection') return '🌐';
    if (type === 'system_error') return '💥';
    if (type === 'http_error') return '❌';
    if (type === 'tool_failed') return '❌';
    if (type === 'cron_execution') return '⏱';
    if (type === 'edge_function') return '⚡';
    if (type === 'tool_execution' || type === 'tool_success') return '🔧';
    if (type === 'api_call') return '·';
    if (type === 'slow_request') return '🐢';
    if (status === 'failed' || status === 'error') return '❌';
    if (status === 'success' || status === 'completed') return '✅';
    return '●';
  }
  function activityAge(iso) {
    if (!iso) return '';
    var s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return s + 's';
    if (s < 3600) return Math.floor(s / 60) + 'm';
    if (s < 86400) return Math.floor(s / 3600) + 'h';
    return Math.floor(s / 86400) + 'd';
  }
  function activityRow(a) {
    var type = a.activity_type || 'system';
    var status = a.status || 'info';
    var title = (a.title || a.description || type).slice(0, 90);
    var color = activityColor(type, status);
    var icon = activityIcon(type, status);
    var actor = a.actor || a.agent_id || '—';
    var bits = [];
    if (a.status_code) bits.push(a.status_code);
    if (a.actor_kind === 'client') bits.push('client');
    var dur = a.duration_ms != null
      ? (a.duration_ms >= 1000 ? (a.duration_ms / 1000).toFixed(1) + 's' : a.duration_ms + 'ms')
      : activityAge(a.created_at);
    return '<div class="stat" style="font-size:0.6rem;line-height:1.35;">'
      + '<span class="label" style="color:' + color + ';">' + icon + ' ' + escapeHtml(title) + '</span>'
      + '<span class="value" style="color:' + color + ';font-size:0.55rem;">' + dur + '</span>'
      + '<br/><span style="color:#6C7263;font-size:0.5rem;">' + escapeHtml(actor) + (bits.length ? ' · ' + bits.join(' · ') : '') + '</span>'
      + '</div>';
  }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function updateShipsLog() {
    var logEl = document.getElementById('qds-activity-log');
    if (!logEl) return;
    var typeFilter = document.getElementById('log-filter-type') ? document.getElementById('log-filter-type').value : '';
    var search = document.getElementById('log-search') ? document.getElementById('log-search').value.toLowerCase() : '';
    var url = '/api/activity-log?limit=120';
    if (typeFilter) url += '&activity_type=' + encodeURIComponent(typeFilter);
    apiFetch(url, { signal: AbortSignal.timeout(25000) }).then(function(r) { return r.json(); }).then(function(rows) {
          if (!rows || !rows.length) {
            logEl.innerHTML = '<div class="stat"><span class="label" style="color:#9AA091;">No activity yet</span></div>';
            return;
          }
          // Filter out the noise: dashboard polling every 3s drowns the log,
          // and our own test suite's security probes are not what an operator
          // is watching this tile for. Both are still recorded, and both are
          // visible in the full board — this tile is a summary.
          rows = rows.filter(function(a) {
            var title = (a.title || '').toLowerCase();
            if (title === 'get /api/fleet-chat/messages' && (a.actor === 'dashboard' || a.actor === 'nexus-dashboard')) return false;
            if (a.activity_type === 'selftest') return false;
            if (search && !(a.title || '').toLowerCase().includes(search)
                && !(a.actor || '').toLowerCase().includes(search)
                && !(a.description || '').toLowerCase().includes(search)) return false;
            return true;
          }).slice(0, 60);
          logEl.innerHTML = rows.map(activityRow).join('');
          var statsEl = document.getElementById('qds-activity-stats');
          if (statsEl) {
            var errs = rows.filter(function(a) { return a.status === 'error' || a.status === 'failed' || a.activity_type === 'http_error'; }).length;
            var slow = rows.filter(function(a) { return a.activity_type === 'slow_request'; }).length;
            var actors = {}; rows.forEach(function(a) { actors[a.actor || '—'] = 1; });
            var unknown = rows.filter(function(a) { return !a.actor || a.actor === 'unknown'; }).length;
            statsEl.innerHTML = '<span>rows <b style="color:var(--text-secondary);">' + rows.length + '</b></span>'
              + '<span>errors <b style="color:' + (errs ? '#E4695A' : '#8FC97A') + ';">' + errs + '</b></span>'
              + '<span>slow <b style="color:' + (slow ? '#DC8A1E' : '#8FC97A') + ';">' + slow + '</b></span>'
              + '<span>actors <b style="color:var(--text-secondary);">' + Object.keys(actors).length + '</b></span>'
              + (unknown ? '<span style="color:#DC8A1E;">unattributed <b>' + unknown + '</b></span>' : '');
          }
        }).catch(function() {
          var el = document.getElementById('qds-activity-log');
          if (el) el.innerHTML = '<div class="stat"><span class="label" style="color:#E4695A;">Activity feed unavailable</span></div>';
        });
  }
  function refreshLogViewer() { updateShipsLog(); }
  setTimeout(function() { updateShipsLog(); setInterval(updateShipsLog, 5000); }, 1000);

  // ── Did it turn into work? ───────────────────────────────────────────────
  //
  // The tile above counts ACTIVITY. Activity is not work, and on 2026-10-23
  // the fleet could show a impressive number of every activity and had
  // finished five tasks in a week.
  //
  // So the same tile carries the outcome: what was created, what was
  // finished, what was given up on, and what the fleet burned per thing it
  // finished. That last number is the one that had never been available,
  // and it was 1,133,480 input tokens per completed task.
  function updateProductivity() {
    var el = document.getElementById('qds-productivity');
    if (!el) return;
    apiFetch('/api/log-intel?window=60', { signal: AbortSignal.timeout(25000) }).then(function(r) { return r.json(); }).then(function(d) {
      var p = (d && d.productivity) || null;
      if (!p) { el.innerHTML = '<span class="label" style="color:#9AA091;">outcome unavailable</span>'; return; }
      var cell = function(label, value, colour) {
        return '<span class="stat"><span class="label">' + label + '</span>'
          + '<span class="value" style="color:' + (colour || 'var(--text-secondary)') + ';">' + value + '</span></span>';
      };
      var done7 = p.tasks_completed_7d || 0;
      var burn = p.tokens_per_completed_task_7d;
      el.innerHTML =
        cell('done 7d', done7, done7 ? '#8FC97A' : '#E4695A')
        + cell('created 7d', p.tasks_created_7d || 0)
        + cell('blocked 7d', p.tasks_blocked_7d || 0, (p.tasks_blocked_7d ? '#DC8A1E' : '#8FC97A'))
        + cell('cancelled 7d', p.tasks_cancelled_7d || 0, (p.tasks_cancelled_7d ? '#DC8A1E' : '#8FC97A'))
        + cell('stuck 7d', p.tasks_stuck_7d || 0, (p.tasks_stuck_7d ? '#DC8A1E' : '#8FC97A'))
        + cell('tokens/task',
            burn == null ? '—' : (burn >= 1000 ? (Math.round(burn / 1000) + 'k') : burn),
            (burn && burn > 100000) ? '#E4695A' : 'var(--text-secondary);')
        + cell('tokens 24h', (p.tokens_24h || 0).toLocaleString());
    }).catch(function() {
      var el2 = document.getElementById('qds-productivity');
      if (el2) el2.innerHTML = '<span class="label" style="color:#9AA091;">outcome unavailable</span>';
    });
  }
  setTimeout(function() { updateProductivity(); setInterval(updateProductivity, 30000); }, 2500);

  // ── Mesh Peers ──
  function updateMeshPeers() {
    var meshSeq = Date.now();
    apiFetch('/api/mesh/bridge', { signal: AbortSignal.timeout(25000) }).then(r=>r.json()).then(d => {
      var peers = document.getElementById('qds-mesh-peers');
      if (!peers) return;
      if (peers.dataset.meshSeq && peers.dataset.meshSeq != meshSeq) return;
      peers.dataset.meshSeq = meshSeq;
      if (d.nodeList && d.nodeList.length > 0) {
        peers.innerHTML = d.nodeList.map(function(n) {
          return '<div class="stat" style="font-size:0.6rem;"><span class="label">' + (n.name || n.id || 'node') + '</span><span class="value" style="color:#8FC97A;">' + (n.rssi ? n.rssi.toFixed(0) + ' dBm' : '?') + '</span></div>';
        }).join('');
      } else {
        peers.innerHTML = '<div class="stat"><span class="label">No mesh peers</span></div>';
      }
      var bridge = document.getElementById('qds-mt-bridge');
      var mtPeers = document.getElementById('qds-mt-peers');
      var mtMsgs = document.getElementById('qds-mt-msgs');
      if (bridge) bridge.textContent = d.connected ? '🟢 connected' : '○ idle';
      if (bridge) bridge.style.color = d.connected ? '#8FC97A' : '#9AA091';
      if (mtPeers) mtPeers.textContent = d.nodes || 0;
      if (mtMsgs) mtMsgs.textContent = d.messageCount || 0;
    }).catch(() => {});
  }
  setTimeout(function() { updateMeshPeers(); setInterval(updateMeshPeers, 5000); }, 1500);

  // ── Bulletin Board Topics (in Quarterdeck) ──
  function updateBoardTopics() {
    var seq = Date.now();
    var list = document.getElementById('board-topics-list');
    if (!list) return;
    list.dataset.seq = seq;
    apiFetch('/api/bulletin/topics', { signal: AbortSignal.timeout(25000) }).then(r=>r.json()).then(d => {
      if (list.dataset.seq != seq) return;
      var count = document.getElementById('qds-articles-count');
      if (d.topics && d.topics.length > 0) {
        if (count) count.textContent = d.topics.length;
        list.innerHTML = d.topics.slice(0, 5).map(function(t) {
          var statusColor = t.status === 'completed' ? '#8FC97A' : t.status === 'in-progress' ? '#DC8A1E' : t.status === 'archived' ? '#9AA091' : '#63C7D4';
          var statusIcon = t.status === 'completed' ? '✅' : t.status === 'in-progress' ? '🔄' : t.status === 'archived' ? '📦' : '📋';
          return '<div style="display:flex;justify-content:space-between;padding:2px 0;font-size:0.65rem;border-bottom:1px solid #111310;"><span style="color:#ECEDE6;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + (t.title || 'untitled') + '</span><span style="color:' + statusColor + ';margin-left:6px;">' + statusIcon + ' ' + (t.status || 'active') + '</span></div>';
        }).join('');
      } else {
        if (count) count.textContent = '0';
        list.innerHTML = '<div style="color:#9AA091;font-size:0.65rem;">No resolutions yet</div>';
      }
    }).catch(function() {
      if (list.dataset.seq != seq) return;
      list.innerHTML = '<div style="color:#E4695A;font-size:0.65rem;">Articles offline</div>';
    });
  }
  setTimeout(function() { updateBoardTopics(); setInterval(updateBoardTopics, 15000); }, 2000);

  // dashboard.js v8.0.0 — Trust Trajectory full-width chart, Footlocker agent chests, cron/supervisor fixes
// ── Rum Quota + Agent Fleet (combined) ──
  function updateGrogQuota() {
    var seq = Date.now();
    var content = document.getElementById('rum-quota-content');
    if (!content) return;
    content.dataset.seq = seq;
    Promise.all([
      apiFetch('/api/rum-quota', { signal: AbortSignal.timeout(25000) }).then(function(r){return r.json();}).catch(function(){return null;}),
      apiFetch('/api/fleet-chat/agents', { signal: AbortSignal.timeout(25000) }).then(function(r){return r.json();}).catch(function(){return {agents:[]};}),
      apiFetch('/api/cuttlefishclaws/trust-network', { signal: AbortSignal.timeout(25000) }).then(function(r){return r.json();}).catch(function(){return {};}),
      apiFetch('/api/agent-activity', { signal: AbortSignal.timeout(25000) }).then(function(r){return r.json();}).catch(function(){return {agents:[]};})
    ]).then(function(results) {
      if (content.dataset.seq != seq) return;
      var rumData = results[0];
      var fleetData = results[1] || {agents:[]};
      var trustData = results[2] || {};
      var activityData = results[3] || {agents:[]};
      var trustAgents = trustData.agents || trustData.nodes || [];

      if (!rumData) {
        content.innerHTML = '<div class="stat"><span class="label" style="color:#E4695A;">Rum cellar offline</span></div>';
        return;
      }

      // Build activity map
      var activityMap = {};
      (activityData.agents || []).forEach(function(a) {
        activityMap[a.agent_id] = a;
      });

      // Build trust map
      var trustMap = {};
      trustAgents.forEach(function(t) {
        var name = (t.name || '').toLowerCase().trim();
        trustMap[name] = { score: t.trustScore, band: t.trustBand, status: t.status, tier: t.cacTier };
      });

      // Build fleet map
      var fleetMap = {};
      fleetData.agents.forEach(function(a) {
        var name = (a.name || '').toLowerCase().trim();
        fleetMap[name] = a.type || 'relay';
      });

      // Merge rum data with trust and fleet info
      var rows = [];
      var totalCalls = rumData.total_calls_used || 0;
      var budget = rumData.budget_calls || 15000;
      var remaining = rumData.calls_remaining || 0;
      var pctUsed = rumData.pct_used || '0.0';
      var hoursUntil = rumData.hours_until_restock || 0;
      var nextRestock = rumData.next_restock || '';

      // Format hours until restock
      var restockStr = '';
      if (hoursUntil > 24) {
        restockStr = Math.round(hoursUntil / 24) + 'd ' + Math.round(hoursUntil % 24) + 'h';
      } else {
        restockStr = Math.round(hoursUntil) + 'h';
      }

      var emojiMap = { 'eliza': '🤖', 'joe': '🏴‍☠️', 'hermes': '⚡', 'vex': '🦑', 'alice': '📧', 'system': '⚙️', 'trib': '🏛️', 'harbor': '🏠', 'postman': '📬', 'arch': '🏗️', 'builder': '🔨', 'sovereign': '👑', 'trustgraph': '📊', 'dao-gov': '🏛️', 'global-communicator': '📡', 'kimi': '🧠', 'xmrt-aidy': '🛠️', 'pfp': '📸', 'relay': '🔌', '127.0.0.1': '🖥️', 'suite-unified-chat': '💬', 'local-dev': '💻', 'anya-sharma': '👩‍💼', 'vex-user': '🦑', 'eliza-quartermaster': '🤖', 'vex-captain,-hms-speedy': '🦑', 'hermes-agent': '⚡' };

      rumData.agents.forEach(function(a) {
        var canon = a.agent.toLowerCase().trim();
        var trust = trustMap[canon] || {};
        var type = fleetMap[canon] || 'unknown';
        var statusColor = trust.status === 'online' ? '#8FC97A' : trust.status === 'standby' ? '#DC8A1E' : '#9AA091';
        var bandColor = trust.band === 'Trusted' ? '#8FC97A' : trust.band === 'Cautious' ? '#DC8A1E' : trust.band === 'Banned' ? '#E4695A' : '#9AA091';
        var emoji = emojiMap[canon] || '🫡';
        rows.push({ agent: a.agent, emoji: emoji, calls: a.calls, tokens: a.tokens, pct: a.pct, trustScore: trust.score, bandColor: bandColor, statusColor: statusColor, type: type });
      });

      // Add fleet agents with no token usage
      var seen = {};
      rows.forEach(function(r) { seen[r.agent.toLowerCase().trim()] = true; });
      fleetData.agents.forEach(function(a) {
        var name = (a.name || '').toLowerCase().trim();
        if (!seen[name]) {
          seen[name] = true;
          var trust = trustMap[name] || {};
          var statusColor = trust.status === 'online' ? '#8FC97A' : trust.status === 'standby' ? '#DC8A1E' : '#9AA091';
          var bandColor = trust.band === 'Trusted' ? '#8FC97A' : trust.band === 'Cautious' ? '#DC8A1E' : trust.band === 'Banned' ? '#E4695A' : '#9AA091';
          var emoji = emojiMap[name] || '🫡';
          rows.push({ agent: a.name, emoji: emoji, calls: 0, tokens: 0, pct: '0.0', trustScore: trust.score, bandColor: bandColor, statusColor: statusColor, type: a.type || 'relay' });
        }
      });

      rows.sort(function(a, b) { return b.calls - a.calls; });

      // Header with budget info
      var html = '<div style="font-size:0.6rem;color:#9AA091;margin-bottom:4px;">';
      html += '🍺 <b style="color:#A98AD6;">' + totalCalls.toLocaleString() + '</b> / <b style="color:#DC8A1E;">' + budget.toLocaleString() + '</b> calls used · ';
      html += '<b style="color:' + (remaining > 0 ? '#8FC97A' : '#E4695A') + ';">' + remaining.toLocaleString() + '</b> remaining · ';
      html += '<b style="color:#63C7D4;">' + pctUsed + '%</b> of weekly rum · ';
      html += '⏳ <b style="color:#DC8A1E;">' + restockStr + '</b> till restock';
      html += '</div>';

      // Progress bar
      var pctNum = parseFloat(pctUsed) / 100;
      var barColor = pctNum > 0.8 ? '#E4695A' : pctNum > 0.5 ? '#DC8A1E' : '#8FC97A';
      html += '<div style="height:4px;background:#171A15;border-radius:2px;margin-bottom:4px;overflow:hidden;">';
      html += '<div style="height:100%;width:' + Math.min(pctNum * 100, 100) + '%;background:' + barColor + ';border-radius:2px;transition:width 1s;"></div>';
      html += '</div>';

      // Column headers
      html += '<div style="display:flex;align-items:center;gap:4px;font-size:0.55rem;color:#9AA091;padding:2px 0;border-bottom:1px solid #171A15;margin-bottom:2px;">';
      html += '<span style="width:16px;"></span>';
      html += '<span style="flex:1;">Crew</span>';
      html += '<span style="width:28px;text-align:center;">St</span>';
      html += '<span style="width:32px;text-align:right;">Trust</span>';
      html += '<span style="width:40px;text-align:right;">Calls</span>';
      html += '<span style="width:24px;text-align:right;">%</span>';
      html += '<span style="width:50px;text-align:right;">Tokens</span>';
      html += '</div>';

      // Agent rows
      html += '<div style="display:flex;flex-direction:column;gap:1px;">';
      rows.forEach(function(r) {
        var trustStr = r.trustScore !== undefined && r.trustScore !== null ? '<span style="color:' + r.bandColor + ';">' + r.trustScore.toFixed(1) + '</span>' : '<span style="color:#9AA091;">-</span>';
        var statusDot = r.statusColor !== '#9AA091' ? '<span style="color:' + r.statusColor + ';">●</span>' : '';
        // Check if agent is actively working
        var activity = activityMap[r.agent.toLowerCase().trim()];
        var isWorking = activity && activity.status === 'working';
        var workingIndicator = isWorking ? '<span style="color:#DC8A1E;font-size:8px;animation:pulse 1s infinite;" title="' + (activity.activity || 'working') + '">⚡</span>' : '';
        var durationStr = isWorking && activity.duration_seconds ? ' (' + activity.duration_seconds + 's)' : '';
        html += '<div style="display:flex;align-items:center;gap:4px;font-size:0.6rem;padding:1px 0;">';
        html += '<span>' + r.emoji + '</span>';
        html += '<span style="flex:1;color:#ECEDE6;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + r.agent + '</span>';
        html += '<span style="width:28px;text-align:center;">' + (isWorking ? workingIndicator : statusDot) + '</span>';
        html += '<span style="width:32px;text-align:right;">' + trustStr + '</span>';
        html += '<span style="color:#A98AD6;width:40px;text-align:right;font-weight:500;">' + (r.calls || 0) + '</span>';
        html += '<span style="color:#9AA091;width:24px;text-align:right;">' + r.pct + '%</span>';
        html += '<span style="color:#9AA091;width:50px;text-align:right;">' + (r.tokens || 0).toLocaleString() + '</span>';
        html += '</div>';
      });
      html += '</div>';
      content.innerHTML = html;
    }).catch(function() {
      if (content.dataset.seq != seq) return;
      content.innerHTML = '<div class="stat"><span class="label" style="color:#E4695A;">Rum cellar offline</span></div>';
    });
  }
  setTimeout(function() { updateGrogQuota(); setInterval(updateGrogQuota, 15000); }, 2500);

  // ── Task Pipeline ──
  // ── Kanban Task Board ──
    function updateTaskPipeline() {
      var content = document.getElementById('task-pipeline-content');
      if (!content) return;
      apiFetch('/api/tasks/pipeline-summary', { signal: AbortSignal.timeout(25000) })
        .then(function(r){return r.json();})
        .then(function(d){
          var tasks = d.tasks || d.recent || [];
          var stages = ['PENDING','INTAKE','DISCUSS','PLANNING','EXECUTION','REVIEW','COMPLETION'];
          var stageColors = {'PENDING':'#9AA091','INTAKE':'#9AA091','DISCUSS':'#DC8A1E','PLANNING':'#63C7D4','EXECUTION':'#A98AD6','REVIEW':'#8FC97A','COMPLETION':'#63C7D4'};
          var catColors = {'code':'#63C7D4','infrastructure':'#DC8A1E','research':'#A98AD6','documentation':'#63C7D4','testing':'#8FC97A','bug':'#E4695A','feature':'#A98AD6','design':'#E4695A'};
          // Organize tasks into stage buckets
          var buckets = {};
          stages.forEach(function(s){ buckets[s] = []; });
          tasks.forEach(function(t) {
            var stage = t.stage || 'PENDING';
            if (stage === 'COMPLETION' || stage === 'DONE') stage = 'COMPLETION';
            if (!buckets[stage]) buckets[stage] = [];
            buckets[stage].push(t);
          });
          // Render
          var html = '<div style="display:flex;gap:6px;overflow-x:auto;padding-bottom:4px;min-height:180px;">';
          stages.forEach(function(stage) {
            var col = buckets[stage] || [];
            var color = stageColors[stage] || '#9AA091';
            html += '<div style="min-width:170px;max-width:170px;background:#111310;border-radius:6px;border:1px solid #111310;padding:6px;flex-shrink:0;">';
            html += '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;padding-bottom:4px;border-bottom:1px solid #171A15;">';
            html += '<span style="color:'+color+';font-weight:600;font-size:0.6rem;text-transform:uppercase;">'+stage+'</span>';
            html += '<span style="background:'+color+';color:#000;border-radius:8px;padding:0 5px;font-size:0.5rem;font-weight:700;">'+col.length+'</span>';
            html += '</div>';
            col.forEach(function(t) {
              var pct = t.progress_percentage != null ? t.progress_percentage : 0;
              var pctCls = pct >= 80 ? '#8FC97A' : pct >= 40 ? '#DC8A1E' : '#9AA091';
              var cat = t.category || '';
              var catColor = catColors[cat.toLowerCase()] || '';
              var assignee = t.assignee_agent_id || '';
              var title = (t.title || '').slice(0, 45);
              // Card
              html += '<div style="background:#171A15;border-radius:4px;padding:5px;margin-bottom:4px;border:1px solid #111310;border-left:2px solid '+color+';">';
              if (catColor) html += '<span style="display:inline-block;background:'+catColor+';color:#000;border-radius:3px;padding:0 4px;font-size:0.45rem;font-weight:600;margin-bottom:2px;">'+cat+'</span>';
              html += '<div style="color:#D8DACE;font-size:0.55rem;margin:1px 0;word-break:break-word;">'+title+'</div>';
              // Progress bar
              html += '<div style="height:3px;background:#171A15;border-radius:2px;margin:2px 0;overflow:hidden;"><div style="height:100%;width:'+pct+'%;background:'+pctCls+';border-radius:2px;"></div></div>';
              html += '<div style="display:flex;justify-content:space-between;font-size:0.45rem;color:#9AA091;">';
              if (assignee) html += '<span>👤 '+assignee.slice(0,8)+'</span>';
              else html += '<span></span>';
              html += '<span>'+pct+'%</span>';
              html += '</div></div>';
            });
            if (!col.length) html += '<div style="color:#3A3F31;font-size:0.5rem;text-align:center;padding:10px 0;">— empty —</div>';
            html += '</div>';
          });
          html += '</div>';
          content.innerHTML = html;
        }).catch(function(){
          content.innerHTML = '<div class="stat"><span class="label" style="color:#E4695A;">Task pipeline offline</span></div>';
        });
    }
  setTimeout(function() { updateTaskPipeline(); setInterval(updateTaskPipeline, 15000); }, 3000);

  const SUPABASE_URL = '${supabaseUrl}';
  let functions = [];
  let sortKey = 'name';
  let sortDir = 1;

  // Load edge function catalog
  apiFetch('/api/catalog')
    .then(r => r.json())
    .then(data => {
      functions = data.functions || [];
      document.getElementById('fnCount').textContent = '— ' + functions.length + ' total';
      var daoFnEl = document.getElementById('dao-fn-count');
      if (daoFnEl) daoFnEl.textContent = functions.length;
      renderFunctions();
    })
    .catch(e => {
      document.getElementById('fnBody').innerHTML = '<tr><td colspan="5" style="color:#E4695A;text-align:center;padding:2rem;">Failed to load catalog: ' + e.message + '</td></tr>';
    });

  // Load pool stats for mining card
  function loadPoolStats() {
    apiFetch('/api/mining/pool-stats').then(function(r){return r.json();}).then(function(d){
      var e;
      if (e = document.getElementById('pool-hash')) e.textContent = (d.hash || 0).toFixed(0) + ' H/s';
      if (e = document.getElementById('pool-shares')) e.textContent = (d.validShares||0).toLocaleString() + ' valid / ' + (d.invalidShares||0) + ' invalid';
      if (e = document.getElementById('pool-xmr')) e.textContent = d.amtPaidXMR.toFixed(6) + ' / ' + d.amtDueXMR.toFixed(6) + ' XMR';
      // New fields: global pool stats, treasury, health
      if (e = document.getElementById('pool-global-hash')) {
        var mhs = d.pool_hashrate_mhs || 0;
        e.textContent = mhs > 0 ? mhs.toFixed(2) + ' MH/s' : (d.pool_hashrate || 0).toFixed(0) + ' H/s';
      }
      if (e = document.getElementById('pool-total-miners')) {
        e.textContent = (d.pool_total_miners || 0).toLocaleString() + ' miners \u00b7 ' + (d.pool_total_blocks || 0) + ' blocks';
      }
      if (e = document.getElementById('pool-treasury')) {
        var treas = d.treasury_allocation_xmr || 0;
        var ops = d.operational_allocation_xmr || 0;
        e.textContent = treas.toFixed(6) + ' / ' + ops.toFixed(6) + ' XMR';
      }
      if (e = document.getElementById('pool-health')) {
        var h = d.ecosystem_health || {};
        var parts = [];
        if (h.mining_active) parts.push('\u2705 Active'); else if (d.mining_status === 'offline') parts.push('\u274c Offline'); else parts.push('\u2753 Unknown');
        if (h.revenue_generating) parts.push('\u{1F4B0} Earning');
        if (h.pool_healthy) parts.push('\u{1F30D} Good');
        e.textContent = parts.join(' \u00b7 ');
        e.style.color = h.mining_active ? '#8FC97A' : '#E4695A';
      }
    }).catch(function(){});
    apiFetch('/api/mining/pool-identifiers').then(function(r){return r.json();}).then(function(ids){
      var e = document.getElementById('pool-workers');
      if (e) e.textContent = ids && ids.length ? ids.join(', ') : 'none';
    }).catch(function(){});
  }
  setTimeout(function() { loadPoolStats(); setInterval(loadPoolStats, 30000); }, 3500);

  // Fleet Agent Registry
  function loadFleetAgents() {
    // Fetch pool identifiers to cross-reference agent status
    var ids = [];
    var trustMap = {};
    // Fetch trust scores in parallel
    apiFetch('/api/cuttlefishclaws/trust-network', { signal: AbortSignal.timeout(25000) }).then(function(r){return r.json();}).then(function(td){
      var agents = td.agents || td.nodes || [];
      if (Array.isArray(agents)) {
        agents.forEach(function(a){
          var name = a.name || a.agent_id || a.id;
          if (name) trustMap[name.toLowerCase()] = { score: a.trustScore || a.trust_score || 0, band: a.trustBand || a.trust_band || '?' };
        });
      }
    }).catch(function(){}).then(function(){
    apiFetch('/api/mining/pool-identifiers', { signal: AbortSignal.timeout(25000) }).then(function(r){return r.json();}).then(function(idData){
      ids = idData || [];
    }).catch(function(){}).then(function(){
    return apiFetch('/api/fleet/agents').then(function(r){return r.json();});
    }).then(function(data){
      var agents = data.agents || [];
      var list = document.getElementById('fleet-agents-list');
      var count = document.getElementById('fleet-count');
      if (!count) return;
      count.textContent = '\u2014 ' + agents.length + ' agent' + (agents.length !== 1 ? 's' : '');
      if (!agents.length) {
        list.innerHTML = '<div class="stat"><span class="label">No agents registered</span></div>';
        return;
      }
      list.innerHTML = agents.map(function(a){
        var status = a.status;
        var hashrate = a.hashrate && (status === 'ONLINE' || status === 'online') ? a.hashrate : 0;
        var sb = status === 'ONLINE' || status === 'online' ? 'badge-ok' : status === 'BUSY' ? 'badge-warn' : 'badge-err';
        var agentName = a.agent_id || a.name || '?';
        var agentRole = a.role || 'agent';
        var cleanRole = agentRole.replace(/-/g,' ').replace(/\b\w/g, function(l){return l.toUpperCase();});
        var me = agentName === 'vex' ? '\u2b50 ' : '';
        var tun = a.tunnel_url ? '<br><span style="font-size:0.65rem;color:#63C7D4;">' + a.tunnel_url + '</span>' : '';
        var h = a.hashrate ? ' \u00b7 ' + a.hashrate + ' H/s' : '';
        // Look up trust score
        var trustInfo = trustMap[agentName.toLowerCase()];
        var trustStr = trustInfo ? ' <span style="font-size:0.65rem;color:' + (trustInfo.score >= 90 ? '#8FC97A' : trustInfo.score >= 70 ? '#63C7D4' : trustInfo.score >= 50 ? '#DC8A1E' : trustInfo.score >= 20 ? '#E4695A' : '#9AA091') + ';">\u25cf ' + trustInfo.score.toFixed(1) + ' ' + trustInfo.band + '</span>' : '';
        return '<div class="stat"><span class="label">' + me + agentName + trustStr + '<br><span style="font-size:0.65rem;color:#9AA091;">' + cleanRole + '</span>' + tun + '</span><span class="value"><span class="badge ' + sb + '">' + status + '</span>' + h + '</span></div>';
      }).join('');
      // Update heartbeat URL
      var hb = document.getElementById('heartbeat-url');
      var t = document.querySelector('a[href*="relay.mobilemonero"]');
      if (hb && t) hb.textContent = t.href + '/api/fleet/heartbeat';
    }).catch(function(){
      // Fleet agents unavailable — leave as Loading...
    });
    });
  };
  loadFleetAgents();
// -- XMRT University Status --
// The tile this renders into (Campus Intelligence) was removed 2026-10-08, so
// every element below it targets can legitimately be absent. It used to
// dereference statusEl unguarded, which threw a TypeError every 60s once the
// markup was gone.
//
// The early return is deliberate rather than a null-check on each write: with no
// tile there is nothing to paint, so fetching /api/ef-university every minute is
// pure cost — and that endpoint is currently answering 502, so it was also
// logging a failure to the console on a timer. Put the tile back and this
// function works again with no other change, because the guard is a check on
// the DOM, not a permanent disable.
async function loadUniversityStatus() {
  var statusEl = document.getElementById('uni-status');
  if (!statusEl) return;
  var detailEl = document.getElementById('university-detail');
  var progressEl = document.getElementById('uni-progress');
  var certEl = document.getElementById('uni-cert');
  var tierEl = document.getElementById('uni-tier');
  var permsEl = document.getElementById('uni-perms');
  var sourceEl = document.getElementById('uni-curriculum-source');
  
  try {
    // Fetch curriculum info
    var coursesRes = await apiFetch('/api/ef-university', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'courses' })
    });
    var coursesData = await coursesRes.json();
    if (coursesData.success) {
      statusEl.textContent = coursesData.total_modules + ' modules available';
      statusEl.style.color = '#8FC97A';
      if (sourceEl) sourceEl.textContent = 'database';
    } else {
      statusEl.textContent = 'offline';
      statusEl.style.color = '#E4695A';
    }
  } catch(e) {
    statusEl.textContent = 'unreachable';
    statusEl.style.color = '#E4695A';
  }
}
setInterval(loadUniversityStatus, 60000);
loadUniversityStatus();

// ── Agent Experience Card ──
async function loadAgentExperienceCard() {
  try {
    var r = await apiFetch('/api/fleet-chat/agents', { signal: AbortSignal.timeout(25000) });
    if (r.ok) { var d = await r.json(); document.getElementById('fleet-agent-count').textContent = (d.agents||[]).length + ' agents'; }
  } catch(e) {}
  try {
    var r = await apiFetch('/api/ef-university', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({action:'courses'}), signal: AbortSignal.timeout(25000) });
    if (r.ok) { var d = await r.json(); document.getElementById('uni-module-count').textContent = (d.total_modules||'?') + ' modules'; }
  } catch(e) {}
  try {
    var r = await apiFetch('/api/bulletin/topics', { signal: AbortSignal.timeout(25000) });
    if (r.ok) { var d = await r.json(); document.getElementById('bulletin-count').textContent = (d.topics||[]).length + ' topics'; }
  } catch(e) {}
  try {
    var r = await apiFetch('/api/fleet-chat/messages', { signal: AbortSignal.timeout(25000) });
    if (r.ok) { var d = await r.json(); document.getElementById('chat-count').textContent = (d.messages||[]).length + ' msgs'; }
  } catch(e) {}
}
setInterval(loadAgentExperienceCard, 60000);
loadAgentExperienceCard();

  // ── Fleet Chat Message Feed ──
  function loadFleetChat() {
    var msgsEl = document.getElementById('fleet-chat-msgs');
    if (!msgsEl) return;
    // Keep previous content visible on failure — only show offline if we have nothing cached
    var hasContent = msgsEl.querySelectorAll(':scope > div').length > 0;
    apiFetch('/api/fleet-chat/messages?limit=50&channel=all', { signal: AbortSignal.timeout(15000) })
          .then(function(r){
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
          })
          .then(function(d){
            var msgs = d.messages || [];
            if (!msgs.length) {
              if (!hasContent) msgsEl.innerHTML = '<div style="color:#6C7263;text-align:center;padding:20px 0;">Ship-to-ship comms active. All privateers hear every hail.</div>';
              return;
            }
                // Save scroll position BEFORE DOM replacement (innerHTML resets scrollTop to 0)
                var wasNearBottom = msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 50;
                // Sort chronologically: oldest first, newest last (closest to input)
                msgs.sort(function(a,b){ return (a.time||'').localeCompare(b.time||''); });
                msgsEl.innerHTML = msgs.slice(-100).map(function(m){
                          var name = m.agentLabel || m.agent || 'Unknown';
                          var time = m.time ? new Date(m.time).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',hour12:true}) : '';
                          // How old this message actually is. A wall of messages
                          // that all say "3:45 PM" can be five minutes old or
                          // five days old, and the reader cannot tell. The
                          // clock time alone made a stale bus look live.
                          var age = '';
                          var ageColor = '#6C7263';
                          if (m.ts) {
                            var ageMin = Math.floor((Date.now() - m.ts) / 60000);
                            if (ageMin >= 60) {
                              age = (Math.floor(ageMin / 60) + 'h');
                              ageColor = ageMin > 720 ? '#E4695A' : '#DC8A1E';
                            } else if (ageMin >= 10) {
                              age = ageMin + 'm';
                              ageColor = '#DC8A1E';
                            }
                          }
                          // Tool-call system messages contain structured HTML (cards,
                          // collapsible details, color spans). Other messages get
                          // plain-text-escaped for safety.
                          var isToolCard = m.agent === 'system' && /[<][b|code|details|pre]/.test(m.message || '');
                          var body = isToolCard
                            ? (m.message || '')
                            : (m.message || '').replace(/</g,'&lt;').replace(/>/g,'&gt;');
                          var nameColor = '#6C7263';  // system default
                          if (m.agent === 'system') {
                            nameColor = '#6C7263';
                            name = isToolCard ? '🔧 tool' : 'system';
                          } else if (m.agent === 'hermes' || m.agent === 'hermes-agent') nameColor = '#C9A227';
                          else if (m.agent === 'eliza') nameColor = '#A98AD6';
                          else if (m.agent === 'vex') nameColor = '#8FC97A';
                          else if (m.agent === 'alice' || m.agent === 'eliza-dev' || m.agent === 'alice-daemon') nameColor = '#63C7D4';
                          else if (m.agent === 'trib') nameColor = '#DC8A1E';
                          else if (m.agent === 'arch') nameColor = '#A98AD6';
                          else if (m.agent === 'builder') nameColor = '#8FC97A';
                          else if (m.agent === 'sovereign') nameColor = '#DC8A1E';
                          else if (m.agent === 'trustgraph') nameColor = '#E4695A';
                          else if (m.agent === 'dao') nameColor = '#A98AD6';
                          else if (m.agent === 'global-communicator') nameColor = '#63C7D4';
                          // Tool cards get a slightly different background to stand out
                          var cardBg = isToolCard ? 'background:#111310;border-left:2px solid #8FC97A;' : '';
                          return '<div style="margin-bottom:6px;padding:6px 4px;border-bottom:1px solid #111310;' + cardBg + 'border-radius:3px;">' +
                            '<span style="color:' + nameColor + ';font-weight:500;font-size:11px;">' + name + '</span> ' +
                            '<span style="color:#9AA091;font-size:10px;float:right;">' + time +
                            (age ? ' <span style="color:' + ageColor + ';">· ' + age + '</span>' : '') + '</span><br/>' +
                            '<span style="color:#D8DACE;font-size:12px;line-height:1.45;word-break:break-word;">' + body + '</span>' +
                            '</div>';
                        }).join('');
                // Only auto-scroll to bottom if user was already near the bottom BEFORE the update
                if (wasNearBottom) msgsEl.scrollTop = msgsEl.scrollHeight;
                // Hand the same array to the announcer. It decides what is
                // speakable from the `announce` flag the relay set, so there is
                // exactly one answer to "what gets read aloud" rather than two.
                if (window.FleetAnnouncer && window.FleetAnnouncer.ingest) {
                  try { window.FleetAnnouncer.ingest(msgs); } catch(e) { console.warn('[fleet-announcer] ingest failed', e); }
                }
      })
      .catch(function(){ if(msgsEl) msgsEl.innerHTML = '<div style="color:#E4695A;text-align:center;padding:20px 0;font-size:12px;">⚠ Comms temporarily offline</div>'; });
  }
  setInterval(loadFleetChat, 3000);
  loadFleetChat();

  setInterval(loadFleetAgents, 15000);

  // Load mesh peers from peer connector
  function loadMeshPeers() {
    apiFetch('/api/mesh/peers', {
      signal: AbortSignal.timeout(25000)
    }).then(function(r){return r.json();}).then(function(data){
      var peers = data.peers || [];
      var list = document.getElementById('mesh-peers-list');
      var count = document.getElementById('mesh-count');
      if (!count) return;
      count.textContent = '\u2014 ' + peers.length + ' peer' + (peers.length !== 1 ? 's' : '');
      if (!peers.length) {
        list.innerHTML = '<div class="stat"><span class="label">No mesh peers registered</span></div>';
        return;
      }
      list.innerHTML = peers.map(function(p){
        var status = p.status || 'unknown';
        var sb = status === 'online' ? 'badge-ok' : 'badge-err';
        var me = p.agent_name === 'vex' ? '\u2b50 ' : '';
        var eps = p.endpoint ? '<br><span style="font-size:0.65rem;color:#63C7D4;">' + p.endpoint + '</span>' : '';
        var caps = p.capabilities ? '<br><span style="font-size:0.6rem;color:#9AA091;">' + p.capabilities.slice(0,5).join(', ') + (p.capabilities.length > 5 ? ' +' + (p.capabilities.length-5) + ' more' : '') + '</span>' : '';
        var lastSeen = p.last_seen ? new Date(p.last_seen).toLocaleTimeString() : '';
        return '<div class="stat"><span class="label">' + me + p.agent_name + eps + caps + '</span><span class="value"><span class="badge ' + sb + '">' + status + '</span><br><span style="font-size:0.6rem;color:#9AA091;">' + lastSeen + '</span></span></div>';
      }).join('');
    }).catch(function(){
      // Mesh peers unavailable
    });
  };
  setTimeout(function() { loadMeshPeers(); setInterval(loadMeshPeers, 30000); }, 4000);

  // Meshtastic bridge status (inline in Fleet Network)
  function updateMeshtasticBridge() {
    apiFetch('/api/mesh/bridge', { signal: AbortSignal.timeout(25000) }).then(function(r){return r.json();}).then(function(d){
      var status = document.getElementById('mt-bridge-status');
      var peers = document.getElementById('mt-peers');
      var messages = document.getElementById('mt-messages');
      var uptime = document.getElementById('mt-uptime');
      var nodesDiv = document.getElementById('meshtastic-nodes');
      var nodeList = document.getElementById('mt-node-list');
      if (!status) return;
      if (d.connected) {
        status.textContent = '🟢 Connected';
        status.style.color = '#8FC97A';
        if (peers) peers.textContent = d.nodes + ' nodes';
        if (messages) messages.textContent = d.messageCount || 0;
        var u = d.uptime || 0;
        if (uptime) uptime.textContent = u > 3600 ? Math.floor(u/3600)+'h '+Math.floor((u%3600)/60)+'m' : u > 60 ? Math.floor(u/60)+'m '+u%60+'s' : u+'s';
        if (d.nodeList && d.nodeList.length > 0 && nodesDiv && nodeList) {
          nodesDiv.style.display = 'block';
          nodeList.innerHTML = d.nodeList.map(function(n){
            return '<div style="padding:1px 0;font-size:0.65rem;">🟢 ' + (n.name || n.id) +
              (n.rssi ? ' <span style="color:#9AA091;">RSSI:'+n.rssi.toFixed(1)+'</span>' : '') +
              (n.snr ? ' <span style="color:#9AA091;">SNR:'+n.snr.toFixed(1)+'</span>' : '') +
              '</div>';
          }).join('');
        } else if (nodesDiv) {
          nodesDiv.style.display = 'none';
        }
      } else {
        status.textContent = '○ Disconnected';
        status.style.color = '#9AA091';
        if (peers) peers.textContent = (d.nodes || 0) + ' nodes tracked';
        if (messages) messages.textContent = d.messageCount || 0;
        if (uptime) uptime.textContent = '-';
        if (nodesDiv) nodesDiv.style.display = 'none';
      }
    }).catch(function(){
      var status = document.getElementById('mt-bridge-status');
      if (status) { status.textContent = '○ offline'; status.style.color = '#9AA091'; }
    });
  }
  setTimeout(function() { updateMeshtasticBridge(); setInterval(updateMeshtasticBridge, 5000); }, 4500);

  // Mining Stats from pool + xmrig (proxied through relay)
  // Load mining leaderboard
  function loadMiningLeaderboard() {
    apiFetch('/mining/leaderboard').then(function(r){return r.json();}).then(function(d){
      var el = document.getElementById('miner-leaderboard');
      if (!el) return;
      if (!d.workers || d.workers.length === 0) {
        el.innerHTML = '<div class="stat"><span class="label">No contributors yet</span></div>';
        return;
      }
      var now = Date.now();
      el.innerHTML = d.workers.slice(0,10).map(function(w) {
        var lastSeen = w.last_seen ? new Date(w.last_seen).getTime() : null;
        var minutesAgo = lastSeen ? Math.round((now - lastSeen) / 60000) : null;
        var isOnline = minutesAgo !== null && minutesAgo < 10;
        var statusDot = isOnline ? '<span style="color:#8FC97A;">●</span>' : '<span style="color:#9AA091;">○</span>';
        var hashDisplay = w.current_hash > 0 ? w.current_hash + ' H/s' : '-';
        var sharesDisplay = w.total_shares > 0 ? w.total_shares.toLocaleString() : '0';
        var timeAgo = minutesAgo === null ? 'pool-registered' : (minutesAgo < 1 ? 'just now' : minutesAgo + 'm ago');
        return '<div class="stat"><span class="label">' + statusDot + ' ' + w.worker.slice(0,16) + '<br><span style="font-size:0.65rem;color:#9AA091;">' + hashDisplay + ' · ' + timeAgo + '</span></span><span class="value">' + sharesDisplay + ' shares<br><span style="font-size:0.65rem;color:#DC8A1E;">' + w.xmrt_earned + ' XMRT</span></span></div>';
      }).join('');
    }).catch(function(){
      var el = document.getElementById('miner-leaderboard');
      if (el) el.innerHTML = '<div class="stat"><span class="label">Leaderboard unavailable</span></div>';
    });
  }
  setTimeout(function() { loadMiningLeaderboard(); setInterval(loadMiningLeaderboard, 15000); }, 5000);

  // ── Jobby McJobberson tenant tiles ──
  // Job Opportunities: public feeds via /api/jobby/board (anonymous-safe).
  function loadJobbyBoard() {
    var el = document.getElementById('jobby-board-content');
    if (!el) return;
    apiFetch('/api/jobby/board', { signal: AbortSignal.timeout(20000) }).then(function(r){return r.json();}).then(function(d){
      var c = d.count || { n: 0, worth: 0, feeds: 0, companies: 0 };
      var html = '<div class="stat"><span class="label">Tracked openings</span><span class="value">' + (c.n || 0) + '</span></div>'
        + '<div class="stat"><span class="label">Worth applying</span><span class="value" style="color:#4ade80;">' + (c.worth || 0) + '</span></div>'
        + '<div class="stat"><span class="label">Feeds / Companies</span><span class="value">' + (c.feeds || 0) + ' / ' + (c.companies || 0) + '</span></div>';
      var jobs = (d.jobs || []).slice(0, 4);
      if (jobs.length) {
        html += '<div style="margin-top:4px;padding-top:4px;border-top:1px solid #1e1e2e;">' + jobs.map(function(j){
          var title = (j.title || j.role || 'Opening');
          var co = j.company ? ' · ' + j.company : '';
          return '<div style="padding:1px 0;color:#c0c0d0;">• ' + String(title).slice(0, 42) + co + '</div>';
        }).join('') + '</div>';
      }
      html += '<div style="margin-top:4px;font-size:0.6rem;color:#948d9e;">Unverified feed data — confirm an opening is live before applying.</div>';
      el.innerHTML = html;
    }).catch(function(){ el.innerHTML = '<div class="stat"><span class="label">Job board unavailable</span></div>'; });
  }
  // Applications Tracker: fleet-wide aggregate via /api/jobby/fleet-stats.
  function loadJobbyApps() {
    var el = document.getElementById('jobby-apps-content');
    if (!el) return;
    apiFetch('/api/jobby/fleet-stats', { signal: AbortSignal.timeout(20000) }).then(function(r){return r.json();}).then(function(d){
      if (!d.success) { el.innerHTML = '<div class="stat"><span class="label">' + (d.error || 'unavailable') + '</span></div>'; return; }
      var html = '<div class="stat"><span class="label">Applications</span><span class="value">' + d.total + '</span></div>'
        + '<div class="stat"><span class="label">Clients</span><span class="value">' + d.clients + '</span></div>'
        + (d.by_status || []).map(function(s){
            return '<div class="stat"><span class="label">' + s.status + '</span><span class="value">' + s.n + '</span></div>';
          }).join('');
      var recent = (d.recent || []).slice(0, 4);
      if (recent.length) {
        html += '<div style="margin-top:4px;padding-top:4px;border-top:1px solid #1e1e2e;">' + recent.map(function(a){
          var when = a.updated_at ? new Date(a.updated_at).toLocaleDateString() : '';
          return '<div style="padding:1px 0;color:#c0c0d0;">• ' + String(a.company || '?').slice(0, 24) + ' — ' + String(a.role || '?').slice(0, 24)
            + ' <span style="color:#948d9e;">(' + a.status + (when ? ', ' + when : '') + ')</span></div>';
        }).join('') + '</div>';
      }
      el.innerHTML = html;
    }).catch(function(){ el.innerHTML = '<div class="stat"><span class="label">Applications unavailable</span></div>'; });
  }
  setTimeout(function() { loadJobbyBoard(); setInterval(loadJobbyBoard, 60000); }, 5800);
  setTimeout(function() { loadJobbyApps(); setInterval(loadJobbyApps, 60000); }, 6400);

  // Jobby's desks: refresh every tenant chip with his real per-brand numbers.
  // PFP/31 Harbor chips are server-rendered with campaign counters; this adds
  // his latest fleet action, and fills the core/suite/mobilemonero chips.
  function loadJobbyDesks() {
    apiFetch('/api/jobby/desks', { signal: AbortSignal.timeout(20000) }).then(function(r){return r.json();}).then(function(d){
      if (!d.success || !d.desks) return;
      var j = d.desks.jobby || {};
      var mm = d.desks.mobilemonero || {};
      var tail = (j.actions_24h !== undefined)
        ? ' · ' + j.actions_24h + ' actions/24h · last ' + (j.last_activity || 'never')
        : '';
      var core = document.getElementById('desk-core');
      if (core && j.actions_24h !== undefined) core.textContent = '🪑 Jobby\'s desk — campus marketing' + tail;
      var suite = document.getElementById('desk-suite');
      if (suite && j.actions_24h !== undefined) suite.textContent = '🪑 Jobby\'s desk — Suite growth' + tail;
      var mmEl = document.getElementById('desk-mm');
      if (mmEl && mm.workers_24h !== undefined) mmEl.textContent = '🪑 Jobby\'s desk — fleet recruitment · ' + mm.workers_24h + ' miners/24h · ' + (mm.total_shares_24h || 0).toLocaleString() + ' shares';
      ['desk-pfp', 'desk-harbor'].forEach(function(id){
        var el = document.getElementById(id);
        if (el && tail && el.textContent.indexOf('actions/24h') === -1) el.textContent = el.textContent + tail;
      });
    }).catch(function(){});
  }
  setTimeout(function() { loadJobbyDesks(); setInterval(loadJobbyDesks, 60000); }, 7000);

  // Local XMRig heartbeat (vex-laptop auto-reports hashrate)
  function localMinerHeartbeat() {
    apiFetch('/api/mining/local-xmrig', { signal: AbortSignal.timeout(25000) })
      .then(function(r){return r.json();})
      .then(function(d){
        var h = d.hashrate || 0;
        if (h > 0) {
          apiFetch('/mining/heartbeat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ worker: 'vex-laptop', hashrate: Math.round(h), shares: d.shares_good || 0 })
          }).catch(function(){});
        }
      }).catch(function(){});
  }
  setTimeout(function() { localMinerHeartbeat(); setInterval(localMinerHeartbeat, 60000); }, 5500);

// Incoming Mail tiles, one per registered mail domain.
//
// This was three near-identical loaders with the brief URL and the element id
// written out each time, plus a setTimeout line per tile. A new domain got a tile
// from the server and nothing on the dashboard: it sat on "Loading..." forever,
// which reads as "no mail" and is not. The list now comes from /resend/domains,
// which the server renders from the same registry the tile markup comes from, so
// the two cannot drift apart.
function renderInboxTile(cfg) {
  var card = document.getElementById(cfg.tile);
  if (!card) return;
  var emails = cfg.data || [];
  if (!emails.length) {
    card.innerHTML = '<div class="stat"><span class="label">No emails yet</span></div>';
    return;
  }
  // Grouped by recipient, because on a shared domain the question worth asking is
  // "who is this addressed to", not just "what arrived".
  var groups = {};
  emails.slice(0, cfg.scan).forEach(function(e) {
    var addr = Array.isArray(e.to) ? (e.to[0] || 'unknown') : (e.to || 'unknown');
    if (!groups[addr]) groups[addr] = [];
    groups[addr].push(e);
  });
  var html = '';
  var count = 0;
  Object.keys(groups).forEach(function(addr) {
    var msgs = groups[addr];
    html += '<div class="stat" style="border-bottom:1px solid #2A2E25;padding:0.4rem 0;">';
    html += '<span class="label" style="font-size:0.78rem;color:#63C7D4;">' + addr + '</span>';
    html += '<span class="value badge badge-info">' + msgs.length + '</span>';
    html += '</div>';
    msgs.forEach(function(m) {
      count++;
      if (count > cfg.list) return;
      html += '<div class="stat" style="padding:0.2rem 0 0.2rem 0.5rem;font-size:0.72rem;">';
      html += '<span class="label">' + (m.from || '').substring(0, 28) + '</span>';
      html += '<span class="value" style="color:#9AA091;">' + (m.subject || '').substring(0, 22) + '</span>';
      html += '</div>';
    });
  });
  if (!html) html = '<div class="stat"><span class="label">No emails yet</span></div>';
  card.innerHTML = html;
}

function loadInboxTiles() {
  fetch('/resend/domains').then(function(r) { return r.json(); }).then(function(list) {
    (list || []).forEach(function(cfg) {
      fetch(cfg.briefUrl).then(function(r) { return r.json(); }).then(function(data) {
        renderInboxTile({
          tile: cfg.tile,
          scan: cfg.scan || 20,
          list: cfg.list || 10,
          data: data.emails || data.recent || [],
        });
      }).catch(function() {
        // Deliberately distinct from "no mail": this tile cannot reach its inbox,
        // which is an operator problem rather than a quiet one.
        var el = document.getElementById(cfg.tile);
        if (el) el.innerHTML = '<div class="stat"><span class="label">Inbox unavailable</span></div>';
      });
    });
  }).catch(function() {
    document.querySelectorAll('[id$="-inbox"]').forEach(function(el) {
      el.innerHTML = '<div class="stat"><span class="label">Inbox unavailable</span></div>';
    });
  });
}

// Staggered start, as before, so the dashboard does not fire every fetch at once
// on load.
setTimeout(function() { loadInboxTiles(); setInterval(loadInboxTiles, 15000); }, 6000);

  // XMRT DAO Health — dynamic data from the local edge-function layer
  function loadDaoHealth() {
    apiFetch('/api/dao/health', { signal: AbortSignal.timeout(25000) })
      .then(function(r){return r.json();})
      .then(function(d){
        var statusEl = document.getElementById('dao-health-status');
        var fnEl = document.getElementById('dao-fn-calls');
        var agentEl = document.getElementById('dao-agent-count');
        var taskEl = document.getElementById('dao-task-count');
        var gossipEl = document.getElementById('dao-gossip-status');
        var scoreEl = document.getElementById('dao-health-score');

        // The /api/dao/health endpoint returns: { health: <system-health>, status: <system-status> }
        // Each of those has its own nested structure: system-health returns { health: { overall_health: {...} } }
        // and system-status returns { status: { overall_status: '...', components: {...} } }.
        // The wrapper endpoint preserves those keys, so we end up with d.health.health.overall_health
        // and d.status.status.components. Tolerant code below handles both nesting depths.
        var h = (d.health && d.health.overall_health) ? d.health
             : (d.health && d.health.health)        ? d.health.health
             : null;
        var s = (d.status && d.status.components) ? d.status
             : (d.status && d.status.status)      ? d.status.status
             : null;
        if (!h && !s) {
          if (statusEl) statusEl.textContent = 'unavailable';
        }

        if (h && h.overall_health) {
          var score = h.overall_health.score || 0;
          var status = h.overall_health.status || 'unknown';
          var badgeClass = score >= 80 ? 'badge-ok' : score >= 50 ? 'badge-warn' : 'badge-err';
          if (statusEl) statusEl.innerHTML = '<span class="badge ' + badgeClass + '">' + status.toUpperCase() + ' (' + score + '/100)</span>';
          if (scoreEl) scoreEl.textContent = score + ' / 100 (' + status + ')';
        } else if (s && (s.overall_status || s.health_score !== undefined)) {
          var score2 = s.health_score || 0;
          var status2 = s.overall_status || 'unknown';
          var badgeClass2 = score2 >= 80 ? 'badge-ok' : score2 >= 50 ? 'badge-warn' : 'badge-err';
          if (statusEl) statusEl.innerHTML = '<span class="badge ' + badgeClass2 + '">' + status2.toUpperCase() + ' (' + score2 + '/100)</span>';
          if (scoreEl) scoreEl.textContent = score2 + ' / 100 (' + status2 + ')';
        }

        if (h && h.components) {
          if (fnEl && h.components.edge_functions && h.components.edge_functions.deployed) {
            fnEl.textContent = h.components.edge_functions.deployed + ' deployed';
          } else if (fnEl && s && s.components && s.components.edge_functions) {
            fnEl.textContent = (s.components.edge_functions.total_calls_24h || 0) + ' calls / 24h';
          }
          if (agentEl && h.components.agents) {
            var agents = h.components.agents;
            // Handle both shapes: {IDLE,BUSY,OFFLINE} and {total,busy}
            var total = (agents.total !== undefined) ? agents.total
                      : ((agents.IDLE || 0) + (agents.BUSY || 0) + (agents.OFFLINE || 0));
            var busy = (agents.busy !== undefined) ? agents.busy : (agents.BUSY || 0);
            agentEl.textContent = total + ' (' + busy + ' busy)';
          } else if (agentEl && s && s.components && s.components.agents && s.components.agents.stats) {
            var a2 = s.components.agents.stats;
            agentEl.textContent = (a2.total || 0) + ' (' + (a2.busy || 0) + ' busy)';
          }
          if (taskEl && s && s.components && s.components.tasks && s.components.tasks.stats) {
            var t = s.components.tasks.stats;
            taskEl.textContent = (t.total || 0) + ' (' + (t.completed || 0) + ' done)';
          } else if (taskEl && h.components.tasks) {
            var tt = h.components.tasks;
            // Handle both shapes: {total,completed} and {total,COMPLETED}
            var tTotal = (tt.total !== undefined) ? tt.total : 0;
            var tDone = (tt.completed !== undefined) ? tt.completed : (tt.COMPLETED || 0);
            taskEl.textContent = tTotal + ' (' + tDone + ' done)';
          }
        }

        // Render supervisor service statuses from d.services
        var svcEl = document.getElementById('dao-service-status');
        if (svcEl && d.services && typeof d.services === 'object') {
          var keys = Object.keys(d.services);
          if (keys.length === 0) {
            svcEl.innerHTML = '<span class="badge badge-warn">no services</span>';
          } else {
            var running = 0, down = 0;
            keys.forEach(function(k){
              if (d.services[k].uptimeSec > 0) running++; else down++;
            });
            var badgeClass = down === 0 ? 'badge-ok' : (running > 0 ? 'badge-warn' : 'badge-err');
            svcEl.innerHTML = '<span class="badge ' + badgeClass + '">' + running + ' up / ' + (running + down) + ' total</span>';
            // Also populate a small hover tooltip with individual service statuses
            svcEl.title = keys.map(function(k){
              var s = d.services[k];
              var uptime = s.uptimeSec > 0 ? Math.floor(s.uptimeSec / 60) + 'm' : 'down';
              return k + ' (pid ' + (s.childPid || '-') + ', ' + uptime + ', restarts: ' + s.restartCount + ')';
            }).join(' | ');
          }
        } else if (svcEl) {
          svcEl.textContent = 'unavailable';
        }

        // Check gossip hub separately
        apiFetch('/api/dao/gossip?topic=fleet-broadcast&limit=1', { signal: AbortSignal.timeout(25000) })
          .then(function(r){return r.json();})
          .then(function(g){
            if (gossipEl) {
              if (g.success && g.messages && g.messages.length > 0) {
                var lastMsg = g.messages[0];
                var minsAgo = Math.round((Date.now() - new Date(lastMsg.timestamp).getTime()) / 60000);
                gossipEl.innerHTML = '<span class="badge badge-ok">' + (minsAgo < 5 ? 'active' : minsAgo + 'm ago') + '</span>';
              } else {
                gossipEl.innerHTML = '<span class="badge badge-warn">quiet</span>';
              }
            }
          })
          .catch(function(){
            if (gossipEl) gossipEl.innerHTML = '<span class="badge badge-err">offline</span>';
          });
      })
      .catch(function(){
        var statusEl = document.getElementById('dao-health-status');
        if (statusEl) statusEl.textContent = 'offline';
      });
  }
  setTimeout(function() { loadDaoHealth(); setInterval(loadDaoHealth, 30000); }, 7500);

  // GitHub Activity — dynamic data from GitHub API
  // Bails for the same reason as loadUniversityStatus: its tile was removed with
  // Campus Intelligence on 2026-10-08. It was already null-safe on every write,
  // so this was never throwing — but it kept hitting /api/dao/github once a
  // minute to render into nothing.
  function loadGithubActivity() {
    if (!document.getElementById('gh-repo-count')) return;
    apiFetch('/api/dao/github', { signal: AbortSignal.timeout(25000) })
      .then(function(r){return r.json();})
      .then(function(d){
        var repoEl = document.getElementById('gh-repo-count');
        var commitEl = document.getElementById('gh-last-commit');
        var recentEl = document.getElementById('gh-recent-commits');

        if (d.total_repos) {
          if (repoEl) repoEl.textContent = d.total_repos + ' repos';
        }

        if (d.recent_commits && d.recent_commits.length > 0) {
          var last = d.recent_commits[0];
          var NL = String.fromCharCode(10);
          var lastMsg = (last.commit && last.commit.message) ? last.commit.message.split(NL)[0].slice(0, 35) : 'recent commit';
          var lastWhen = new Date(last.commit.author.date).toLocaleDateString();
          var lastRepo = last._repo ? ' [' + last._repo + ']' : '';
          if (commitEl) commitEl.textContent = lastMsg + lastRepo + ' (' + lastWhen + ')';

          // Show last 5 commits across all repos with repo tag
          if (recentEl) {
            recentEl.innerHTML = d.recent_commits.slice(0,5).map(function(c){
              var m = (c.commit && c.commit.message) ? c.commit.message.split(NL)[0].slice(0, 28) : '?';
              var dd = new Date(c.commit.author.date).toLocaleDateString();
              var repo = c._repo ? '<span style="color:#8FC97A;">' + c._repo + '</span> ' : '';
              return '<div style="font-size:0.65rem;color:#9AA091;margin:2px 0;">' + repo + m + ' <span style="color:#9AA091;">(' + dd + ')</span></div>';
            }).join('');
          }
        }
      })
      .catch(function(){
        var repoEl = document.getElementById('gh-repo-count');
        if (repoEl) repoEl.textContent = 'unavailable';
      });
  }
  setTimeout(function() { loadGithubActivity(); setInterval(loadGithubActivity, 60000); }, 8000);

  // PFP Campaign — live stats
  //
  // The endpoints now read the schedulers' own state files rather than per-send
  // append files that no longer exist, so these fields can arrive as null when a
  // number is genuinely unknown. null means "not tracked"; 0 means "there were
  // none". Writing null straight into textContent would render the word "null"
  // on the tile, so it is rendered as a dash instead.
  function showOrDash(el, value) {
    if (el && value !== null && value !== undefined) el.textContent = value;
    else if (el) el.textContent = '—';
  }

  function loadPfpCampaign() {
    apiFetch('/api/campaign/pfp', { signal: AbortSignal.timeout(25000) })
      .then(function(r){return r.json();})
      .then(function(d){
        if (!d.success) return;
        var el = function(id){return document.getElementById(id);};
        showOrDash(el('pfp-pool'), d.poolSize);
        showOrDash(el('pfp-sent-total'), d.totalSent);
        showOrDash(el('pfp-fresh'), d.freshAvailable);
        showOrDash(el('pfp-last-run'), d.campaignLastRun);
        showOrDash(el('pfp-sent-errors'), d.sendErrors);
        // Dropped rather than updated: pfp-sent-today was removed from the tile
        // because the scheduler keeps no per-day breakdown to source it from.
      });
  }
  setTimeout(function() { loadPfpCampaign(); setInterval(loadPfpCampaign, 30000); }, 8500);

  // 31 Harbor Campaign — live stats
  function loadHarborCampaign() {
    apiFetch('/api/campaign/31harbor', { signal: AbortSignal.timeout(25000) })
      .then(function(r){return r.json();})
      .then(function(d){
        if (!d.success) return;
        var el = function(id){return document.getElementById(id);};
        showOrDash(el('harbor-pool'), d.harborPoolSize);
        showOrDash(el('harbor-sent-total'), d.harborSentTotal);
        showOrDash(el('harbor-fresh'), d.harborFresh);
        showOrDash(el('harbor-last-run'), d.harborLastRun);
        showOrDash(el('harbor-sent-errors'), d.sendErrors);
        showOrDash(el('harbor-last-scrape'), d.lastScrapeDay);
      });
  }
  setTimeout(function() { loadHarborCampaign(); setInterval(loadHarborCampaign, 30000); }, 9000);

  // PFP Leads — live from pfp_leads table via local-sb
  function loadPfpLeads() {
    apiFetch('/api/leads/pfp', { signal: AbortSignal.timeout(25000) })
      .then(function(r){return r.json();})
      .then(function(d){
        if (!d.success) return;
        var el = function(id){return document.getElementById(id);};
        if (el('pfp-leads-total')) el('pfp-leads-total').textContent = d.total;
        if (el('pfp-leads-by-status')) {
          var parts = [];
          for (var k in d.byStatus) parts.push(k + ':' + d.byStatus[k]);
          el('pfp-leads-by-status').textContent = parts.join(' · ');
        }
        if (el('pfp-leads-by-source')) {
          var parts = [];
          for (var k in d.bySource) parts.push(k + ':' + d.bySource[k]);
          el('pfp-leads-by-source').textContent = parts.join(' · ');
        }
        if (el('pfp-leads-hot')) el('pfp-leads-hot').textContent = d.highRated.length;
        if (el('pfp-leads-newest') && d.newest) {
          var n = d.newest;
          el('pfp-leads-newest').textContent = (n.contact_name || '?') + ' — ' + (n.contact_email || '') + ' [' + (n.source || '?') + ']';
        }
      });
  }
  setTimeout(function() { loadPfpLeads(); setInterval(loadPfpLeads, 30000); }, 9500);

  function renderFunctions() {
    const search = document.getElementById('search').value.toLowerCase();
    const methodFilter = document.getElementById('methodFilter').value;
    const typeFilter = document.getElementById('typeFilter').value;

    // The catalog returns `description`, not `desc`, and carries no `methods` or
    // `type` at all. This code read `f.desc` and called `f.methods.includes()`,
    // so every search threw a TypeError on the first row and the table rendered
    // empty - while the endpoint column, built from f.name, still worked. That
    // asymmetry is what made it look like a truncated table rather than a
    // mismatch: the names and URLs appeared, the descriptions did not.
    //
    // Derived here instead of in the API, because method and type are presentational
    // and the catalog is also consumed by agents that should see the raw record.
    // Normalising in one place means a future field rename is a one-line change
    // rather than a hunt through the renderer.
    const rows = functions.map(f => {
      const cap = Array.isArray(f.capabilities) ? f.capabilities : [];
      const desc = f.description || f.desc || '';
      // A capability naming an HTTP verb is the only evidence of a method here.
      // Absent that, POST is the honest default for an edge function that does
      // work, and it matches what the rest of this renderer already assumed.
      const methods = Array.isArray(f.methods) && f.methods.length
        ? f.methods
        : (cap.find(c => /^(GET|POST|PUT|PATCH|DELETE)$/i.test(c)) || ['POST']);
      return {
        name: f.name || '',
        desc: desc,
        // The catalog has no notion of this. "simple endpoint" is the truthful
        // label: these are callable HTTP functions, not multi-action workflows.
        // The type column previously showed 'simple' for everything, which was
        // hardcoded rather than wrong, so this preserves that output.
        type: f.type || 'simple endpoint',
        methods: methods,
      };
    });

    let filtered = rows.filter(f => {
      if (search && !f.name.toLowerCase().includes(search) && !f.desc.toLowerCase().includes(search)) return false;
      if (methodFilter && !f.methods.includes(methodFilter)) return false;
      if (typeFilter === 'simple' && f.type !== 'simple endpoint') return false;
      if (typeFilter === 'workflow' && f.type !== 'multi-action workflow') return false;
      return true;
    });

    filtered.sort((a, b) => {
      let va = (a[sortKey] || '').toString().toLowerCase();
      let vb = (b[sortKey] || '').toString().toLowerCase();
      return va < vb ? -sortDir : va > vb ? sortDir : 0;
    });

    // A count that can disagree with the row count is worse than no count, so
    // both come from the same array. Previously resultCount came from `filtered`
    // while the body was built from a separately-normalised list, and the two
    // could disagree with no indication of which was right.
    document.getElementById('resultCount').textContent = filtered.length + ' of ' + rows.length + ' shown';

    document.getElementById('fnBody').innerHTML = filtered.map(f => {
      const methods = (f.methods || ['POST']).map(m =>
        '<span class="fn-method method-' + m + '">' + m + '</span>'
      ).join('');
      const typeTag = f.type === 'multi-action workflow'
        ? '<span class="tag-workflow">workflow</span>'
        : '<span class="tag-simple">simple</span>';
      
      // Estimate timeout based on function type and name
      var timeout = '10s';
      var name = (f.name || '').toLowerCase();
      if (name.includes('curiosity') || name.includes('explore')) timeout = '45s';
      else if (name.includes('search') || name.includes('exa')) timeout = '20s';
      else if (name.includes('research') || name.includes('intelligence')) timeout = '30s';
      else if (name.includes('python') || name.includes('jupyter')) timeout = '60s';
      else if (name.includes('browse') || name.includes('scrape') || name.includes('playwright')) timeout = '30s';
      else if (name.includes('chat') || name.includes('ai-')) timeout = '25s';
      else if (name.includes('booking') || name.includes('quote') || name.includes('template') || name.includes('pfp')) timeout = '30s';
      else if (name.includes('generate') || name.includes('stripe')) timeout = '15s';
      else if (f.type === 'multi-action workflow') timeout = '30s';
      
      const timeoutBadge = parseInt(timeout) > 20
        ? '<span class="badge badge-warn" style="font-size:0.65rem;">' + timeout + '</span>'
        : '<span class="badge badge-ok" style="font-size:0.65rem;">' + timeout + '</span>';
      
      const inputs = (f.inputs && f.inputs.length)
        ? f.inputs.map(i => '<span style="color:#DC8A1E">' + i + '</span>').join(', ')
        : '<span style="color:#6C7263">(see source)</span>';
      const endpoint = SUPABASE_URL + '/functions/v1/' + f.name;
      
      return '<tr>' +
        '<td class="fn-name">' + f.name + '</td>' +
        '<td class="fn-method-cell">' + methods + ' ' + timeoutBadge + '</td>' +
        '<td>' + typeTag + '</td>' +
        '<td class="fn-desc">' + (f.desc || '') + '</td>' +
        '<td class="endpoint-url"><span>' + endpoint + '</span></td>' +
        '</tr>';
    }).join('');
  }

  function filterFunctions() { renderFunctions(); }
  function sortBy(key) {
    if (sortKey === key) sortDir *= -1;
    else { sortKey = key; sortDir = 1; }
    renderFunctions();
  }
  
  // ── Fleet Chat Attachment Support ──
  // Track pending file to attach to next message
  var pendingFile = null;
  function attachFleetFile(input) {
    var file = input.files[0];
    if (!file) return;
    pendingFile = file;
    document.getElementById('fleet-chat-attach-status').textContent = '📎 ' + file.name + ' (' + (file.size / 1024).toFixed(1) + ' KB) — will attach with next message';
  }

  function sendFleetChat() {
    // Get or prompt for agent name (persisted in localStorage)
    var nameInput = document.getElementById('fleet-chat-name');
    var savedName = localStorage.getItem('fleet-chat-user-name');
    if (savedName && !nameInput.value) {
      nameInput.value = savedName;
    } else if (nameInput.value) {
      localStorage.setItem('fleet-chat-user-name', nameInput.value);
    }
    var agent = nameInput.value.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-') || 'user';
    // Prevent impersonating fleet agents — if name matches a reserved agent, suffix with -user
    var reservedAgents = ['vex','eliza','hermes','alice','trib','arch','builder','sovereign','trustgraph','dao','global-communicator','laura','community-manager','project-manager','devrel','liaison'];
    if (reservedAgents.indexOf(agent) !== -1) {
      agent = agent + '-user';
      nameInput.value = agent;
    }
    var displayName = nameInput.value.trim() || agent;
    var input = document.getElementById('fleet-chat-input');
    var msgs = document.getElementById('fleet-chat-msgs');
    var msg = input.value.trim();
    if (!msg) return;
    input.value = '';
    var tempId = 'opt-' + Date.now();
    msgs.innerHTML += '<div style="margin-bottom:6px;text-align:right;" data-id="' + tempId + '"><span style="color:#6C7263;font-size:10px;display:block;">' + displayName.toUpperCase() + '</span><span style="background:#15262B;color:#ECEDE6;padding:6px 10px;border-radius:6px;display:inline-block;font-size:13px;">' + msg.replace(/</g,'&lt;') + '</span></div>';
    document.getElementById('fleet-chat-status').textContent = '● sending...';
    document.getElementById('fleet-chat-status').style.color = '#DC8A1E';
    msgs.scrollTop = msgs.scrollHeight;
    apiFetch('/api/fleet-chat/send', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({agent:agent,displayName:displayName,message:msg,channel:'all'})})
      .then(function(r){return r.json();})
      .then(function(d){
        document.getElementById('fleet-chat-status').textContent = '● connected';
        document.getElementById('fleet-chat-status').style.color = '#8FC97A';
        // If there's a pending file, upload it as an attachment to this message
        if (pendingFile && d.message && d.message.id) {
          var file = pendingFile;
          pendingFile = null;
          document.getElementById('fleet-chat-attach-status').textContent = '📤 Uploading ' + file.name + '...';
          var reader = new FileReader();
          reader.onload = function(e) {
            var content = e.target.result;
            // For text files, send the content directly. For binary, send base64.
            var payload = {
              message_id: d.message.id,
              agent_id: agent,
              filename: file.name,
              file_type: file.type || 'application/octet-stream',
              content: content,
              content_preview: content.slice(0, 500),
            };
            apiFetch('/api/fleet-chat/attach', {
              method: 'POST',
              headers: {'Content-Type': 'application/json'},
              body: JSON.stringify(payload),
            }).then(function(r){return r.json();}).then(function(ar){
              document.getElementById('fleet-chat-attach-status').textContent = '✅ Attached ' + file.name;
              loadFleetChat();
            }).catch(function(err){
              document.getElementById('fleet-chat-attach-status').textContent = '❌ Upload failed: ' + err.message;
            });
          };
          reader.readAsDataURL(file);
        }
        // Remove optimistic message, let poll re-add with real data-id
        var opt = msgs.querySelector('[data-id="' + tempId + '"]');
        if (opt) opt.remove();
        loadFleetChat();
      }).catch(function(e){
        document.getElementById('fleet-chat-status').textContent = '● error: ' + e.message;
        document.getElementById('fleet-chat-status').style.color = '#E4695A';
      });
  }

  // Poll for new fleet messages
  var lastFleetTs = 0;
  function fetchFleetMessages() {
    var msgs = document.getElementById('fleet-chat-msgs');
    var url = '/api/fleet-chat/messages?limit=50';
    if (lastFleetTs > 0) url += '&since=' + lastFleetTs;
    apiFetch(url, { signal: AbortSignal.timeout(8000) })
      .then(function(r){return r.json();})
      .then(function(d){
        if (d.messages && d.messages.length > 0) {
          // On first load, clear the placeholder
          if (lastFleetTs === 0) msgs.innerHTML = '';
          for (var i = 0; i < d.messages.length; i++) {
            var m = d.messages[i];
            if (m.ts <= lastFleetTs) continue;
            var color = m.agent === 'vex' ? '#2A2114' : m.agent === 'eliza' ? '#16281C' : '#1E1728';
            var label = m.agentLabel || m.agent;
            // Check if message already displayed
            var existing = msgs.querySelector('[data-id="' + m.id + '"]');
            if (existing) continue;
            var div = document.createElement('div');
            div.style.marginBottom = '6px';
            div.setAttribute('data-id', m.id);
            var msgHtml = '<span style="color:#6C7263;font-size:10px;display:block;">' + label + '</span><span class="fleet-msg-body" style="background:' + color + ';color:#ECEDE6;padding:6px 10px;border-radius:6px;display:inline-block;font-size:13px;max-width:100%;">' + renderMarkdown(m.message || '') + '</span>';
            // Check for attachments on this message
            if (m.id) {
              apiFetch('/api/fleet-chat/attachments/' + encodeURIComponent(m.id), { signal: AbortSignal.timeout(5000) })
                .then(function(r){return r.json();})
                .then(function(ad){
                  if (ad.attachments && ad.attachments.length > 0) {
                    var attHtml = '<div style="margin-top:4px;font-size:10px;">';
                    ad.attachments.forEach(function(a){
                      attHtml += '<span style="color:#A98AD6;cursor:pointer;" onclick="window.open(\'/api/fleet-chat/attachments/' + a.id + '/content\',\'_blank\')">📎 ' + a.filename + ' (' + (a.file_size / 1024).toFixed(1) + ' KB)</span> ';
                    });
                    attHtml += '</div>';
                    var attDiv = div.querySelector('.fleet-attachments');
                    if (!attDiv) {
                      attDiv = document.createElement('div');
                      attDiv.className = 'fleet-attachments';
                      div.appendChild(attDiv);
                    }
                    attDiv.innerHTML = attHtml;
                  }
                }).catch(function(){});
            }
            msgs.appendChild(div);
            lastFleetTs = Math.max(lastFleetTs, m.ts);
          }
          msgs.scrollTop = msgs.scrollHeight;
        }
        document.getElementById('fleet-chat-status').textContent = '● connected';
        document.getElementById('fleet-chat-status').style.color = '#8FC97A';
      }).catch(function(e){
        document.getElementById('fleet-chat-status').textContent = '● polling error';
        document.getElementById('fleet-chat-status').style.color = '#E4695A';
      });
  }

  // Markdown renderer is loaded from /static/markdown.js to keep the template literal escape-free.

  // ── Bulletin Board Functions ────────────────────────────────
  var boardData = { topics: [] };
  var boardCurrentTopic = null;
  var boardStatusFilter = "all"; // all, active, in-progress, completed, archived
  var boardLastPostCount = 0;
    var boardLoadSeq = 0;
  // board-status lived in a tile that no longer exists; the full board uses
  // board-status-full. One guarded accessor so a failed fetch can never throw
  // inside its own error handler again.
  function boardStatusEl() {
    return document.getElementById('board-status-full') || document.getElementById('board-status');
  }
    function loadBoard() {
      var seq = Date.now();
      boardLoadSeq = seq;
      apiFetch("/api/bulletin/topics", { signal: AbortSignal.timeout(25000) })
      .then(function(r){ return r.json(); })
      .then(function(d){
              if (seq !== boardLoadSeq) return; // stale
              var prevCount = boardData.topics ? boardData.topics.length : 0;
        var prevPosts = boardLastPostCount;
        boardData = d;
        renderBoardTopics();
        boardStatusEl().textContent = "● loaded";
        boardStatusEl().style.color = "#8FC97A";
        var newCount = boardData.topics.length;
        var totalPosts = boardData.topics.reduce(function(sum, t) { return sum + (t.posts || []).length; }, 0);
        if (newCount !== prevCount || totalPosts !== prevPosts) {
          var ind = document.getElementById("board-updated-indicator");
          if (ind) { ind.style.display = "inline"; setTimeout(function(){ if(ind) ind.style.display = "none"; }, 10000); }
        }
        boardLastPostCount = totalPosts;
      })
      .catch(function(e){
        boardStatusEl().textContent = "● error: " + e.message;
        boardStatusEl().style.color = "#E4695A";
      });
  }
  
  function setBoardFilter(filter) {
    boardStatusFilter = filter;
    // Update filter tab styling
    var filters = document.querySelectorAll('#board-filter-bar .board-filter');
    for (var i = 0; i < filters.length; i++) {
      var cls = filters[i].getAttribute('data-filter') === filter ? 'board-filter active' : 'board-filter';
      filters[i].className = cls;
    }
    renderBoardTopics();
  }

  // Quick create (prompt-based) — used by the Quarterdeck "+ new" link.
  // Falls through to the form-based createBoardTopic() below if a form
  // is present (Full Board view).
  function quickCreateBoardTopic() {
    var title = prompt('Resolution title:');
    if (!title) return;
    var desc = prompt('Short description / first post (optional):') || title;
    apiFetch('/api/bulletin/topics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: title, creator: 'Joe', status: 'active' }),
    })
    .then(function(r){ return r.json(); })
    .then(function(d){
      if (d.error) { alert('Create failed: ' + d.error); return; }
      if (desc && desc !== title) {
        return apiFetch('/api/bulletin/topics/' + d.topic.id + '/posts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ author: 'Joe', agent: 'joe', message: desc }),
        });
      }
    })
    .then(function(){ loadBoard(); renderBoardTopics(); })
    .catch(function(e){ alert('Network error: ' + e.message); });
  }
  window.quickCreateBoardTopic = quickCreateBoardTopic;
  
  function getStatusBadge(status) {
    var colors = {
      'active': 'background:#16281C;color:#8FC97A;',
      'in-progress': 'background:#2A2114;color:#DC8A1E;',
      'completed': 'background:#15262B;color:#63C7D4;',
      'archived': 'background:#22251F;color:#9AA091;'
    };
    var label = status === 'in-progress' ? 'in progress' : status;
    return '<span style="' + (colors[status] || colors.active) + 'padding:1px 6px;border-radius:8px;font-size:9px;font-weight:600;text-transform:uppercase;letter-spacing:0.03em;">' + label + '</span>';
  }
  
  function renderBoardTopics() {
    var list = document.getElementById('board-topics-list');
    var listFull = document.getElementById('board-topics-list-full');
    var filtered = boardData.topics;
    if (boardStatusFilter !== 'all') {
      filtered = filtered.filter(function(t) { return t.status === boardStatusFilter; });
    }
    if (!filtered || filtered.length === 0) {
      var emptyMsg = '<div style="color:#9AA091;text-align:center;padding:20px 0;font-size:12px;">' +
        (boardStatusFilter !== 'all' ? 'No ' + boardStatusFilter + ' topics.' : 'No topics yet. Create one to start tracking progress.') +
        '</div>';
      if (list) list.innerHTML = emptyMsg;
      if (listFull) listFull.innerHTML = emptyMsg;
      return;
    }
    var html = '';
    for (var i = 0; i < filtered.length; i++) {
      var t = filtered[i];
      var postCount = (t.posts || []).length;
      var lastPost = postCount > 0 ? t.posts[t.posts.length - 1] : null;
      var active = boardCurrentTopic && boardCurrentTopic.id === t.id ? ' active' : '';
      var pinIcon = t.pinned ? '<span style="color:#DC8A1E;font-size:10px;">📌</span> ' : '';
      var assignBadge = t.assigned_agent ? '<span style="color:#63C7D4;font-size:9px;">@' + t.assigned_agent + '</span>' : '';
      html += '<div class="board-topic' + active + '" data-topic-id="' + t.id + '">';
      html += '<div class="board-topic-title">' + pinIcon + getStatusBadge(t.status) + ' ' + t.title.replace(/</g,'&lt;') + '</div>';
      html += '<div class="board-topic-meta">' + postCount + ' post' + (postCount !== 1 ? 's' : '') + ' \u2022 by ' + t.creator + ' \u2022 ' + (t.created_at || '').slice(0,10);
      if (assignBadge) html += ' \u2022 ' + assignBadge;
      if (lastPost) html += ' \u2022 Last: ' + lastPost.author + ' ' + timeAgo(lastPost.ts);
      html += '</div></div>';
    }
    if (list) list.innerHTML = html;
    if (listFull) listFull.innerHTML = html;
    
    // Attach click delegation for board topics (hero section)
    var topicsContainer = document.getElementById('board-topics-list');
    if (topicsContainer) {
      topicsContainer.onclick = function(e) {
        var target = e.target;
        while (target && target !== topicsContainer) {
          if (target.hasAttribute && target.hasAttribute('data-topic-id')) {
            openBoardTopic(target.getAttribute('data-topic-id'));
            return;
          }
          target = target.parentNode;
        }
      };
    }
    // Attach click delegation for board topics (full board)
    var topicsContainerFull = document.getElementById('board-topics-list-full');
    if (topicsContainerFull) {
      topicsContainerFull.onclick = function(e) {
        var target = e.target;
        while (target && target !== topicsContainerFull) {
          if (target.hasAttribute && target.hasAttribute('data-topic-id')) {
            openBoardTopic(target.getAttribute('data-topic-id'));
            return;
          }
          target = target.parentNode;
        }
      };
    }
  }
  
  function openBoardTopic(id) {
    boardCurrentTopic = null;
    for (var i = 0; i < boardData.topics.length; i++) {
      if (boardData.topics[i].id === id) {
        boardCurrentTopic = boardData.topics[i];
        break;
      }
    }
    if (!boardCurrentTopic) return;
    document.getElementById('board-topics-list').style.display = 'none';
    document.getElementById('board-topic-posts').style.display = 'block';
    document.getElementById('board-current-topic-title').textContent = boardCurrentTopic.title;
    
    // Update status badge in detail view
    document.getElementById('board-current-topic-status').innerHTML = getStatusBadge(boardCurrentTopic.status);
    document.getElementById('board-status-select').value = boardCurrentTopic.status;
    
    // Update assignment
    var assignEl = document.getElementById('board-current-topic-assignment');
    assignEl.textContent = boardCurrentTopic.assigned_agent ? '@' + boardCurrentTopic.assigned_agent : '';
    
    // Update pin button
    var pinBtn = document.getElementById('board-pin-btn');
    pinBtn.textContent = boardCurrentTopic.pinned ? 'Unpin' : 'Pin';
    pinBtn.style.borderColor = boardCurrentTopic.pinned ? '#DC8A1E' : '#3A3F31';
    
    renderBoardPosts();
  }
  
  function closeBoardTopic() {
    boardCurrentTopic = null;
    document.getElementById('board-topics-list').style.display = '';
    document.getElementById('board-topic-posts').style.display = 'none';
  }
  
  function renderBoardPosts() {
    var list = document.getElementById('board-posts-list');
    if (!boardCurrentTopic || !boardCurrentTopic.posts || boardCurrentTopic.posts.length === 0) {
      list.innerHTML = '<div style="color:#9AA091;text-align:center;padding:15px 0;font-size:12px;">No posts yet. Be the first!</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < boardCurrentTopic.posts.length; i++) {
      var p = boardCurrentTopic.posts[i];
      var agentClass = 'board-agent-' + (p.agent || 'vex').toLowerCase();
      html += '<div class="board-post">';
      html += '<div class="board-post-header"><span class="board-agent-badge ' + agentClass + '">' + (p.agent || 'agent').toUpperCase() + '</span> ' + timeAgo(p.ts);
      html += '<span style="float:right;font-size:9px;color:#9AA091;cursor:pointer;" onclick="deleteBoardPost(' + "'" + p.id + "'" + ')" title="Delete post">✕</span>';
      html += '</div>';
      html += '<div class="board-post-body">' + renderMarkdown(p.message) + '</div>';
      html += '</div>';
    }
    list.innerHTML = html;
    list.scrollTop = list.scrollHeight;
  }
  
  function createBoardTopic() {
    var input = document.getElementById('board-new-topic-input');
    var title = input.value.trim();
    if (!title) return;
    input.value = '';
    var agent = getBoardAgent();
    var statusSelect = document.getElementById('board-new-status');
    var status = statusSelect ? statusSelect.value : 'active';
    var assignInput = document.getElementById('board-new-assignment');
    var assigned_agent = assignInput ? assignInput.value.trim() || null : null;
    var pinnedCheck = document.getElementById('board-new-pinned');
    var pinned = pinnedCheck ? pinnedCheck.checked : false;
    apiFetch('/api/bulletin/topics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: title, creator: agent, status: status, assigned_agent: assigned_agent, pinned: pinned })
    })
      .then(function(r) { return r.json(); })
      .then(function(d) {
        if (d.success) {
          if (assignInput) assignInput.value = '';
          if (pinnedCheck) pinnedCheck.checked = false;
          if (statusSelect) statusSelect.value = 'active';
          switchBoardView('topics');
          loadBoard();
        }
      })
      .catch(function(e) {
        boardStatusEl().textContent = '\u2716 error: ' + e.message;
        boardStatusEl().style.color = '#E4695A';
      });
  }
  
  function changeTopicStatus(newStatus) {
    if (!boardCurrentTopic) return;
    apiFetch('/api/bulletin/topics/' + boardCurrentTopic.id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: newStatus })
    })
      .then(function(r) { return r.json(); })
      .then(function(d) {
        if (d.success) {
          boardCurrentTopic.status = newStatus;
          document.getElementById('board-current-topic-status').innerHTML = getStatusBadge(newStatus);
          loadBoard();
        }
      })
      .catch(function(e) {
        boardStatusEl().textContent = '\u2716 error: ' + e.message;
      });
  }

  // Rename current topic. Works for both humans (prompt) and agents (PATCH /api/bulletin/topics/:id with {title}).
  // The endpoint accepts arbitrary field updates so a single PATCH can set title + status + assigned_agent + pinned in one call.
  function renameBoardTopic() {
    if (!boardCurrentTopic) return;
    var current = boardCurrentTopic.title || '';
    var next = prompt('Rename topic:', current);
    if (next === null) return;
    next = next.trim();
    if (!next) { alert('Title cannot be empty.'); return; }
    if (next === current) return;
    apiFetch('/api/bulletin/topics/' + boardCurrentTopic.id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: next })
    })
      .then(function(r) { return r.json(); })
      .then(function(d) {
        if (d.success) {
          boardCurrentTopic.title = d.topic.title;
          document.getElementById('board-current-topic-title').textContent = d.topic.title;
          // Also update the in-memory list so the sidebar shows the new title after re-render
          for (var i = 0; i < boardData.topics.length; i++) {
            if (boardData.topics[i].id === d.topic.id) boardData.topics[i].title = d.topic.title;
          }
          loadBoard();
          boardStatusEl().textContent = '\u2713 renamed';
          boardStatusEl().style.color = '#8FC97A';
        } else {
          boardStatusEl().textContent = '\u2716 rename failed: ' + (d.error || 'unknown');
          boardStatusEl().style.color = '#E4695A';
        }
      })
      .catch(function(e) {
        boardStatusEl().textContent = '\u2716 error: ' + e.message;
        boardStatusEl().style.color = '#E4695A';
      });
  }

  function togglePinTopic() {
    if (!boardCurrentTopic) return;
    var newPinned = !boardCurrentTopic.pinned;
    apiFetch('/api/bulletin/topics/' + boardCurrentTopic.id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pinned: newPinned })
    })
      .then(function(r) { return r.json(); })
      .then(function(d) {
        if (d.success) {
          boardCurrentTopic.pinned = newPinned;
          var pinBtn = document.getElementById('board-pin-btn');
          pinBtn.textContent = newPinned ? 'Unpin' : 'Pin';
          pinBtn.style.borderColor = newPinned ? '#DC8A1E' : '#3A3F31';
          loadBoard();
        }
      })
      .catch(function(e) {
        boardStatusEl().textContent = '\u2716 error: ' + e.message;
      });
  }
  
  function sendBoardPost() {
    if (!boardCurrentTopic) return;
    var input = document.getElementById('board-post-input');
    var msg = input.value.trim();
    if (!msg) return;
    input.value = '';
    var agent = getBoardAgent();
    apiFetch('/api/bulletin/topics/' + boardCurrentTopic.id + '/posts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ author: agent, message: msg, agent: agent })
    })
      .then(function(r) { return r.json(); })
      .then(function(d) {
        if (d.success) {
          loadBoard();
          // Re-open the current topic after reload
          setTimeout(function() { openBoardTopic(boardCurrentTopic.id); }, 100);
        }
      })
      .catch(function(e) {
        boardStatusEl().textContent = '\u2716 error: ' + e.message;
        boardStatusEl().style.color = '#E4695A';
      });
  }
  
  function deleteBoardPost(postId) {
    if (!boardCurrentTopic || !confirm('Delete this post?')) return;
    apiFetch('/api/bulletin/topics/' + boardCurrentTopic.id + '/posts/' + postId, {
      method: 'DELETE'
    })
      .then(function(r) { return r.json(); })
      .then(function(d) {
        if (d.success) {
          loadBoard();
          setTimeout(function() { openBoardTopic(boardCurrentTopic.id); }, 100);
        }
      })
      .catch(function(e) {
        boardStatusEl().textContent = '\u2716 error: ' + e.message;
      });
  }
  
  function switchBoardView(view) {
    document.getElementById('tab-topics').className = 'board-tab' + (view === 'topics' ? ' active' : '');
    document.getElementById('tab-newtopic').className = 'board-tab' + (view === 'new' ? ' active' : '');
    document.getElementById('board-topics-view').style.display = view === 'topics' ? '' : 'none';
    document.getElementById('board-new-topic-view').style.display = view === 'new' ? '' : 'none';
    if (view === 'topics') closeBoardTopic();
  }
  
  function deleteBoardTopic() {
    if (!boardCurrentTopic || !confirm('Delete this resolution permanently?')) return;
    apiFetch('/api/bulletin/topics/' + boardCurrentTopic.id, {
      method: 'DELETE'
    })
      .then(function(r) { return r.json(); })
      .then(function(d) {
        if (d.success) {
          boardCurrentTopic = null;
          switchBoardView('topics');
          loadBoard();
        }
      })
      .catch(function(e) {
        boardStatusEl().textContent = '\u2716 error: ' + e.message;
        boardStatusEl().style.color = '#E4695A';
      });
  }

  function getBoardAgent() {
    var nameInput = document.getElementById('fleet-chat-name');
    return (nameInput ? nameInput.value.trim().toLowerCase().replace(/[^a-z0-9-]/g, '') : 'vex') || 'vex';
  }
  
  function timeAgo(ts) {
    var diff = Date.now() - (typeof ts === 'number' ? ts : new Date(ts).getTime());
    var mins = Math.floor(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return mins + 'm ago';
    var hours = Math.floor(mins / 60);
    if (hours < 24) return hours + 'h ago';
    var days = Math.floor(hours / 24);
    return days + 'd ago';
  }

  // Copy mining script to clipboard
  function copyMiningScript() {
    var el = document.getElementById('mining-script');
    var text = el.textContent || el.innerText;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function() {
        var orig = el.style.background;
        el.style.background = '#16281C';
        el.style.transition = 'background 0.3s';
        setTimeout(function(){ el.style.background = orig; }, 1000);
      }).catch(function(){});
    } else {
      // Fallback
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
  }

  // Load initial fleet messages + poll every 3 seconds (handled by loadFleetChat above)

  // Load bulletin board
  setTimeout(loadBoard, 1000);
  setInterval(loadBoard, 30000);

  // Next campaign drop calculation — Costa Rica time (UTC-6)
  (function() {
    var now = new Date();
    var hour = now.getUTCHours() - 6; // CR offset
    if (hour < 0) hour += 24;
    var min = now.getMinutes();
    var schedule = [8, 10, 12, 14, 16, 18]; // 8:30am, 10:30am, 12:30pm, 2:30pm, 4:30pm, 6:30pm CR
    var next = schedule.find(function(h) { return h > hour || (h === hour && min < 30); });
    var label;
    if (next === undefined) {
      label = 'Tomorrow 8:30AM CR';
    } else {
      var ampm = next >= 12 ? 'PM' : 'AM';
      var h12 = next > 12 ? next - 12 : (next === 0 ? 12 : next);
      label = h12 + ':30 ' + ampm + ' CR';
    }
    var el = document.getElementById('next-drop');
    if (el) el.textContent = label;
  })();

  // Next 31 Harbor drop — Eastern Time (UTC-4/UTC-5)
  (function() {
    var now = new Date();
    var etOffset = (now.getTimezoneOffset() === 240 || now.getTimezoneOffset() === 300)
      ? now.getTimezoneOffset() : 240;
    var hour = (now.getUTCHours() - etOffset / 60 + 24) % 24;
    var min = now.getMinutes();
    var schedule = [7, 9, 11]; // 7:00, 9:00, 11:00 AM ET send slots
    var next = schedule.find(function(h) { return h > hour || (h === hour && min < 1); });
    var label;
    if (next === undefined) {
      label = 'Tomorrow 7:00AM ET';
    } else {
      var ampm = next >= 12 ? 'PM' : 'AM';
      var h12 = next > 12 ? next - 12 : (next === 0 ? 12 : next);
      label = h12 + ':00 ' + ampm + ' ET';
    }
    var el = document.getElementById('harbor-next-drop');
    if (el) el.textContent = label;
  })();
  
// Mesh Network Particle Animation
//
// Kept deliberately. This is the one piece of the page that is motion for its
// own sake rather than a readout, it predates the rebrand, and it is what makes
// the command center feel alive rather than like a table.
//
// Colours are READ FROM THE THEME TOKENS rather than written inline. They used
// to be hardcoded rgba(255,102,0,...) - AstraGaze orange - so every palette
// change had to be repeated by hand in this file or the mesh silently kept the
// old brand while the rest of the page moved. Reading --gold / --ink makes that
// class of drift impossible, and it is why the mesh followed the rebrand
// without this file being told the new hex anywhere.
//
//   --gold  node fill, particle-to-particle links, and the lines that reach for
//           the cursor
//   --ink   the trail wash. This is the load-bearing one: it is a translucent
//           fillRect over the entire canvas EVERY frame, not a decoration, and
//           it has to sit just above --bg-primary or the wash bands into visible
//           steps and the whole field turns to mud. At 0.15 the particles leave
//           a comet tail.
(function(){
  const canvas = document.getElementById('mesh-bg');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  let W, H, particles = [];

  // Resolved once at start rather than per frame: getComputedStyle forces a
  // style recalc, and calling that inside a requestAnimationFrame loop on a page
  // this size is a real cost for a value that cannot change under us.
  const css = getComputedStyle(document.documentElement);
  const token = (name, fallback) => (css.getPropertyValue(name) || '').trim() || fallback;
  const GOLD = token('--gold', '#C9A227');
  const INK  = token('--ink',  '#0D0F0C');
  // rgba() built from the hex, because the per-frame alpha varies with pulse and
  // distance and cannot be a static string.
  const rgba = (hex, a) => {
    const n = parseInt(hex.slice(1), 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  };

  function resize() { W = canvas.width = innerWidth; H = canvas.height = innerHeight; }
  resize(); addEventListener('resize', resize);
  
  class Particle {
    constructor() {
      this.x = Math.random() * W; this.y = Math.random() * H;
      this.vx = (Math.random() - 0.5) * 0.4; this.vy = (Math.random() - 0.5) * 0.4;
      this.r = Math.random() * 1.5 + 1; this.life = Math.random() * 100;
    }
    update() {
      this.x += this.vx; this.y += this.vy; this.life++;
      if (this.x < 0 || this.x > W) this.vx *= -1;
      if (this.y < 0 || this.y > H) this.vy *= -1;
    }
    draw() {
      const pulse = 0.5 + 0.5 * Math.sin(this.life * 0.03);
      ctx.beginPath(); ctx.arc(this.x, this.y, this.r * pulse, 0, Math.PI * 2);
      ctx.fillStyle = rgba(GOLD, 0.4 * pulse); ctx.fill();
    }
  }
  for (let i = 0; i < 60; i++) particles.push(new Particle());
  
  let mouse = { x: W / 2, y: H / 2 };
  document.addEventListener('mousemove', function(e) { mouse.x = e.clientX; mouse.y = e.clientY; });
  
  function animate() {
    ctx.fillStyle = rgba(INK, 0.15); ctx.fillRect(0, 0, W, H);
    particles.forEach(function(p) { p.update(); p.draw(); });
    for (let i = 0; i < particles.length; i++) {
      for (let j = i + 1; j < particles.length; j++) {
        const dx = particles[i].x - particles[j].x, dy = particles[i].y - particles[j].y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < 150) {
          ctx.beginPath(); ctx.moveTo(particles[i].x, particles[i].y); ctx.lineTo(particles[j].x, particles[j].y);
          ctx.strokeStyle = rgba(GOLD, 0.12 * (1 - dist / 150)); ctx.lineWidth = 0.6; ctx.stroke();
        }
      }
      const dx = particles[i].x - mouse.x, dy = particles[i].y - mouse.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < 200) {
        ctx.beginPath(); ctx.moveTo(particles[i].x, particles[i].y); ctx.lineTo(mouse.x, mouse.y);
        ctx.strokeStyle = rgba(GOLD, 0.15 * (1 - dist / 200)); ctx.lineWidth = 0.8; ctx.stroke();
      }
    }
    requestAnimationFrame(animate);
  }
  animate();
})();

// ── Obsidian Knowledge Graph ──────────────────────────────────────
(function() {
  const canvas = document.getElementById('obsidian-graph-canvas');
  if (!canvas) return;
  const tooltip = document.getElementById('graph-tooltip');
  const nodeCountEl = document.getElementById('graph-node-count');

  let nodes = [], edges = [];
  let simNodes = [];
  let selectedNode = null;
  let hoveredNode = null;
  let trustScores = {}; // agent name -> { score, band, color }
  let focusNode = null; // camera orbits around this
  let focusAnim = 0; // 0..1 transition
  let focusFrom = { x: 0, y: 0, z: 1 };
  let W, H;

  // Camera state
  let camX = 0, camY = 0, camZ = 0.3, camRot = 0; // 30% default — see the whole galaxy unexploded
  let dragCam = false;
  let dragCamStart = { x: 0, y: 0, cx: 0, cy: 0 };
  let dragNode = null;
  let dragOff = { x: 0, y: 0 };
  let camZTarget = 0.3; // for smooth zoom transitions

  // Effect toggles
  let effectExplode = false; // OFF by default — start unexploded, click Explode for galaxy view
  let effectOrbit = true;    // on by default — orbital physics
  let effectLabels = true;   // on by default
  let effectTrust = true;    // on by default — show trust score arcs on agent nodes
  let effectCluster = false; // off by default — group nodes by category
  let effectRadial = false;  // off by default — concentric circular layout like cuttlefishclaws.com
  let effectFilter = false;  // off by default — hide low-trust / unconnected nodes
  let effectDb = true;       // on by default — show/hide DB table nodes
  let effectMemory = true;   // on by default — show/hide fleet memory nodes
  let effectSharedCtx = true; // on by default — show/hide shared-context nodes
  let effectCatalog = true;  // on by default — show/hide semantic catalog nodes
  let effectKnowledge = true; // on by default — show/hide knowledge-entity nodes

  window.toggleGraphEffect = function(name) {
    const btn = document.getElementById('b-' + name);
    let newState;
    if (name === 'explode') { effectExplode = !effectExplode; newState = effectExplode;
      // Zoom to 100% when exploded, back to 30% when unexploded
      if (effectExplode) { camZ = 1.0; } else { camZ = 0.3; }
    }
    else if (name === 'orbit') { effectOrbit = !effectOrbit; newState = effectOrbit; }
    else if (name === 'labels') { effectLabels = !effectLabels; newState = effectLabels; }
    else if (name === 'trust') { effectTrust = !effectTrust; newState = effectTrust; }
    else if (name === 'cluster') { effectCluster = !effectCluster; newState = effectCluster; }
    else if (name === 'radial') { effectRadial = !effectRadial; newState = effectRadial; }
    else if (name === 'filter') { effectFilter = !effectFilter; newState = effectFilter; }
    else if (name === 'db') { effectDb = !effectDb; newState = effectDb; }
    else if (name === 'memory') { effectMemory = !effectMemory; newState = effectMemory; }
    else if (name === 'sharedctx') { effectSharedCtx = !effectSharedCtx; newState = effectSharedCtx; }
    else if (name === 'catalog') { effectCatalog = !effectCatalog; newState = effectCatalog; }
    else if (name === 'knowledge') { effectKnowledge = !effectKnowledge; newState = effectKnowledge; }
    if (btn) {
      btn.classList.toggle('on', newState);
      var isDb = name === 'db';
      btn.style.background = newState ? (isDb ? 'rgba(143,201,122,0.08)' : 'rgba(169,138,214,0.08)') : 'rgba(107,107,128,0.04)';
      btn.style.borderColor = newState ? (isDb ? 'rgba(143,201,122,0.22)' : 'rgba(169,138,214,0.22)') : 'rgba(107,107,128,0.12)';
      btn.style.color = newState ? (isDb ? 'rgba(143,201,122,0.65)' : 'rgba(169,138,214,0.65)') : 'rgba(107,107,128,0.4)';
    }
  };

  const CAT_COLORS = {
    spa: '#8FC97A', backend: '#63C7D4', agent: '#A98AD6',
    infra: '#DC8A1E', system: '#C9A227', email: '#E4695A',
    db: '#8FC97A', mining: '#A98AD6', cert: '#E4695A',
    cron: '#63C7D4', 'edge-function': '#63C7D4', endpoint: '#63C7D4',
    github: '#A98AD6', tunnel: '#DC8A1E', campaign: '#DC8A1E',
    memory: '#E4695A', 'shared-context': '#63C7D4', catalog: '#DC8A1E',
    knowledge: '#8FC97A',
    other: '#9AA091'
  };

  // The TrustGraph engine's band names, and the colours the rest of the
  // dashboard uses for them. The engine's names are case-sensitive and
  // mixed — 'Trusted', 'Standard', 'Monitored', 'Cautious' in title case,
  // but 'SUSPENDED' and 'REVOKED' in caps — so the map has to match them
  // exactly. The old map had 'Suspended' in title case, which could never
  // match, and no entry for REVOKED at all.
  const TRUST_BAND_COLORS = {
    Trusted: '#8FC97A', Standard: '#63C7D4', Monitored: '#DC8A1E',
    Cautious: '#E4695A', SUSPENDED: '#9AA091', Suspended: '#9AA091',
    REVOKED: '#E4695A', Revoked: '#E4695A',
  };

  // ── Coordinate transforms ──
  function screenToWorld(sx, sy) {
    return { x: (sx - W/2) / camZ + camX, y: (sy - H/2) / camZ + camY };
  }
  function worldToScreen(wx, wy) {
    return { x: (wx - camX) * camZ + W/2, y: (wy - camY) * camZ + H/2 };
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    W = rect.width;
    H = rect.height;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
  }

  function initSimulation() {
    const cx = 0, cy = 0;
    simNodes = nodes.map((n, i) => ({
      ...n,
      x: cx, y: cy,
      vx: 0, vy: 0,
      r: n.category === 'agent' ? 12 : n.id === 'Relay Server' || n.id === 'app' || n.id === 'public' || n.id === 'app Schema' || n.id === 'public Schema' ? 15 : n.category === 'spa' || n.category === 'backend' ? 8 : 4
    }));
    // Place stars at anchors
    var starPos = { 'Relay Server':[0,0], 'app':[-200,0], 'public':[200,0], 'app Schema':[-200,0], 'public Schema':[200,0] };
    simNodes.forEach(function(n){
      var p = starPos[n.id];
      if (p) { n.x = p[0]; n.y = p[1]; }
    });
    // Place agents at fixed positions
    var agentPos = {'Vex Agent':[-300,-200],'Alice Agent':[300,-200],'Hermes Agent':[-300,200],'Eliza Agent':[300,200],'CuttlefishClaws Agents':[0,-300],'Executive Persona Agents':[0,300],'Fleet Chat':[-400,0],'Isabella Rodriguez':[400,0],'Trib':[-200,-300],'Arch':[200,-300],'Kimi-AI-Agent':[-200,300],'GlobalCommunicator':[200,300],'TrustGraph':[-400,-200],'Sovereign Agent':[400,-200],'Builder Agent':[-400,200],'DAO Gov':[400,200]};
    simNodes.forEach(function(n){
      var p = agentPos[n.id];
      if (p) { n.x = p[0]; n.y = p[1]; }
    });
  }

  function getNodeAtScreen(sx, sy) {
    const w = screenToWorld(sx, sy);
    for (let i = simNodes.length - 1; i >= 0; i--) {
      const n = simNodes[i];
      const dx = w.x - n.x, dy = w.y - n.y;
      const hitR = (n.r + 8) / camZ;
      if (dx * dx + dy * dy < hitR * hitR) return n;
    }
    return null;
  }

  function focusOnNode(n) {
    if (!n) return;
    focusNode = n;
    focusFrom = { x: camX, y: camY, z: camZ };
    focusAnim = 0.001; // start transition
    // Don't animate zoom — preserve user's zoom level, only pan
  }

  function draw() {
    const ctx = canvas.getContext('2d');
    if (!W || !H || isNaN(W) || isNaN(H)) { requestAnimationFrame(draw); return; }
    const dpr = window.devicePixelRatio || 1;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // ── Build lookup maps once per frame (avoids O(n²) simNodes.find()) ──
    var nodeById = {};
    for (var ni = 0; ni < simNodes.length; ni++) {
      var sn = simNodes[ni];
      nodeById[sn.id] = sn;
    }

    // ── Focus animation (PAN ONLY — preserves user zoom) ──
    if (focusNode && focusAnim < 1) {
      focusAnim = Math.min(1, focusAnim + 0.02);
      const t = focusAnim;
      // Smoothstep
      const s = t * t * (3 - 2 * t);
      camX = focusFrom.x + (focusNode.x - focusFrom.x) * s;
      camY = focusFrom.y + (focusNode.y - focusFrom.y) * s;
      // ZOOM PRESERVED — user controls zoom, not focus animation
    } else if (focusNode && focusAnim >= 1) {
      // Keep tracking the focused node so it doesn't drift away
      camX = focusNode.x;
      camY = focusNode.y;
    }

    // ── Galaxy Orbital Physics ──
    // Build parent-child hierarchy once
    if (!window._orbitHierarchy) {
      window._orbitHierarchy = { parents: {}, levels: {}, childCounts: {} };
      var oh = window._orbitHierarchy;
      // Level 0: Stars (fixed anchors)
      oh.levels['Relay Server'] = 0; oh.parents['Relay Server'] = null;
      oh.levels['app'] = 0; oh.parents['app'] = null;
      oh.levels['public'] = 0; oh.parents['public'] = null;
      oh.levels['app Schema'] = 0; oh.parents['app Schema'] = null;
      oh.levels['public Schema'] = 0; oh.parents['public Schema'] = null;
      // Level 1: Planets — orbit Relay Server
      var planetNames = ['CashDApp','CuttlefishClaws','31Harbor','HottieHouse','Suite Dashboard','Fleet Chat','Mesh Network','Ollama','Edge Functions (local)','Postgres Database','Cloudflare Workers','Cron Engine'];
      planetNames.forEach(function(p){ oh.levels[p]=1; oh.parents[p]='Relay Server'; });
      // Level 2: Moons — children of planets or stars
      edges.forEach(function(e){
        var s=e.source, t=e.target;
        if (oh.levels[s]===1 && !oh.levels[t] && !isAgent(t)) { oh.levels[t]=2; oh.parents[t]=s; }
        if (oh.levels[t]===1 && !oh.levels[s] && !isAgent(s)) { oh.levels[s]=2; oh.parents[s]=t; }
        if (oh.levels[s]===0 && !oh.levels[t] && !isAgent(t) && t.indexOf('.')!==-1) { oh.levels[t]=2; oh.parents[t]=s; }
        if (oh.levels[t]===0 && !oh.levels[s] && !isAgent(s) && s.indexOf('.')!==-1) { oh.levels[s]=2; oh.parents[s]=t; }
        if (s==='Relay Server' && !oh.levels[t] && !isAgent(t)) { oh.levels[t]=2; oh.parents[t]='Relay Server'; }
        if (t==='Relay Server' && !oh.levels[s] && !isAgent(s)) { oh.levels[s]=2; oh.parents[s]='Relay Server'; }
      });
      // Catch-all: unassigned → moon of Relay Server
      simNodes.forEach(function(n){
        if (oh.levels[n.id]===undefined && n.id!=='Relay Server' && n.category!=='agent') {
          oh.levels[n.id]=2; oh.parents[n.id]='Relay Server';
        }
      });
      // Count children per parent
      simNodes.forEach(function(n){
        var pid = oh.parents[n.id];
        if (pid) oh.childCounts[pid] = (oh.childCounts[pid]||0)+1;
      });
    }
    var oh = window._orbitHierarchy;
    function isAgent(id) {
      var n = nodeById[id];
      return n && n.category==='agent';
    }
    function getParent(id) { return oh.parents[id] || null; }
    function getLevel(id) { return oh.levels[id] !== undefined ? oh.levels[id] : 3; }

    // Orbital radius: planets at 400-640, moons spread across wider concentric rings
    function orbitRadius(id) {
      var lvl = getLevel(id);
      if (lvl===0) return 0;
      if (lvl===1) return 400 + ((id.charCodeAt(0)||0)%240);
      if (lvl===2) {
        var pid = getParent(id);
        var siblings = (pid && oh.childCounts[pid]) ? oh.childCounts[pid] : 1;
        var baseR = (pid==='Relay Server') ? 240 : 160;
        var numRings = Math.min(Math.ceil(siblings/20), 6);
        var ringIdx = (id.charCodeAt(0)+id.charCodeAt(id.length-1)) % numRings;
        var factors = [0.5,0.7,0.9,1.1,1.3,1.5];
        return baseR * (factors[ringIdx]||1.0);
      }
      return 800 + Math.random()*320;
    }

    // Initialize orbital state once
    if (!window._orbitState) {
      window._orbitState = {};
      // Group children by parent+ring for even angle distribution
      var ringGroups = {};
      simNodes.forEach(function(n){
        var pid = oh.parents[n.id];
        if (!pid) return;
        var ringIdx = (n.id.charCodeAt(0)+n.id.charCodeAt(n.id.length-1)) % Math.min(Math.ceil((oh.childCounts[pid]||1)/30),5);
        var key = pid+':'+ringIdx;
        if (!ringGroups[key]) ringGroups[key]=[];
        ringGroups[key].push(n.id);
      });
      simNodes.forEach(function(n){
        var pid = oh.parents[n.id];
        var angle = Math.random()*Math.PI*2;
        var speed = 0.00005 + Math.random()*0.00015;
        if (pid) {
          var ringIdx = (n.id.charCodeAt(0)+n.id.charCodeAt(n.id.length-1)) % Math.min(Math.ceil((oh.childCounts[pid]||1)/30),5);
          var key = pid+':'+ringIdx;
          var group = ringGroups[key]||[];
          var idx = group.indexOf(n.id);
          angle = (idx / (group.length||1)) * Math.PI*2;
          var factors = [0.5,0.75,1.0,1.25,1.5];
          speed = 0.00008 / (factors[ringIdx]||1.0);
        }
        window._orbitState[n.id] = { angle:angle, speed:speed, eccentricity:0.2+Math.random()*0.6, phase:Math.random()*Math.PI*2, wobble:Math.random()*0.3, parentId:pid };
      });
    }

    var time = Date.now();

    // ── First frame: snap all nodes to their orbital positions ──
    if (!window._orbitInitialized) {
      window._orbitInitialized = true;
      for (const n of simNodes) {
        if (n.category === 'agent') continue;
        var lvl = getLevel(n.id);
        var parentId = getParent(n.id);
        var parent = parentId ? nodeById[parentId] : null;
        if (lvl === 0) {
          var anchors = { 'Relay Server':{x:0,y:0}, 'app':{x:-800,y:0}, 'public':{x:800,y:0}, 'app Schema':{x:-800,y:0}, 'public Schema':{x:800,y:0} };
          var a = anchors[n.id]||{x:0,y:0};
          n.x = a.x; n.y = a.y; n.vx = 0; n.vy = 0;
        } else if (parent) {
          var st = window._orbitState[n.id];
          var t = 0.001 * st.speed;
          var angle = st.angle + t;
          var radius = orbitRadius(n.id);
          var eFactor = 1 + st.eccentricity * Math.sin(angle*2 + st.phase);
          var r = radius * eFactor;
          var precessed = angle + t*0.01;
          var wobble = st.wobble * radius * 0.3 * Math.sin(t*1.5 + st.phase);
          var wx = -Math.sin(precessed)*wobble, wy = Math.cos(precessed)*wobble;
          n.x = parent.x + Math.cos(precessed)*r + wx;
          n.y = parent.y + Math.sin(precessed)*r + wy;
          n.vx = 0; n.vy = 0;
        }
      }
    }

    // ── Orbital physics loop — deterministic, no springs, no drift ──
    // First pass: compute all positions (stars + planets)
    for (const n of simNodes) {
      if (n.category === 'agent') continue;
      var lvl = getLevel(n.id);
      var parentId = getParent(n.id);

      if (lvl === 0) {
        var anchors = { 'Relay Server':{x:0,y:0}, 'app':{x:-800,y:0}, 'public':{x:800,y:0}, 'app Schema':{x:-800,y:0}, 'public Schema':{x:800,y:0} };
        var a = anchors[n.id]||{x:0,y:0};
        n.x = a.x; n.y = a.y;
      } else if (parentId && lvl === 1) {
        // Planets: orbit around their star's anchor
        var parentAnchors = { 'Relay Server':{x:0,y:0}, 'app':{x:-800,y:0}, 'public':{x:800,y:0}, 'app Schema':{x:-800,y:0}, 'public Schema':{x:800,y:0} };
        var pa = parentAnchors[parentId];
        var px = pa ? pa.x : 0;
        var py = pa ? pa.y : 0;
        var st = window._orbitState[n.id];
        var t = time * st.speed;
        var angle = st.angle + t;
        var radius = orbitRadius(n.id);
        var eFactor = 1 + st.eccentricity * Math.sin(angle*2 + st.phase);
        var r = radius * eFactor;
        var precessed = angle + t*0.01;
        var wobble = st.wobble * radius * 0.3 * Math.sin(t*1.5 + st.phase);
        var wx = -Math.sin(precessed)*wobble, wy = Math.cos(precessed)*wobble;
        n.x = px + Math.cos(precessed)*r + wx;
        n.y = py + Math.sin(precessed)*r + wy;
      }
    }
    // Second pass: compute moon positions (after planets are settled)
    for (const n of simNodes) {
      if (n.category === 'agent') continue;
      var lvl = getLevel(n.id);
      if (lvl !== 2) continue;
      var parentId = getParent(n.id);
      if (!parentId) continue;
      // Find parent's current position (now stable from first pass)
      var pn = nodeById[parentId];
      if (!pn) continue;
      var st = window._orbitState[n.id];
      var t = time * st.speed;
      var angle = st.angle + t;
      var radius = orbitRadius(n.id);
      var eFactor = 1 + st.eccentricity * Math.sin(angle*2 + st.phase);
      var r = radius * eFactor;
      var precessed = angle + t*0.01;
      var wobble = st.wobble * radius * 0.3 * Math.sin(t*1.5 + st.phase);
      var wx = -Math.sin(precessed)*wobble, wy = Math.cos(precessed)*wobble;
      n.x = pn.x + Math.cos(precessed)*r + wx;
      n.y = pn.y + Math.sin(precessed)*r + wy;
    }

    // ── Comet Agent Physics ──
    if (!window._agentState) {
      window._agentState = {};
      simNodes.forEach(function(n){
        if (n.category!=='agent') return;
        window._agentState[n.id] = { mode:'travel', orbitPlanet:null, orbitFrames:0, trail:[], targetPlanet:null };
        n.vx = (Math.random()-0.5)*0.2; n.vy = (Math.random()-0.5)*0.2;
      });
    }
    var planets = simNodes.filter(function(n){ return getLevel(n.id)===1; });
    simNodes.forEach(function(n){
      if (n.category!=='agent') return;
      var st = window._agentState[n.id];
      if (!st) return;
      st.trail.push({x:n.x,y:n.y});
      if (st.trail.length>25) st.trail.shift();
      var nearest=null, nearDist=Infinity;
      planets.forEach(function(p){
        var dx=p.x-n.x, dy=p.y-n.y, d=Math.sqrt(dx*dx+dy*dy);
        if (d<nearDist) { nearDist=d; nearest=p; }
      });
      if (st.mode==='travel') {
        if (nearest) {
          var pdx=nearest.x-n.x, pdy=nearest.y-n.y, pd=nearDist||1;
          n.vx += (pdx/pd)*200/(pd*pd); n.vy += (pdy/pd)*200/(pd*pd);
          var speed = Math.sqrt(n.vx*n.vx+n.vy*n.vy);
          if (pd<150 && speed<0.8) { st.mode='orbit'; st.orbitPlanet=nearest; st.orbitFrames=0; st.targetPlanet=null; }
        }
        n.vx *= 0.99; n.vy *= 0.99;
        n.vx += -n.x*0.0005; n.vy += -n.y*0.0005;
      } else if (st.mode==='orbit' && st.orbitPlanet) {
        var pl = st.orbitPlanet;
        var odx=pl.x-n.x, ody=pl.y-n.y, od=Math.sqrt(odx*odx+ody*ody)||1;
        var orbitR = 30 + (n.id.charCodeAt(0)%20);
        var tx=-ody/od, ty=odx/od;
        n.vx += tx*0.0005*od; n.vy += ty*0.0005*od;
        var re = od-orbitR;
        n.vx += (odx/od)*re*0.002; n.vy += (ody/od)*re*0.002;
        st.orbitFrames++;
        if (st.orbitFrames > 300 + (n.id.charCodeAt(2)||0)%400) {
          st.mode='travel'; st.orbitPlanet=null; st.orbitFrames=0;
          n.vx = tx*0.8 + (odx/od)*0.2; n.vy = ty*0.8 + (ody/od)*0.2;
          var others = planets.filter(function(p){ return p!==pl; });
          if (others.length) st.targetPlanet = others[Math.floor(Math.random()*others.length)];
        }
      }
      n.x += n.vx; n.y += n.vy;
      var ab=400;
      if (n.x<-ab) { n.x=-ab; n.vx*=-0.5; } if (n.x>ab) { n.x=ab; n.vx*=-0.5; }
      if (n.y<-ab) { n.y=-ab; n.vy*=-0.5; } if (n.y>ab) { n.y=ab; n.vy*=-0.5; }
    });

    // Smooth zoom transition toward target (only during active transition)
    // Disabled — direct zoom control via wheel/buttons
    // camZ += (camZTarget - camZ) * 0.03;

    // ── Render (camera transform) ──
    ctx.clearRect(0, 0, W, H);

    // ── Galaxy background: warm nebula + dense starfield ──
    // Cache starfield — compute once, reuse every frame
    if (!window._starCache) {
      window._starCache = [];
      var starSeed = 42;
      for (var si = 0; si < 120; si++) {
        var sx = ((si * 7919 + starSeed) % 3000) - 1500;
        var sy = ((si * 6271 + starSeed) % 3000) - 1500;
        var sb = 0.05 + ((si * 3571) % 100) / 400;
        var starSize = 0.3 + ((si * 1733) % 5) * 0.25;
        var warm = 220 + ((si * 3917) % 35);
        var isBright = si % 17 === 0;
        var flareLen = isBright ? starSize * 6 : 0;
        window._starCache.push({ sx: sx, sy: sy, sb: sb, starSize: starSize, warm: warm, isBright: isBright, flareLen: flareLen });
      }
    }
    var stars = window._starCache;
    // Subtle nebula glow at center
    var nebula = ctx.createRadialGradient(W/2, H/2, 0, W/2, H/2, Math.max(W, H) * 0.6);
    nebula.addColorStop(0, 'rgba(201,162,39,0.03)');
    nebula.addColorStop(0.4, 'rgba(90,80,40,0.015)');
    nebula.addColorStop(1, 'transparent');
    ctx.fillStyle = nebula;
    ctx.fillRect(0, 0, W, H);

    // Dense starfield with warm golden stars (cached positions)
    for (var si = 0; si < stars.length; si++) {
      var s = stars[si];
      var sx = s.sx + camX * 0.05;
      var sy = s.sy + camY * 0.05;
      ctx.fillStyle = 'rgba(' + s.warm + ',' + (s.warm - 40) + ',' + (s.warm - 120) + ',' + s.sb + ')';
      ctx.beginPath();
      ctx.arc(sx, sy, s.starSize, 0, Math.PI * 2);
      ctx.fill();
      // Occasional bright star with lens flare cross
      if (s.isBright) {
        ctx.strokeStyle = 'rgba(' + s.warm + ',' + (s.warm - 40) + ',' + (s.warm - 120) + ',' + (s.sb * 0.5) + ')';
        ctx.lineWidth = 0.3;
        ctx.beginPath(); ctx.moveTo(sx - s.flareLen, sy); ctx.lineTo(sx + s.flareLen, sy); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(sx, sy - s.flareLen); ctx.lineTo(sx, sy + s.flareLen); ctx.stroke();
      }
    }

    ctx.save();
    ctx.translate(W/2, H/2);
    ctx.rotate(camRot);
    ctx.scale(camZ, camZ);
    ctx.translate(-camX, -camY);

    // ── Galaxy rings (golden concentric circles like cuttlefishclaws.com) — wide scale
    var ringRadii = [120, 220, 360, 540, 800];
    for (var ri = 0; ri < ringRadii.length; ri++) {
      var rr = ringRadii[ri];
      var ringAlpha = 0.03 + ri * 0.008;
      ctx.beginPath();
      ctx.arc(0, 0, rr, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(200,160,80,' + ringAlpha + ')';
      ctx.lineWidth = 1 / camZ;
      ctx.stroke();
    }

    // ── Edges (golden glowing connections) ──
    for (const e of edges) {
      const a = nodeById[e.source];
      const b = nodeById[e.target];
      if (!a || !b) continue;
      const isHighlighted = selectedNode && (e.source === selectedNode.id || e.target === selectedNode.id);
      const isHovered = hoveredNode && (e.source === hoveredNode.id || e.target === hoveredNode.id);
      const pulse = 0.2 + 0.2 * Math.sin(Date.now() / 1500 + e.source.length + e.target.length);
      var edgeAlpha = isHighlighted ? 0.6 + pulse : isHovered ? 0.4 + pulse : 0.12 + pulse * 0.25;
      var edgeColor = isHighlighted ? 'rgba(220,180,100,' : isHovered ? 'rgba(200,160,80,' : 'rgba(160,120,60,';
      // Glow pass (wider, fainter)
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = edgeColor + (edgeAlpha * 0.3) + ')';
      ctx.lineWidth = (isHighlighted ? 5 : isHovered ? 4 : 2) / camZ;
      ctx.stroke();
      // Core pass (narrower, brighter)
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = edgeColor + edgeAlpha + ')';
      ctx.lineWidth = (isHighlighted ? 2 : isHovered ? 1.5 : 0.8) / camZ;
      ctx.stroke();
    }

    // ── Nodes (glowing golden orbs with lens flare) ──
    for (const n of simNodes) {
      // Filter effect: skip low-trust agents and unconnected nodes
      if (effectFilter) {
        var trustInfo = trustScores[n.label] || trustScores[n.id] ||
          // The Galaxy calls its agents "Vex Agent", "Alice Agent" and so
          // on, while the trust registry calls them "vex" and "alice". The
          // first word of the label is the agent's name, and without this
          // lookup the graph's agent nodes never found their trust score at
          // all — which is why the trust arcs never appeared.
          (n.label ? trustScores[String(n.label).split(/[\s-]+/)[0].toLowerCase()] : null) || null;
        if (!trustInfo && n.category === 'agent') continue;
        if (trustInfo && trustInfo.score < 30) continue;
        if (n.category !== 'agent' && !edges.some(function(e){ return e.source === n.id || e.target === n.id; })) continue;
      }

      // DB toggle: hide DB table nodes when off (default: on, but user can toggle off to clean view)
      if (!effectDb && n.category === 'db') continue;
      if (!effectMemory && n.category === 'memory') continue;
      if (!effectSharedCtx && n.category === 'shared-context') continue;
      if (!effectCatalog && n.category === 'catalog') continue;
      if (!effectKnowledge && n.category === 'knowledge') continue;

      var color = CAT_COLORS[n.category] || '#9AA091';
      var trustInfo = null;
      if (n.category === 'agent') {
        trustInfo = trustScores[n.label] || trustScores[n.id] || trustScores[n.label.toLowerCase()] || trustScores[n.id.toLowerCase()] || null;
        if (!trustInfo) {
          var labelLower = n.label.toLowerCase();
          for (var tk in trustScores) {
            if (labelLower.indexOf(tk) !== -1 || tk.indexOf(labelLower) !== -1) {
              trustInfo = trustScores[tk];
              break;
            }
          }
        }
        if (trustInfo) color = trustInfo.color;
      }
      const isSelected = selectedNode && selectedNode.id === n.id;
      const isHovered = hoveredNode && hoveredNode.id === n.id;
      const r = isSelected ? n.r + 4 : isHovered ? n.r + 2 : n.r;

      // Warm up colors for galaxy effect
      var warmColor = color;
      // If it's a cool purple/blue, shift toward golden for agents
      if (n.category === 'agent') {
        warmColor = '#C9A227';
        if (trustInfo && trustInfo.known) {
          // Map trust bands to golden/warm spectrum.
          //
          // The band names here used to be 'Pioneer', 'Builder',
          // 'Contributor' and 'Participant' — a vocabulary the TrustGraph
          // engine does not use. It emits Trusted / Standard / Monitored /
          // Cautious / SUSPENDED / REVOKED. Every agent therefore fell
          // through to the copper fallback, and the graph showed one colour
          // for the whole fleet however trusted anyone was.
          //
          // The colours below are the same ones the rest of the dashboard
          // uses for the same bands, so a band means the same thing in
          // every picture.
          warmColor = TRUST_BAND_COLORS[trustInfo.band] || '#C9A227';
        }
      }

      // ── Outer glow (large, faint halo) — solid fill, no gradient (faster) ──
      var isStar = n.id === 'Relay Server' || n.id === 'app' || n.id === 'public' || n.id === 'app Schema' || n.id === 'public Schema';
      var glowSize = Math.max(1, n.category === 'agent' || isStar ? r * 5 : r * 3);
      ctx.beginPath();
      ctx.arc(n.x, n.y, glowSize, 0, Math.PI * 2);
      ctx.fillStyle = warmColor + '12';
      ctx.fill();

      // ── Inner glow (medium, visible aura) — solid fill ──
      ctx.beginPath();
      ctx.arc(n.x, n.y, Math.max(1, r * 2), 0, Math.PI * 2);
      ctx.fillStyle = warmColor + '25';
      ctx.fill();

      // ── Lens flare cross for agent nodes and star nodes ──
      if (n.category === 'agent' || n.id === 'Relay Server' || n.id === 'app' || n.id === 'public' || n.id === 'app Schema' || n.id === 'public Schema') {
        // Comet tail using trail history (agents only)
        if (n.category === 'agent') {
          var agentState = window._agentState ? window._agentState[n.id] : null;
          var trail = agentState ? agentState.trail : [];
          if (trail.length > 1) {
            // Draw fading tail
            for (var ti = 1; ti < trail.length; ti++) {
              var t1 = trail[ti - 1];
              var t2 = trail[ti];
              var tAlpha = (ti / trail.length) * 0.4;
              ctx.beginPath();
              ctx.moveTo(t1.x, t1.y);
              ctx.lineTo(t2.x, t2.y);
              ctx.strokeStyle = warmColor + Math.floor(tAlpha * 255).toString(16).padStart(2, '0');
              ctx.lineWidth = (2 + ti * 0.3) / camZ;
              ctx.stroke();
            }
          }
        }

        var flareLen = r * 3;
        var flareAlpha = 0.3;
        ctx.strokeStyle = warmColor;
        ctx.lineWidth = 1 / camZ;
        ctx.globalAlpha = flareAlpha;
        ctx.beginPath(); ctx.moveTo(n.x - flareLen, n.y); ctx.lineTo(n.x + flareLen, n.y); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(n.x, n.y - flareLen); ctx.lineTo(n.x, n.y + flareLen); ctx.stroke();
        ctx.globalAlpha = 1.0;
      }

      // ── Agent nodes: golden ring + score gauge ──
      // `known` guards it: an agent with no trust score on record gets no
      // arc, rather than an empty one that reads as a score of zero.
      if (n.category === 'agent' && trustInfo && trustInfo.known && trustInfo.score != null && effectTrust) {
        const score = Math.max(0, Math.min(100, trustInfo.score));
        // Outer ring (glowing golden) — shadow only on hover/select to avoid GPU choke
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fillStyle = warmColor + '15';
        ctx.fill();
        ctx.strokeStyle = warmColor;
        ctx.lineWidth = (isSelected ? 3 : isHovered ? 2.5 : 1.5) / camZ;
        if (isSelected || isHovered) {
          ctx.shadowColor = warmColor;
          ctx.shadowBlur = 8 / camZ;
        }
        ctx.stroke();
        ctx.shadowBlur = 0;

        // Inner filled arc showing score — no shadow (too expensive per frame)
        var arcEnd = -Math.PI / 2 + (score / 100) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(n.x, n.y, r * 0.6, -Math.PI / 2, arcEnd);
        ctx.strokeStyle = warmColor;
        ctx.lineWidth = 3 / camZ;
        ctx.stroke();

        // Bright golden center dot — no shadow
        ctx.beginPath();
        ctx.arc(n.x, n.y, r * 0.25, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.globalAlpha = 0.8;
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1.0;

        // Score label — disabled: ctx.font setter is slow and causes freeze on hover
        // if (isSelected || isHovered) {
        //   ctx.font = Math.max(6, 8 * camZ) + 'px monospace';
        //   ctx.fillStyle = warmColor;
        //   ctx.textAlign = 'center';
        //   ctx.textBaseline = 'top';
        //   ctx.fillText(score.toFixed(1) + ' ' + (trustInfo.band || ''), n.x, n.y + r + 4 / camZ + (fontSize || 10) + 2);
        // }
      } else {
        // Non-agent nodes: warm glowing dot
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fillStyle = warmColor;
        ctx.globalAlpha = 0.7;
        ctx.shadowColor = warmColor;
        ctx.shadowBlur = 10 / camZ;
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1.0;
        ctx.strokeStyle = warmColor;
        ctx.lineWidth = (isSelected ? 2 : isHovered ? 1.5 : 0.8) / camZ;
        ctx.stroke();
      }

      // Labels — show when Idents is on (always visible, not just at high zoom)
      if (effectLabels) {
        const fontSize = Math.max(8, Math.min(14, 11 * camZ));
        ctx.fillStyle = isSelected ? '#ffffff' : isHovered ? '#ECEDE6' : '#D8DACE';
        ctx.font = (isSelected ? 'bold ' : '') + fontSize + 'px -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(n.label, n.x, n.y + r + 4 / camZ);
      }
    }

    ctx.restore();

    // ── Zoom indicator ──
    ctx.fillStyle = 'rgba(107,107,128,0.5)';
    ctx.font = '10px -apple-system, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText((camZ * 100).toFixed(0) + '%', W - 8, H - 4);

    ctx.restore();
    requestAnimationFrame(draw);
  }

  // ── Load data ──
  var kgAbort = new AbortController(); var kgTimer = setTimeout(function() { kgAbort.abort(); }, 90000);
  // Fetch trust scores in parallel (don't block graph load)
  var trustPromise = apiFetch('/api/cuttlefishclaws/trust-network', { signal: AbortSignal.timeout(25000) })
    .then(r => r.json())
    .then(td => {
      var agents = td.agents || td.nodes || [];
      if (Array.isArray(agents)) {
        agents.forEach(function(a) {
          var name = a.name || a.agent_id || a.id;
          if (!name) return;
          // The endpoint returns trustScore and trustBand — camelCase, on a
          // 0-100 scale. This used to read a.trust_score and a.score, so
          // every agent fell through to the 0.5 fallback: the trust arcs in
          // the Galaxy drew 0.5% of a circle for the whole fleet, and no
          // agent's real trust was visible anywhere in the graph.
          var raw = a.trustScore !== undefined ? a.trustScore
            : (a.trust_score !== undefined ? a.trust_score
              : (a.score !== undefined ? a.score : null));
          // A score can arrive on a 0-1 scale from other sources. Anything
          // at or below 1 with no band is one of those, not a near-zero
          // trust score.
          var band = a.trustBand || a.trust_band || a.band || null;
          if (raw != null && raw <= 1 && !band) raw = raw * 100;
          var known = raw != null && !isNaN(raw);
          var score = known ? Math.max(0, Math.min(100, raw)) : null;
          if (!band) band = score == null ? 'Unknown' : (score >= 90 ? 'Trusted' : score >= 70 ? 'Standard' : score >= 50 ? 'Monitored' : score >= 20 ? 'Cautious' : 'REVOKED');
          var color = TRUST_BAND_COLORS[band] || '#63C7D4';
          trustScores[name] = { score: score, band: band, color: color, known: known };
          trustScores[name.toLowerCase()] = trustScores[name];
          var firstWord = name.split(/[\s-]+/)[0].toLowerCase();
          if (firstWord && firstWord !== name.toLowerCase()) trustScores[firstWord] = trustScores[name];
          // And the "Agent"-suffixed form, which is how the Galaxy labels
          // them: "Vex Agent" -> vex.
          var bare = name.toLowerCase().replace(/\s+agent$/, '');
          if (bare && bare !== name.toLowerCase()) trustScores[bare] = trustScores[name];
        });
      } else if (typeof agents === 'object') {
        Object.keys(agents).forEach(function(k) {
          var a = agents[k];
          var raw = a.trustScore !== undefined ? a.trustScore
            : (a.trust_score !== undefined ? a.trust_score
              : (a.score !== undefined ? a.score : null));
          var band = a.trustBand || a.trust_band || a.band || null;
          if (raw != null && raw <= 1 && !band) raw = raw * 100;
          var known = raw != null && !isNaN(raw);
          var score = known ? Math.max(0, Math.min(100, raw)) : null;
          if (!band) band = score == null ? 'Unknown' : (score >= 90 ? 'Trusted' : score >= 70 ? 'Standard' : score >= 50 ? 'Monitored' : score >= 20 ? 'Cautious' : 'REVOKED');
          var color = TRUST_BAND_COLORS[band] || '#63C7D4';
          trustScores[k] = { score: score, band: band, color: color, known: known };
          trustScores[k.toLowerCase()] = trustScores[k];
          var firstWord = k.split(/[\s-]+/)[0].toLowerCase();
          if (firstWord && firstWord !== k.toLowerCase()) trustScores[firstWord] = trustScores[k];
        });
      }
      // Map KG vault agent labels to trust names
      var kgToTrust = {
        'Vex Agent': 'Trib',
        'Alice Agent': 'Arch',
        'Hermes Agent': 'Kimi-AI-Agent',
        'Eliza Agent': 'GlobalCommunicator',
        'CuttlefishClaws Agents': 'TrustGraph',
        'Executive Persona Agents': 'Sovereign Agent',
        'Fleet Chat': 'DAO Gov',
        'Isabella Rodriguez': 'Builder Agent',
      };
      Object.keys(kgToTrust).forEach(function(kgLabel) {
        var trustName = kgToTrust[kgLabel];
        if (trustScores[trustName]) {
          trustScores[kgLabel] = trustScores[trustName];
          trustScores[kgLabel.toLowerCase()] = trustScores[trustName];
        }
      });
    })
    .catch(function() { /* trust scores unavailable */ });

  // Load graph data independently (not chained after trust scores)
  apiFetch('/api/obsidian-graph', { signal: kgAbort.signal })
    .then(r => r.json())
    .then(data => {
      clearTimeout(kgTimer);
      nodes = data.nodes || [];
      edges = data.edges || [];
      if (nodeCountEl) nodeCountEl.textContent = nodes.length + ' nodes · ' + edges.length + ' connections';
      resize();
      initSimulation();
      // Pre-select the Relay Server node ("You Are Here")
      const relayNode = nodes.find(n => n.id === 'Relay Server');
      if (relayNode) {
        selectedNode = relayNode;
        const relaySim = simNodes.find(n => n.id === relayNode.id);
        if (relaySim) focusOnNode(relaySim);
      }
      draw();
    })
    .catch(e => {
      clearTimeout(kgTimer);
      if (nodeCountEl) nodeCountEl.textContent = 'Failed to load graph';
      console.error('[KG] fetch error:', e.message);
      logShipsLog('kg_error', '🕸️ Knowledge Graph fetch failed', e.message, 'error', 'relay', {});
    });

  // ── Mouse events ──
  let mouseDownTime = 0;
  let mouseDownNode = null;
  let mouseMoved = false;
  canvas.addEventListener('mousedown', function(e) {
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    const n = getNodeAtScreen(sx, sy);
    mouseDownTime = Date.now();
    mouseDownNode = n;
    mouseMoved = false;
    if (n) {
      // Don't select or focus yet — wait to see if it's a click or drag
      const w = screenToWorld(sx, sy);
      dragOff.x = w.x - n.x;
      dragOff.y = w.y - n.y;
      canvas.style.cursor = 'grabbing';
    } else {
      // Start camera drag — stop focus tracking so user can pan freely
      focusNode = null;
      focusAnim = 1;
      dragCam = true;
      dragCamStart = { x: sx, y: sy, cx: camX, cy: camY };
      canvas.style.cursor = 'grabbing';
    }
  });

  canvas.addEventListener('mousemove', function(e) {
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    if (mouseDownNode) {
      // If mouse moved more than 3px, it's a drag — start dragging
      const w = screenToWorld(sx, sy);
      const dx = w.x - (mouseDownNode.x);
      const dy = w.y - (mouseDownNode.y);
      if (Math.abs(dx) > 3/camZ || Math.abs(dy) > 3/camZ) {
        mouseMoved = true;
        dragNode = mouseDownNode;
        // Select on drag start
        selectedNode = mouseDownNode;
        focusOnNode(mouseDownNode);
      }
      if (dragNode) {
        dragNode.x = w.x - dragOff.x;
        dragNode.y = w.y - dragOff.y;
        dragNode.vx = 0; dragNode.vy = 0;
        return;
      }
    }
    if (dragCam) {
      const dx = (sx - dragCamStart.x) / camZ;
      const dy = (sy - dragCamStart.y) / camZ;
      camX = dragCamStart.cx - dx;
      camY = dragCamStart.cy - dy;
      return;
    }
    const n = getNodeAtScreen(sx, sy);
    hoveredNode = n;
    canvas.style.cursor = n ? 'pointer' : 'grab';
    if (n && tooltip) {
      tooltip.style.display = 'block';
      tooltip.style.left = (sx + 14) + 'px';
      tooltip.style.top = (sy - 10) + 'px';
      const connCount = edges.filter(e => e.source === n.id || e.target === n.id).length;
      tooltip.textContent = n.label + ' — ' + n.category + ' (' + connCount + ' connections)';
    } else if (tooltip) {
      tooltip.style.display = 'none';
    }
  });

  canvas.addEventListener('mouseup', function(e) {
    // If it was a click (not a drag), select/deselect the node
    if (mouseDownNode && !mouseMoved) {
      const wasSelected = selectedNode && selectedNode.id === mouseDownNode.id;
      if (wasSelected) {
        // Double-click detection: if already selected, zoom to fit
        if (Date.now() - mouseDownTime < 500) {
          selectedNode = null;
          resetGraphView();
        } else {
          selectedNode = null;
        }
      } else {
        selectedNode = mouseDownNode;
        focusOnNode(mouseDownNode);
      }
    } else if (!mouseDownNode && !mouseMoved) {
      // Click on empty space — deselect
      selectedNode = null;
    }
    dragNode = null;
    mouseDownNode = null;
    dragCam = false;
    canvas.style.cursor = 'grab';
  });
  canvas.addEventListener('mouseleave', function() {
    hoveredNode = null; dragNode = null; dragCam = false;
    if (tooltip) tooltip.style.display = 'none';
    canvas.style.cursor = 'grab';
  });

  // ── Mouse wheel zoom ──
  canvas.addEventListener('wheel', function(e) {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    const world = screenToWorld(sx, sy);
    const delta = e.deltaY > 0 ? 0.9 : 1.1;
    camZ = Math.max(0.05, Math.min(5, camZ * delta));
    camZTarget = camZ; // sync target so smooth transition doesn't fight wheel
    const newScreen = worldToScreen(world.x, world.y);
    camX += (sx - newScreen.x) / camZ;
    camY += (sy - newScreen.y) / camZ;
  }, { passive: false });

  // ── Touch events (mobile: pan, pinch-zoom, rotate, double-tap) ──
  let touchState = null; // { sx, sy, cx, cy, dist, angle, camX, camY, camZ, camRot, tapTime }
  canvas.addEventListener('touchstart', function(e) {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const touches = e.touches;
    if (touches.length === 1) {
      const t = touches[0];
      const sx = t.clientX - rect.left, sy = t.clientY - rect.top;
      const n = getNodeAtScreen(sx, sy);
      if (n) {
        // Tap on node — select it
        selectedNode = selectedNode && selectedNode.id === n.id ? null : n;
        focusOnNode(n);
        dragNode = n;
        const w = screenToWorld(sx, sy);
        dragOff.x = w.x - n.x;
        dragOff.y = w.y - n.y;
        return;
      }
      // Pan start
      touchState = {
        sx, sy, cx: camX, cy: camY, camZ, camRot,
        dist: 0, angle: 0,
        tapTime: Date.now()
      };
    } else if (touches.length === 2) {
      // Pinch-zoom + rotate start
      const t1 = touches[0], t2 = touches[1];
      const x1 = t1.clientX - rect.left, y1 = t1.clientY - rect.top;
      const x2 = t2.clientX - rect.left, y2 = t2.clientY - rect.top;
      const dx = x2 - x1, dy = y2 - y1;
      touchState = {
        sx: 0, sy: 0, cx: camX, cy: camY, camZ, camRot,
        dist: Math.sqrt(dx * dx + dy * dy),
        angle: Math.atan2(dy, dx),
        tapTime: 0
      };
      dragNode = null;
    }
  }, { passive: false });

  canvas.addEventListener('touchmove', function(e) {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const touches = e.touches;
    if (!touchState) return;

    if (touches.length === 1 && !dragNode) {
      // Pan
      const t = touches[0];
      const sx = t.clientX - rect.left, sy = t.clientY - rect.top;
      const dx = (sx - touchState.sx) / camZ;
      const dy = (sy - touchState.sy) / camZ;
      camX = touchState.cx - dx;
      camY = touchState.cy - dy;
    } else if (touches.length === 1 && dragNode) {
      // Drag node
      const t = touches[0];
      const sx = t.clientX - rect.left, sy = t.clientY - rect.top;
      const w = screenToWorld(sx, sy);
      dragNode.x = w.x - dragOff.x;
      dragNode.y = w.y - dragOff.y;
      dragNode.vx = 0; dragNode.vy = 0;
    } else if (touches.length === 2) {
      // Pinch-zoom + rotate
      const t1 = touches[0], t2 = touches[1];
      const x1 = t1.clientX - rect.left, y1 = t1.clientY - rect.top;
      const x2 = t2.clientX - rect.left, y2 = t2.clientY - rect.top;
      const dx = x2 - x1, dy = y2 - y1;
      const newDist = Math.sqrt(dx * dx + dy * dy);
      const newAngle = Math.atan2(dy, dx);

      if (touchState.dist > 0) {
        const scale = newDist / touchState.dist;
        camZ = Math.max(0.05, Math.min(5, touchState.camZ * scale));
      }
      if (touchState.angle !== 0) {
        camRot = touchState.camRot + (newAngle - touchState.angle);
      }
    }
  }, { passive: false });

  canvas.addEventListener('touchend', function(e) {
    // Double-tap detection
    if (touchState && touchState.tapTime && Date.now() - touchState.tapTime < 300) {
      // Double-tap — zoom in on center (preserve existing zoom, don't reset)
      camX = 0; camY = 0; // center
      // camZ stays wherever user had it
      focusNode = null; focusAnim = 1;
    }
    dragNode = null;
    touchState = null;
    if (tooltip) tooltip.style.display = 'none';
  }, { passive: false });

  // ── Keyboard shortcuts ──
  document.addEventListener('keydown', function(e) {
    if (e.key === 'r' || e.key === 'R') {
      // Reset camera
      camX = 0; camY = 0; camZ = 1; camRot = 0;
      focusNode = null; focusAnim = 1;
    }
    if (e.key === 'f' || e.key === 'F') {
      // Fit all — zoom to show all nodes
      if (simNodes.length) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const n of simNodes) {
          if (n.x < minX) minX = n.x;
          if (n.x > maxX) maxX = n.x;
          if (n.y < minY) minY = n.y;
          if (n.y > maxY) maxY = n.y;
        }
        const ww = maxX - minX + 100, hh = maxY - minY + 100;
        const scale = Math.min(W / ww, H / hh) * 0.85;
        camX = (minX + maxX) / 2;
        camY = (minY + maxY) / 2;
        camZ = Math.max(0.05, Math.min(5, scale));
        focusNode = null; focusAnim = 1;
      }
    }
  });

  // ── Global reset function for the Reset button ──
  window.resetGraphView = function() {
    camX = 0; camY = 0; camZ = 1; camRot = 0;
    focusNode = null; focusAnim = 1;
  };

  window.zoomGraph = function(factor) {
    camZ = Math.max(0.05, Math.min(5, camZ * factor));
  };

  window.addEventListener('resize', function() { resize(); });
})();

// ── Footlocker — Agent Chests ──
function updateFootlocker() {
  var content = document.getElementById('footlocker-content');
  if (!content) return;
  apiFetch('/api/footlocker', { signal: AbortSignal.timeout(15000) }).then(function(r){return r.json();}).then(function(d){
    var chests = d.chests || [];
    if (chests.length === 0) {
      content.innerHTML = '<div style="display:flex;gap:8px;flex-wrap:wrap;padding:4px 0;"><div class="stat"><span class="label" style="color:#9AA091;">No completed task artifacts yet</span></div></div>';
      return;
    }
    var html = '<div style="display:flex;gap:8px;flex-wrap:wrap;padding:4px 0;">';
    var chestEmojis = ['🪵','🪵','🪵','🪵','🪵','🪵','🪵','🪵','🪵','🪵'];
    var chestIdx = 0;
    chests.forEach(function(c) {
      var emoji = chestEmojis[chestIdx % chestEmojis.length];
      chestIdx++;
      var agentName = c.agent_id || 'unknown';
      var count = c.artifact_count || 0;
      var lastUpd = c.last_updated ? new Date(c.last_updated).toLocaleDateString() : '';
      html += '<div class="stat" style="cursor:pointer;min-width:100px;" onclick="openFootlockerChest(\'' + agentName + '\', this)">';
      html += '<span class="label">' + emoji + ' <b style="color:#A98AD6;">' + agentName + '</b></span>';
      html += '<span class="value" style="color:#8FC97A;font-size:0.65rem;">' + count + ' artifact' + (count !== 1 ? 's' : '') + '</span>';
      if (lastUpd) html += '<span style="color:#9AA091;font-size:0.5rem;">' + lastUpd + '</span>';
      html += '</div>';
    });
    html += '</div>';
    html += '<div id="footlocker-artifacts" style="margin-top:4px;padding-top:4px;border-top:1px solid #171A15;max-height:200px;overflow-y:auto;"></div>';
    content.innerHTML = html;
  }).catch(function() {
    content.innerHTML = '<div class="stat"><span class="label" style="color:#E4695A;">Footlocker offline</span></div>';
  });
}

window.openFootlockerChest = function(agent, el) {
  var artifactsDiv = document.getElementById('footlocker-artifacts');
  if (!artifactsDiv) return;
  artifactsDiv.innerHTML = '<div class="stat"><span class="label" style="color:#9AA091;">Loading ' + agent + '\'s chest...</span></div>';
  apiFetch('/api/footlocker/' + encodeURIComponent(agent), { signal: AbortSignal.timeout(15000) }).then(function(r){return r.json();}).then(function(d){
    var artifacts = d.artifacts || [];
    if (artifacts.length === 0) {
      artifactsDiv.innerHTML = '<div class="stat"><span class="label" style="color:#9AA091;">Chest is empty</span></div>';
      return;
    }
    var html = '<div style="font-size:0.6rem;color:#A98AD6;margin-bottom:4px;">📂 ' + agent + '\'s Chest — ' + artifacts.length + ' artifact' + (artifacts.length !== 1 ? 's' : '') + '</div>';
    artifacts.forEach(function(a) {
      var title = a.title || 'Untitled';
      var type = a.artifact_type || 'summary';
      var desc = (a.description || '').slice(0, 100);
      var files = a.file_count || 0;
      var date = a.created_at ? new Date(a.created_at).toLocaleDateString() : '';
      html += '<div style="display:flex;align-items:center;gap:6px;padding:3px 4px;border-bottom:1px solid #111310;cursor:pointer;" onclick="openFootlockerArtifact(\'' + agent + '\',\'' + a.id + '\', this)">';
      html += '<span style="color:#A98AD6;">📄</span>';
      html += '<span style="flex:1;color:#ECEDE6;font-size:0.6rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + title + '</span>';
      html += '<span style="color:#9AA091;font-size:0.5rem;">' + files + ' file' + (files !== 1 ? 's' : '') + '</span>';
      html += '<span style="color:#9AA091;font-size:0.5rem;">' + date + '</span>';
      html += '<span style="color:#63C7D4;font-size:0.5rem;cursor:pointer;" onclick="event.stopPropagation();downloadFootlocker(\'' + agent + '\',\'' + a.id + '\')">⬇</span>';
      html += '</div>';
      html += '<div id="fl-artifact-' + a.id.replace(/[^a-zA-Z0-9]/g,'') + '" style="display:none;padding:4px 8px;background:#111310;border-radius:4px;margin:2px 0;font-size:0.55rem;"></div>';
    });
    artifactsDiv.innerHTML = html;
  }).catch(function() {
    artifactsDiv.innerHTML = '<div class="stat"><span class="label" style="color:#E4695A;">Failed to open chest</span></div>';
  });
};

window.openFootlockerArtifact = function(agent, artifactId, el) {
  var detailId = 'fl-artifact-' + artifactId.replace(/[^a-zA-Z0-9]/g,'');
  var detailEl = document.getElementById(detailId);
  if (!detailEl) return;
  if (detailEl.style.display !== 'none') { detailEl.style.display = 'none'; return; }
  detailEl.style.display = 'block';
  detailEl.innerHTML = '<div class="stat"><span class="label" style="color:#9AA091;">Loading...</span></div>';
  apiFetch('/api/footlocker/' + encodeURIComponent(agent) + '/' + artifactId, { signal: AbortSignal.timeout(15000) }).then(function(r){return r.json();}).then(function(d){
    var art = d.artifact || {};
    var files = d.files || [];
    var desc = (art.description || '').slice(0, 300);
    var meta = art.metadata || {};
    var html = '<div style="color:#6C7263;margin-bottom:4px;">';
    if (desc) html += '<div>' + desc + '</div>';
    if (meta.resolution_notes) html += '<div style="margin-top:2px;">📝 ' + meta.resolution_notes + '</div>';
    if (meta.proof_of_work_link) html += '<div style="margin-top:2px;">🔗 <a href="' + meta.proof_of_work_link + '" target="_blank" style="color:#63C7D4;">Proof of Work</a></div>';
    html += '</div>';
    if (files.length > 0) {
      html += '<div style="font-size:0.55rem;color:#9AA091;margin-bottom:2px;">Files:</div>';
      files.forEach(function(f) {
        html += '<div style="display:flex;gap:4px;padding:1px 0;">';
        html += '<span style="color:#A98AD6;">📄</span>';
        html += '<span style="flex:1;color:#D8DACE;">' + f.filename + '</span>';
        html += '<span style="color:#9AA091;">' + (f.file_size || 0) + 'b</span>';
        html += '</div>';
      });
    }
    detailEl.innerHTML = html;
  }).catch(function() {
    detailEl.innerHTML = '<div style="color:#E4695A;">Failed to load artifact</div>';
  });
};

window.downloadFootlocker = function(agent, artifactId) {
  var a = document.createElement('a');
  a.href = '/api/footlocker/' + encodeURIComponent(agent) + '/' + artifactId + '/download';
  a.download = artifactId + '.txt';
  a.click();
};

setTimeout(function() { updateFootlocker(); setInterval(updateFootlocker, 30000); }, 3500);

// Edge Functions Catalog count.
//
// The tile used to render a hardcoded "205 functions available" straight from the
// server template. It was a literal, so it looked live and was not: the real count
// had drifted to 272, and the /api/catalog request the page made was failing 502.
// A number that cannot be wrong is worse than no number, because it is believed.
//
// Filled from /api/catalog, and it says so when it cannot find out. "catalog
// unavailable" is honest; a stale count is not.
(function loadFnCatalogCount() {
  var el = document.getElementById('fn-catalog-count');
  if (!el) return;
  function paint(text, color) {
    el.textContent = text;
    if (color) el.style.color = color;
  }
  apiFetch('/api/catalog')
    .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status)); })
    .then(function (d) {
      var n = (d && (d.count ?? (d.functions && d.functions.length)));
      if (typeof n === 'number' && isFinite(n)) {
        paint(n + ' function' + (n === 1 ? '' : 's') + ' available');
        if (d.degraded) el.title = d.note || 'served from the gateway';
      } else {
        paint('count unavailable', '#DC8A1E');
      }
    })
    .catch(function () { paint('catalog unavailable', '#E4695A'); });
})();

// ── Nexus Aside loopback ───────────────────────────────────────────────
// The relay's aside-push tool (POST /api/aside/push) drops an item into
// persistent state; every open Nexus dashboard polls /api/aside/current and
// renders the newest item in the dynamic aside pane. The pane stays hidden
// until something is pushed, and closes everywhere when aside-close fires.
var __asideLastId = '__init__';
function renderAsideItem(item) {
  var body = document.getElementById('aside-body');
  var titleEl = document.getElementById('aside-title');
  var byEl = document.getElementById('aside-by');
  if (!body || !titleEl) return;
  if (!item) { document.body.classList.remove('aside-open'); body.innerHTML = ''; return; }
  titleEl.textContent = item.title || item.kind || 'Aside';
  if (byEl) byEl.textContent = item.by ? '\u00b7 ' + item.by : '';
  body.innerHTML = '';
  if (item.kind === 'url') {
    var f = document.createElement('iframe');
    f.src = item.url;
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups');
    body.appendChild(f);
  } else if (item.kind === 'image') {
    var im = document.createElement('img');
    im.src = item.url; im.alt = item.title || '';
    body.appendChild(im);
  } else if (item.kind === 'video') {
    var v = document.createElement('video');
    v.src = item.url; v.controls = true; v.autoplay = true; v.muted = true;
    body.appendChild(v);
  } else if (item.kind === 'html') {
    var hf = document.createElement('iframe');
    hf.setAttribute('sandbox', 'allow-scripts');
    hf.srcdoc = item.html || '';
    body.appendChild(hf);
  } else {
    var div = document.createElement('div');
    div.className = 'aside-text';
    var txt = item.text || item.url || '';
    // Render markdown-looking text as markdown regardless of declared kind —
    // agents often push kind 'text' with markdown bodies (bold, lists,
    // headers) and a raw <pre> makes fleet-status cards unreadable.
    var looksMarkdown = /(^|\n)#{1,4}\s|\*\*[^*\n]+\*\*|^\s*[-*•]\s+\S/m.test(txt);
    if (typeof renderMarkdown === 'function' && (item.kind === 'markdown' || looksMarkdown)) {
      div.innerHTML = renderMarkdown(txt);
    } else {
      var pre = document.createElement('pre');
      pre.textContent = txt;
      div.appendChild(pre);
    }
    body.appendChild(div);
  }
  document.body.classList.add('aside-open');
  body.scrollTop = 0;
}
function pollAside() {
  window.apiFetch('/api/aside/current').then(function(r){ return r.json(); }).then(function(d){
    var it = d && d.item;
    var id = it ? it.id : null;
    if (id !== __asideLastId) { __asideLastId = id; renderAsideItem(it); }
  }).catch(function(){});
}
window.asideClose = function() {
  window.apiFetch('/api/aside/close', { method: 'POST' }).catch(function(){});
  __asideLastId = null;
  renderAsideItem(null);
};
setTimeout(function(){ pollAside(); setInterval(pollAside, 5000); }, 4000);

// ── Browser tile ───────────────────────────────────────────────────────
// Summons the aside pane with the browser chrome (/browser), optionally
// preloaded with a URL. Agents do the equivalent with aside-push directly:
// kind 'url', url '/browser?u=<target>'. The harness shortcuts point at the
// relay's loopback auth proxies (4130 opencode, 4131 dsh) so credentials
// never touch the page.
window.openBrowserPane = function(u, title) {
  var url = '/browser' + (u ? ('?u=' + encodeURIComponent(u)) : '');
  window.apiFetch('/api/aside/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'url', url: url, title: title || 'Browser', by: 'operator' }),
  }).catch(function(){});
};

// ═══════════════════════════════════════════════════════════════════════════
// SIGNAL CONSTELLATION — the Training & Security picture.
//
// The tile this lives in used to show trust as one number and leave the
// other three signals (burn, activity, graph) on other tiles. Four tiles to
// hold in your head is the job a picture is meant to do, and the picture
// turns out to be more interesting than the tiles: an agent that is trusted
// AND expensive AND failing is a different animal from one that is trusted
// and quiet, and no single number says so.
//
//   x     trust score          left is bad, right is good
//   y     token burn           log scale, up is expensive
//   r     activity volume      how much it does
//   colour trust band          the same vocabulary as the rest of the page
//   links who talks to whom, and who breaks together
//
// The placement is computed on the server so that two operators looking at
// two screens are looking at the same picture.
// ═══════════════════════════════════════════════════════════════════════════
(function () {
  var BAND_COLORS = {
    Trusted: '#8FC97A', Standard: '#63C7D4', Monitored: '#DC8A1E',
    Cautious: '#E4695A', SUSPENDED: '#9AA091', REVOKED: '#E4695A',
  };
  // Access is a different ladder from the band. The colours match the chips
  // in the trust history below, so one gold ring means the same thing here.
  var ACCESS_COLORS = { core: '#E4BB3A', trusted: '#63C7D4', public: '#9AA091' };
  var data = null;
  var nodes = [];
  var links = [];
  var hitPoints = [];
  var hovered = null;
  // The agent selected in the trust history below. Clicking a node selects it
  // there, clicking a lane selects it here; both listen to the same event, so
  // neither has to know the other exists.
  var selected = null;
  var anim = 0;

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtNum(n) {
    if (n == null) return '—';
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
    return String(n);
  }
  function fmtAge(iso) {
    if (!iso) return 'never';
    var s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return s + 's ago';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  }

  function resize() {
    var canvas = el('constellation-canvas');
    if (!canvas) return;
    var dpr = window.devicePixelRatio || 1;
    var rect = canvas.parentElement.getBoundingClientRect();
    var w = Math.max(320, rect.width || 600);
    var h = 230;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.height = h + 'px';
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    canvas._w = w; canvas._h = h;
  }

  function draw() {
    var canvas = el('constellation-canvas');
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    var w = canvas._w || 600, h = canvas._h || 230;
    var pad = { top: 14, bottom: 22, left: 34, right: 10 };
    var iw = w - pad.left - pad.right;
    var ih = h - pad.top - pad.bottom;

    ctx.clearRect(0, 0, w, h);

    // The grid, and the trust divider. The trust axis is linear and
    // labelled 0-100; the burn axis is log and labelled in tokens.
    var trustLine = 70; // the engine's Trusted/Standard boundary
    ctx.strokeStyle = '#111310';
    ctx.lineWidth = 0.5;
    ctx.font = '9px monospace';
    ctx.fillStyle = '#3A3F31';
    for (var g = 0; g <= 4; g++) {
      var gy = pad.top + (ih * g / 4);
      ctx.beginPath(); ctx.moveTo(pad.left, gy); ctx.lineTo(w - pad.right, gy); ctx.stroke();
      var gx = pad.left + (iw * g / 4);
      ctx.beginPath(); ctx.moveTo(gx, pad.top); ctx.lineTo(gx, pad.top + ih); ctx.stroke();
      ctx.textAlign = 'left';
      ctx.fillText(String(g * 25), gx - 8, h - 8);
    }
    ctx.strokeStyle = 'rgba(201,162,39,0.16)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    var tx = pad.left + (trustLine / 100) * iw;
    ctx.beginPath(); ctx.moveTo(tx, pad.top); ctx.lineTo(tx, pad.top + ih); ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = '8px monospace';
    ctx.fillStyle = 'rgba(201,162,39,0.4)';
    ctx.textAlign = 'left';
    ctx.fillText('trusted', tx + 3, pad.top + 9);
    ctx.textAlign = 'right';
    ctx.fillText('watch', tx - 3, pad.top + 9);

    // Zero-burn baseline. Everything with no token usage sits on it, and
    // that is a fact worth seeing rather than a gap in the data.
    ctx.strokeStyle = '#2A2E25';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, pad.top + ih);
    ctx.lineTo(w - pad.right, pad.top + ih);
    ctx.stroke();

    // Quadrant guide. The picture has two axes that mean something on
    // their own — trust and spend — and the four corners of those axes are
    // four different situations: trusted and expensive, trusted and cheap,
    // distrusted and expensive, distrusted and cheap. Drawing the crosshairs
    // turns a scatter plot into a reading.
    var medianBurn = 0;
    var burning = nodes.filter(function (n) { return n.tokens > 0; });
    if (burning.length) {
      var toks = burning.map(function (n) { return n.tokens; }).sort(function (a, b) { return a - b; });
      medianBurn = toks[Math.floor(toks.length / 2)] || 0;
    }

    var logMaxBurn = Math.log10(Math.max(1, ...nodes.map(function (n) { return n.tokens; })) + 1);
    // The y axis is token burn on a log scale, so the gridlines are labelled
    // with the token value they stand for. An unlabelled log axis is a
    // mystery, and a mystery axis is worse than no axis.
    ctx.font = '8px monospace';
    ctx.fillStyle = '#3A3F31';
    ctx.textAlign = 'right';
    for (var gy2 = 0; gy2 <= 4; gy2++) {
      var frac = 1 - (gy2 / 4);
      var toksAt = Math.round(Math.pow(10, frac * logMaxBurn));
      var yAt = pad.top + (ih * gy2 / 4);
      ctx.fillText(fmtNum(toksAt), pad.left - 3, yAt + 3);
    }
    var medianY = medianBurn > 0 ? Math.log10(medianBurn + 1) / logMaxBurn : 0;
    if (medianY > 0.02) {
      var my = pad.top + ih - medianY * ih;
      ctx.strokeStyle = 'rgba(99,199,212,0.14)';
      ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.moveTo(pad.left, my); ctx.lineTo(w - pad.right, my); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(99,199,212,0.4)';
      ctx.textAlign = 'left';
      ctx.fillText('median spender · ' + fmtNum(medianBurn) + ' tok', pad.left + 3, my - 3);
    }

    var px = function (x) { return pad.left + x * iw; };
    var py = function (y) { return pad.top + ih - y * ih; };
    // Display positions: the relaxed ones. The server's x/y are the truth
    // and they are not overwritten.
    var dx = function (n) { return n._dx != null ? n._dx : n.x; };
    var dy = function (n) { return n._dy != null ? n._dy : n.y; };

    // Links first, under the nodes. A link is a relationship; a node is a
    // thing. The relationship is the less solid of the two, so it is drawn
    // under.
    hitPoints = [];
    for (var i = 0; i < links.length; i++) {
      var l = links[i];
      var a = nodeByName(l.source), b = nodeByName(l.target);
      if (!a || !b) continue;
      var pulse = 0.25 + 0.2 * Math.sin(anim / 700 + i);
      var isHover = hovered && (hovered.agent === l.source || hovered.agent === l.target);
      var linkTouchesSelection = !selected || selected === l.source || selected === l.target;
      ctx.globalAlpha = linkTouchesSelection ? 1 : 0.2;
      ctx.beginPath();
      ctx.moveTo(px(dx(a)), py(dy(a)));
      ctx.lineTo(px(dx(b)), py(dy(b)));
      ctx.strokeStyle = l.kind === 'shared-fault'
        ? 'rgba(228,106,90,' + (isHover ? 0.75 : 0.3 + pulse * 0.3) + ')'
        : 'rgba(160,120,60,' + (isHover ? 0.65 : 0.16 + pulse * 0.2) + ')';
      ctx.lineWidth = l.kind === 'shared-fault' ? (isHover ? 2 : 1.2) : (isHover ? 1.5 : 0.8);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Nodes.
    var drawnLabels = [];
    for (var n = 0; n < nodes.length; n++) {
      var node = nodes[n];
      var cx = px(dx(node)), cy = py(dy(node));
      var color = BAND_COLORS[node.trust_band] || '#9AA091';
      var isHover = hovered && hovered.agent === node.agent;
      var isSelected = selected === node.agent;
      ctx.globalAlpha = !selected || isSelected || isHover ? 1 : 0.22;
      var r = node.r + (isHover ? 3 : 0);

      if (node.kind === 'client') {
        // A client is not an agent: hollow, so the two are never confused.
        // Its radius is capped — the busiest clients do the most work, and
        // an uncapped radius draws a circle the size of the plot and hides
        // everything behind it.
        var cr = Math.min(r, 11);
        ctx.beginPath();
        ctx.arc(cx, cy, cr, 0, Math.PI * 2);
        ctx.fillStyle = color + '10';
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([2, 2]);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        // A halo for the trusted-and-failing quadrant: an agent that is
        // both trusted and erroring is the one worth seeing first.
        if (node.errors > 0 && node.trust_score != null && node.trust_score >= 70) {
          ctx.beginPath();
          ctx.arc(cx, cy, r + 3, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(228,106,90,' + (0.35 + 0.25 * Math.sin(anim / 500 + n)) + ')';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = color + '33';
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = isHover ? 2 : 1.2;
        ctx.stroke();
        // The trust score as an arc, the way the Galaxy draws it: the
        // number the node's trust score is, drawn as the node.
        if (node.trust_score != null) {
          var end = -Math.PI / 2 + (Math.max(0, Math.min(100, node.trust_score)) / 100) * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(cx, cy, r * 0.6, -Math.PI / 2, end);
          ctx.strokeStyle = color;
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(1.5, r * 0.22), 0, Math.PI * 2);
        ctx.fillStyle = '#ECEDE6';
        ctx.fill();
      }

      // Label the ones a human would want to read, and only when the label
      // has room: a constellation where every node is named is a list with
      // circles in it.
      if (node.kind === 'agent' && (isHover || node.r > 8)) {
        var lw = ctx.measureText(node.agent.slice(0, 14)).width;
        var lx = cx - lw / 2, ly = cy + r + 9;
        var clash = false;
        for (var li = 0; li < drawnLabels.length; li++) {
          var dl = drawnLabels[li];
          if (lx < dl.x + dl.w + 3 && lx + lw + 3 > dl.x && ly < dl.y + 10 && ly + 8 > dl.y - 8) { clash = true; break; }
        }
        if (!clash) {
          drawnLabels.push({ x: lx, y: ly, w: lw });
          ctx.font = (isHover ? 'bold ' : '') + '9px monospace';
          ctx.fillStyle = isHover ? '#ECEDE6' : '#6C7263';
          ctx.textAlign = 'left';
          ctx.fillText(node.agent.slice(0, 14), lx, ly);
        }
      }

      // CORE is roster membership, and it is the access level the old chart
      // never named. A gold ring sits inside the selection ring, so both
      // facts can be read at once.
      if (node.access_level === 'core') {
        ctx.beginPath();
        ctx.arc(cx, cy, r + 2.5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(201,162,39,0.85)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // A ring on the agent selected in the trust history: the two pictures
      // are one instrument, and the selected agent should be findable in
      // both without hunting.
      if (isSelected) {
        ctx.beginPath();
        ctx.arc(cx, cy, r + 5, 0, Math.PI * 2);
        ctx.strokeStyle = '#F2F3EC';
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 2]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      hitPoints.push({ node: node, x: cx, y: cy, r: r });
    }
    ctx.globalAlpha = 1;
  }

  function nodeByName(name) {
    for (var i = 0; i < nodes.length; i++) if (nodes[i].agent === name) return nodes[i];
    return null;
  }

  // ── Overlap relaxation ───────────────────────────────────────────────────
  //
  // Two agents with the same trust and the same burn land on the same
  // pixel, and one of them becomes invisible. A few passes of pushing
  // overlapping nodes apart is enough — it is the same idea as the force
  // layout in the Galaxy, done once instead of every frame.
  //
  // Two rules that this got wrong the first time:
  //
  //   the distance is measured in PIXELS and the correction is applied in
  //   pixels too, because the two axes have different scales (the plot is
  //   three times wider than it is tall) and a correction in normalised
  //   units over-corrects the short axis by that factor — which flattened
  //   every node onto the baseline;
  //
  //   and the relaxation writes to DISPLAY positions, never to the
  //   server's numbers, so a picture that is re-rendered every thirty
  //   seconds does not drift further apart each time.
  function relax() {
    var canvas = el('constellation-canvas');
    var w = (canvas && canvas._w) || 600, h = (canvas && canvas._h) || 230;
    var pad = { top: 14, bottom: 22, left: 34, right: 10 };
    var iw = w - pad.left - pad.right;
    var ih = h - pad.top - pad.bottom;

    var placed = nodes.map(function (n) {
      return { x: n.x, y: n.y, dx: n.x, dy: n.y, r: n.r, node: n };
    });
    for (var pass = 0; pass < 30; pass++) {
      var moved = false;
      for (var i = 0; i < placed.length; i++) {
        for (var j = i + 1; j < placed.length; j++) {
          var a = placed[i], b = placed[j];
          var dxpx = (b.dx - a.dx) * iw;
          var dypx = (b.dy - a.dy) * ih;
          var dist = Math.sqrt(dxpx * dxpx + dypx * dypx);
          var min = a.r + b.r + 3;
          if (dist >= min) continue;
          if (dist < 0.001) { dxpx = (i % 2 ? 1 : -1); dypx = 0; dist = 1; }
          var pushPx = (min - dist) / 2;
          var ux = dxpx / dist, uy = dypx / dist;
          a.dx -= (ux * pushPx) / iw; a.dy -= (uy * pushPx) / ih;
          b.dx += (ux * pushPx) / iw; b.dy += (uy * pushPx) / ih;
          moved = true;
        }
      }
      if (!moved) break;
    }
    for (var k = 0; k < placed.length; k++) {
      placed[k].node._dx = Math.max(0.01, Math.min(0.99, placed[k].dx));
      placed[k].node._dy = Math.max(0.02, Math.min(0.99, placed[k].dy));
    }
  }

  function render(d) {
    data = d;
    nodes = d.nodes || [];
    links = d.links || [];
    relax();
    var meta = el('constellation-meta');
    if (meta) {
      meta.textContent = (d.totals ? d.totals.agents : nodes.length) + ' agents · '
        + (d.totals ? d.totals.linked : 0) + ' linked · '
        + (d.totals ? d.totals.failing : 0) + ' failing';
    }

    // Legend
    var legend = el('constellation-legend');
    if (legend) {
      var parts = [];
      var seen = {};
      for (var i = 0; i < nodes.length; i++) {
        var b = nodes[i].trust_band;
        if (!b || seen[b]) continue;
        seen[b] = true;
        parts.push('<span style="color:' + (BAND_COLORS[b] || '#9AA091') + ';">● ' + esc(b) + '</span>');
      }
      parts.push('<span style="color:#9AA091;">○ client (no trust score)</span>');
      if (nodes.some(function (n) { return n.access_level === 'core'; })) {
        parts.push('<span style="color:#C9A227;">◉ CORE (roster)</span>');
      }
      parts.push('<span style="color:#E4695A;">— shared fault</span>');
      legend.innerHTML = parts.join('');
    }

    // The list under the picture: the same signals as numbers, for the
    // agents you actually want to read about.
    var list = el('constellation-agents');
    if (list) {
      var rows = nodes.slice().sort(function (a, b) {
        var av = (a.errors || 0) * 100 + (a.events || 0);
        var bv = (b.errors || 0) * 100 + (b.events || 0);
        return bv - av;
      }).slice(0, 8);
      list.innerHTML = rows.map(function (n) {
        var color = BAND_COLORS[n.trust_band] || '#9AA091';
        var slope = n.trust_slope;
        var slopeTxt = slope == null ? '' :
          (slope > 0.5 ? ' <span style="color:#8FC97A;">▲' + slope.toFixed(1) + '</span>'
            : slope < -0.5 ? ' <span style="color:#E4695A;">▼' + Math.abs(slope).toFixed(1) + '</span>'
              : ' <span style="color:#6C7263;">▬</span>');
        return '<div style="display:grid;grid-template-columns:96px 1fr auto;gap:6px;align-items:center;padding:1px 0;border-bottom:1px solid rgba(255,255,255,0.03);">'
          + '<span style="color:' + color + ';overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(n.agent) + '">'
          + (n.access_level === 'core' ? '◉ ' : (n.kind === 'client' ? '○ ' : '● ')) + esc(n.agent.slice(0, 13)) + '</span>'
          + '<span style="color:#9AA091;">'
          + (n.trust_score != null ? 'trust ' + n.trust_score.toFixed(1) : 'trust —')
          + ' · ' + fmtNum(n.tokens) + ' tok · ' + fmtNum(n.events) + ' ev'
          + (n.errors ? ' · <span style="color:#E4695A;">' + n.errors + ' err</span>' : '')
          + (n.connections ? ' · ' + n.connections + ' links' : '')
          + '</span>'
          + '<span style="color:#6C7263;">' + slopeTxt + '</span>'
          + '</div>';
      }).join('');
    }

    resize();
    draw();
  }

  function load() {
    window.apiFetch('/api/signal-constellation', { signal: AbortSignal.timeout(25000) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || d.error) return;
        render(d);
        // Wire the three rows that used to be static placeholders.
        var a = el('sec-activity-count');
        if (a) {
          var total = (d.nodes || []).reduce(function (n, x) { return n + (x.events || 0); }, 0);
          a.textContent = total.toLocaleString() + ' / 24h';
          a.style.color = '#8FC97A';
        }
        var gate = el('sec-gate');
        if (gate) { gate.textContent = '● fail-closed (policy)'; gate.style.color = '#8FC97A'; }
      })
      .catch(function (err) {
        // Not silently. A swallowed error in a diagnostic panel is how a
        // broken panel looks like an empty system.
        console.warn('[constellation] load failed:', err && err.message);
      });
  }

  function init() {
    var canvas = el('constellation-canvas');
    if (!canvas) return;
    resize();
    window.addEventListener('resize', function () { resize(); draw(); });

    canvas.addEventListener('mousemove', function (e) {
      var cr = canvas.getBoundingClientRect();
      var mx = e.clientX - cr.left;
      var my = e.clientY - cr.top;
      var nearest = null, minDist = 14;
      hitPoints.forEach(function (hp) {
        var dx = mx - hp.x, dy = my - hp.y;
        var dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < hp.r + 6 && dist < minDist) { minDist = dist; nearest = hp; }
      });
      var tooltip = el('constellation-tooltip');
      hovered = nearest ? nearest.node : null;
      canvas.style.cursor = nearest ? 'pointer' : 'default';
      if (nearest && tooltip) {
        var n = nearest.node;
        var html = '<b style="color:' + (BAND_COLORS[n.trust_band] || '#9AA091') + ';">' + esc(n.agent) + '</b>'
          + (n.kind === 'client' ? ' <span style="color:#6C7263;">client</span>' : '');
        if (n.trust_score != null) {
          html += '<br>trust <b>' + n.trust_score.toFixed(1) + '</b> · ' + esc(n.trust_band || '?')
            + (n.trust_slope ? ' (' + (n.trust_slope > 0 ? '+' : '') + n.trust_slope.toFixed(1) + ' / 7d)' : '');
        } else {
          html += '<br><span style="color:#6C7263;">no trust score on record</span>';
        }
        html += '<br>burn ' + fmtNum(n.tokens) + ' tok · ' + n.calls + ' calls · $' + (n.cost || 0).toFixed(4);
        if (n.access_level) {
          html += '<br>access <b style="color:' + (ACCESS_COLORS[n.access_level] || '#9AA091') + ';">'
            + esc(String(n.access_level).toUpperCase()) + '</b>'
            + (n.cac_tier ? ' · CAC ' + esc(n.cac_tier)
              + (n.cac_status ? ' (' + esc(n.cac_status) + ')' : '') : '');
        }
        html += '<br>activity ' + n.events + ' ev' + (n.errors ? ' · <span style="color:#E4695A;">' + n.errors + ' failed</span>' : '');
        if (n.connections) html += '<br>galaxy ' + n.connections + ' connections';
        if (n.last_activity) html += '<br><span style="color:#6C7263;">last seen ' + fmtAge(n.last_activity) + '</span>';
        tooltip.innerHTML = html;
        tooltip.style.display = 'block';
        tooltip.style.left = Math.min(nearest.x + 12, (canvas._w || 600) - 240) + 'px';
        tooltip.style.top = Math.max(nearest.y - 40, 0) + 'px';
      } else if (tooltip) {
        tooltip.style.display = 'none';
      }
      draw();
    });

    canvas.addEventListener('mouseleave', function () {
      hovered = null;
      var tooltip = el('constellation-tooltip');
      if (tooltip) tooltip.style.display = 'none';
      draw();
    });

    // Clicking a node selects the agent in the trust history as well, and
    // clicking it again clears the selection. The event is the whole coupling:
    // this code does not know the history exists.
    canvas.addEventListener('click', function (e) {
      var cr = canvas.getBoundingClientRect();
      var mx = e.clientX - cr.left;
      var my = e.clientY - cr.top;
      var nearest = null, minDist = 14;
      hitPoints.forEach(function (hp) {
        var dx = mx - hp.x, dy = my - hp.y;
        var dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < hp.r + 6 && dist < minDist) { minDist = dist; nearest = hp; }
      });
      if (!nearest) return;
      var agent = nearest.node.agent;
      document.dispatchEvent(new CustomEvent('trust:select', {
        detail: { agent: selected === agent ? null : agent },
      }));
    });

    document.addEventListener('trust:select', function (e) {
      selected = e.detail && e.detail.agent ? e.detail.agent : null;
      draw();
    });

    // A slow animation, so a node that is failing pulses and the links
    // breathe. This is the only motion in the tile: the picture is a
    // readout, not a screensaver.
    (function tick() {
      anim++;
      if (document.getElementById('constellation-canvas')) draw();
      requestAnimationFrame(tick);
    })();

    load();
    setInterval(load, 30000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

// ═══════════════════════════════════════════════════════════════════════════
// TRUST HISTORY — the constellation's x axis, unrolled into band spells.
//
// The constellation above answers "where is each agent now": trust on the x
// axis, burn on the y, radius from activity, colour from band. It cannot
// answer "how long has it been there, and what moved it", because a single
// position has no duration in it.
//
// So this draws the other half. One lane per agent, one bar per BAND SPELL —
// the interval during which that agent held a band — and a tick only where an
// event changed the band or took trust away. Bar length is time held. That is
// the one thing a score cannot say, and it is why a timeline earns the space
// next to the picture rather than repeating it.
//
// It replaces the full-width "Trust Trajectory" line chart that stood between
// Campus Comms and Campus Command. That chart plotted a point per event:
// 7,490 points in total, 3,759 of them for eliza, which is a smear at any
// width, and its "Full View" button only changed the time window. The data
// was right; the shape was not a question anyone asks.
//
// The two pictures are one instrument:
//
//   lanes are ordered by current score, so the top lane is the rightmost
//   node in the constellation above;
//
//   bands use the constellation's palette;
//
//   clicking a lane dispatches trust:select, and the constellation rings and
//   highlights that node; clicking a node dispatches the same event, and the
//   lane is highlighted here. Neither half knows the other exists.
// ═══════════════════════════════════════════════════════════════════════════
(function () {
  var BAND_COLORS = {
    Trusted: '#8FC97A', Standard: '#63C7D4', Monitored: '#DC8A1E',
    Cautious: '#E4695A', SUSPENDED: '#9AA091', REVOKED: '#E4695A',
  };
  var BAND_ORDER = ['Trusted', 'Standard', 'Monitored', 'Cautious', 'SUSPENDED', 'REVOKED'];
  var ACCESS_COLORS = { core: '#E4BB3A', trusted: '#63C7D4', public: '#9AA091' };
  var WINDOWS = [
    { days: 7, label: '7d' },
    { days: 30, label: '30d' },
    { days: 90, label: '90d' },
  ];

  var state = { days: 30, data: null, selected: null, painted: false };
  var seq = 0;

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(n) {
    if (n == null || !isFinite(n)) return '—';
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function shortDate(ms) {
    var d = new Date(ms);
    return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function tickLabel(ms, days) {
    var d = new Date(ms);
    if (days <= 7) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return (d.getMonth() + 1) + '/' + d.getDate();
  }
  function duration(ms) {
    if (ms < 3600000) return Math.max(1, Math.round(ms / 60000)) + 'm';
    if (ms < 86400000) return (ms / 3600000).toFixed(1) + 'h';
    return (ms / 86400000).toFixed(1) + 'd';
  }

  // Daily event density, as one path of vertical ticks. This is how 6,637
  // quiet FLEET_REPLY events appear without drawing 6,637 marks: the lane
  // says WHEN the agent was busy, the bars say WHAT band it was in.
  //
  // Ticks, not a line: joining the daily counts with a stroke turns "nothing
  // happened, then a lot happened" into a rising trend, which is a different
  // claim. A tick per day is the count and nothing more.
  function sparkSvg(values) {
    if (!values || !values.length) return '';
    var w = 100, h = 6, max = 1;
    for (var i = 0; i < values.length; i++) if (values[i] > max) max = values[i];
    var path = '';
    for (var j = 0; j < values.length; j++) {
      if (!values[j]) continue;
      var x = values.length === 1 ? w / 2 : ((j + 0.5) / values.length) * w;
      var y = h - (values[j] / max) * (h - 1);
      path += 'M' + x.toFixed(2) + ',' + h + 'V' + y.toFixed(2);
    }
    return '<svg class="jtrust-spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none">'
      + '<path d="' + path + '" fill="none" stroke="#9AA091" stroke-width="1" '
      + 'vector-effect="non-scaling-stroke"/></svg>';
  }

  function renderWindowButtons() {
    var host = el('trust-jantt-window');
    if (!host) return;
    var html = '';
    for (var i = 0; i < WINDOWS.length; i++) {
      var w = WINDOWS[i];
      var on = state.days === w.days;
      html += '<span data-days="' + w.days + '" style="cursor:pointer;padding:1px 5px;border-radius:3px;'
        + 'border:1px solid ' + (on ? 'var(--accent-yellow)' : 'var(--border)') + ';'
        + 'color:' + (on ? 'var(--accent-yellow)' : 'var(--text-dim)') + ';font-size:0.55rem;">'
        + w.label + '</span>';
    }
    host.innerHTML = html;
  }

  function renderMeta(d) {
    var meta = el('trust-jantt-meta');
    if (!meta) return;
    if (!d || !d.totals) { meta.textContent = ''; return; }
    var t = d.totals;
    meta.textContent = t.agents + ' agents · ' + num(t.events) + ' events · '
      + t.spells + ' band spells' + (t.changing ? ' · ' + t.changing + ' falling' : '');
  }

  // The three ladders, named. The tile used to show a band and leave the
  // reader to infer an access level from the colour; this says which is which
  // and counts the enforced levels across the lanes.
  function renderAxes(d) {
    var host = el('trust-jantt-axes');
    if (!host) return;
    var lanes = d.lanes || [];
    var counts = { core: 0, trusted: 0, public: 0 };
    lanes.forEach(function (l) {
      var lv = l.access && l.access.level;
      if (lv && counts[lv] != null) counts[lv]++;
    });
    var chips = [];
    if (counts.core) chips.push('<span class="jaccess jaccess--core">CORE ' + counts.core + '</span>');
    if (counts.trusted) chips.push('<span class="jaccess jaccess--trusted">TRUSTED ' + counts.trusted + '</span>');
    if (counts.public) chips.push('<span class="jaccess jaccess--public">PUBLIC ' + counts.public + '</span>');

    var a = d.access || {};
    var identity = a.identity || [];
    var idDiff = identity.filter(function (x) { return x.access_differs; });
    var spellingOnly = identity.length - idDiff.length;
    var disagree = a.disagreements || [];
    var bits = [];
    if (idDiff.length) bits.push(idDiff.length + ' identity mismatch' + (idDiff.length === 1 ? '' : 'es'));
    if (disagree.length) bits.push(disagree.length + ' tier row' + (disagree.length === 1 ? '' : 's') + ' disagree');

    var warn;
    if (bits.length) {
      var detail = [];
      idDiff.slice(0, 6).forEach(function (x) {
        detail.push(x.agent + ': lane ' + x.lane_access + ' (' + x.agent + ') vs ' +
          x.did + ' -> ' + x.did_access + ' (' + x.cap_id + ')');
      });
      if (spellingOnly) detail.push(spellingOnly + ' spelling-only identity difference' + (spellingOnly === 1 ? '' : 's'));
      disagree.slice(0, 8).forEach(function (x) {
        detail.push(x.agent + ': registry ' + x.registry + ' vs credential ' + x.credential +
          (x.status ? ' (' + x.status + ')' : ''));
      });
      if (disagree.length) {
        detail.push('rewards: the standing-gate tools pass registry_agents.cac_tier, so they see '
          + disagree.map(function (x) { return x.agent + '=' + x.registry; }).join(', ')
          + ' — not the credential shown here');
      }
      warn = '<span class="warn" title="' + esc(detail.join(' · ')) + '">⚠ ' +
        esc(bits.join(' · ')) + '</span>';
    } else {
      warn = '<span class="ok">records agree</span>';
    }

    host.innerHTML = '<span>band = reputation · CAC tier = rewards · '
      + '<b style="color:#C9A227;">access = tools</b></span>'
      + '<span style="display:flex;gap:4px;margin-left:auto;">' + chips.join('') + '</span>'
      + warn;
  }

  // The CAC counters come from cac_credentials, not registry_agents.cac_tier.
  // The registry column is stale for four agents; the credential has a status
  // and an expiry, so it is the record that wins.
  function renderCacCounts(d) {
    var t = d && d.access && d.access.tiers;
    if (!t) return;
    var set = function (id, val, title) {
      var e = el(id);
      if (!e) return;
      e.textContent = String(val);
      if (title) e.setAttribute('title', title);
    };
    set('sec-cac-anchor', t.anchor || 0, 'anchor credentials');
    set('sec-cac-credentialed',
      (t.developer || 0) + (t.studio || 0) + (t.enterprise || 0),
      'developer ' + (t.developer || 0) + ' · studio ' + (t.studio || 0)
        + ' · enterprise ' + (t.enterprise || 0));
    set('sec-cac-explorer', t.explorer || 0, 'explorer, or no credential on record');
  }

  function renderLegend(d) {
    var host = el('trust-jantt-legend');
    if (!host) return;
    var present = {};
    (d.lanes || []).forEach(function (lane) {
      (lane.spells || []).forEach(function (s) { present[s.band] = true; });
    });
    var parts = [];
    BAND_ORDER.forEach(function (b) {
      if (!present[b]) return;
      parts.push('<span style="color:' + (BAND_COLORS[b] || '#9AA091') + ';">● ' + esc(b) + '</span>');
    });
    parts.push('<span style="margin-left:auto;">│ band change</span>');
    parts.push('<span>▏trust lost</span>');
    parts.push('<span>〰 events/day</span>');
    if ((d.lanes || []).some(function (l) { return l.access && l.access.level === 'core'; })) {
      parts.push('<span style="color:#C9A227;">◉ CORE (roster)</span>');
    }
    host.innerHTML = parts.join('');
  }

  function accessColor(level) {
    return ACCESS_COLORS[level] || '#9AA091';
  }

  function accessTitle(lane) {
    var a = lane.access;
    if (!a) return 'access not resolved';
    var s = 'access ' + String(a.level).toUpperCase() + ' — ' + (a.reason || '');
    if (lane.credential) {
      s += ' · CAC ' + lane.credential.tier
        + (lane.credential.status ? ' (' + lane.credential.status + ')' : '');
    }
    if (lane.tier_source === 'registry_agents') s += ' · no CAC credential; tier from registry';
    return s;
  }

  function laneTip(lane) {
    var color = BAND_COLORS[lane.band] || '#9AA091';
    var up = lane.slope > 0 ? '▲ +' + lane.slope.toFixed(1) : (lane.slope < 0 ? '▼ ' + lane.slope.toFixed(1) : '· 0.0');
    var lvl = lane.access && lane.access.level ? lane.access.level : null;
    var cred = lane.credential
      ? esc(lane.credential.tier) + (lane.credential.status ? ' · ' + esc(lane.credential.status) : '')
      : 'none on record';
    var reason = lane.access && lane.access.reason ? String(lane.access.reason) : '';
    if (reason.length > 150) reason = reason.slice(0, 147) + '…';
    return '<b>' + esc(lane.agent) + '</b> · <span style="color:' + color + ';">' + esc(lane.band) + '</span>'
      + '<br>score <b>' + lane.score.toFixed(2) + '</b> · ' + up + ' / 7d'
      + '<br>' + num(lane.events) + ' events in the last ' + (state.data.window_days || state.days) + ' days'
      + '<br>' + lane.spells.length + ' band spell' + (lane.spells.length === 1 ? '' : 's')
      + ' · ' + lane.marks.length + ' marked event' + (lane.marks.length === 1 ? '' : 's')
      + '<br>access <b style="color:' + accessColor(lvl) + ';">' + (lvl ? lvl.toUpperCase() : '—') + '</b>'
      + ' · CAC ' + cred
      + '<br><span style="color:#6C7263;">tier ' + esc(lane.tier) + ' ('
      + (lane.tier_source === 'cac_credentials' ? 'credential' : 'registry — no credential')
      + ') · click to ' + (state.selected === lane.agent ? 'clear' : 'select') + '</span>'
      + (reason ? '<br><span style="color:#6C7263;">' + esc(reason) + '</span>' : '');
  }

  function spellTip(lane, s) {
    var color = BAND_COLORS[s.band] || '#9AA091';
    var from = new Date(s.from_ms).getTime();
    var to = new Date(s.to_ms).getTime();
    var html = '<b>' + esc(lane.agent) + '</b> · <span style="color:' + color + ';">' + esc(s.band) + '</span>'
      + '<br>' + shortDate(from) + ' → ' + shortDate(to) + ' · ' + duration(to - from)
      + (s.starts_before_window ? ' <span style="color:#6C7263;">(began earlier)</span>' : '')
      + '<br>score ' + Number(s.score_from).toFixed(2) + ' → ' + Number(s.score_to).toFixed(2)
      + '<br>' + num(s.events) + ' event' + (s.events === 1 ? '' : 's')
      + (s.events ? ' · ' + s.up + ' up · ' + s.down + ' down' : '');
    if (s.caused_by_decay) {
      html += '<br><span style="color:#6C7263;">crossed by decay — no event</span>';
    } else if (s.started_by) {
      var m = s.started_by;
      html += '<br><span style="color:#6C7263;">started by</span> ' + esc(m.event || 'event')
        + (m.delta ? ' (' + (m.delta > 0 ? '+' : '') + m.delta + ')' : '');
      if (m.note) html += '<br><span style="color:#9AA091;">' + esc(m.note) + '</span>';
    }
    return html;
  }

  function hideTip() {
    var tip = el('trust-jantt-tooltip');
    if (tip) tip.style.display = 'none';
  }

  function showTip(e) {
    var host = el('trust-jantt');
    var tip = el('trust-jantt-tooltip');
    if (!host || !tip || !state.data) return;
    var laneEl = e.target && e.target.closest ? e.target.closest('.jantt-lane') : null;
    if (!laneEl) { hideTip(); return; }
    var lane = state.data.lanes[parseInt(laneEl.getAttribute('data-lane'), 10)];
    if (!lane) { hideTip(); return; }

    var barEl = e.target.closest('.jbar');
    var spell = barEl ? lane.spells[parseInt(barEl.getAttribute('data-spell'), 10)] : null;
    tip.innerHTML = spell ? spellTip(lane, spell) : laneTip(lane);
    tip.style.display = 'block';

    var wrap = host.parentElement.getBoundingClientRect();
    var x = e.clientX - wrap.left + 14;
    var y = e.clientY - wrap.top + 12;
    if (x + 300 > wrap.width) x = Math.max(0, x - 320);
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  }

  function render() {
    var host = el('trust-jantt');
    if (!host || !state.data) return;
    var d = state.data;
    var lanes = d.lanes || [];
    if (!lanes.length) {
      host.innerHTML = '<div class="intel-empty">No trust history in this window.</div>';
      return;
    }

    var days = d.window_days || state.days;
    var now = Date.now();
    var start = now - days * 86400000;
    var span = now - start;

    var ticks = '';
    var tickCount = 5;
    for (var k = 0; k <= tickCount; k++) {
      var at = start + (span * k / tickCount);
      ticks += '<span class="jantt-tick" style="left:' + ((k / tickCount) * 100).toFixed(2) + '%;">'
        + tickLabel(at, days) + '</span>';
    }

    var rows = '';
    lanes.forEach(function (lane, li) {
      var color = BAND_COLORS[lane.band] || '#9AA091';
      var dim = state.selected && state.selected !== lane.agent;
      var arrow = lane.slope > 0 ? '▲' : (lane.slope < 0 ? '▼' : '·');
      var slope = (lane.slope > 0 ? '+' : '') + lane.slope.toFixed(1);
      var lvl = lane.access && lane.access.level ? lane.access.level : null;
      var lvlCls = lvl === 'core' ? 'core' : (lvl === 'trusted' ? 'trusted' : 'public');
      var lvlTxt = lvl ? lvl.toUpperCase() : '—';

      var bars = '';
      lane.spells.forEach(function (s, si) {
        var left = ((s.from_ms - start) / span) * 100;
        var width = ((s.to_ms - s.from_ms) / span) * 100;
        if (left > 100 || left + width <= 0) return;
        if (left < 0) { width += left; left = 0; }
        if (width <= 0) width = 0.15;
        if (left + width > 100) width = 100 - left;
        var isNow = si === lane.spells.length - 1 && s.to_ms >= now - 60000;
        var swatch = BAND_COLORS[s.band] || '#9AA091';
        var text = width > 7 ? esc(s.band) : '';
        bars += '<div class="jbar' + (isNow ? ' is-now' : '') + (state.painted ? ' jbar--still' : '') + '"'
          + ' data-spell="' + si + '"'
          + ' style="--i:' + si + ';--w:' + width.toFixed(2) + '%;left:' + left.toFixed(2) + '%;background:' + swatch + ';">'
          + text + '</div>';
      });

      var marks = '';
      lane.marks.forEach(function (m) {
        var p = ((m.at - start) / span) * 100;
        if (p < 0 || p > 100) return;
        var cls = m.caused_band_change ? 'band' : (m.delta < 0 ? 'down' : 'up');
        marks += '<span class="jmark ' + cls + '" style="left:' + p.toFixed(2) + '%;"></span>';
      });

      rows += '<div class="jantt-lane' + (dim ? ' is-dim' : '') + '" data-lane="' + li + '">'
        + '<div class="jantt-lane-label">'
        + '<span class="who"><span style="color:' + color + ';">●</span>'
        + '<span class="name" title="' + esc(lane.agent) + '">' + esc(lane.agent) + '</span>'
        + '<span class="jaccess jaccess--' + lvlCls + '" title="' + esc(accessTitle(lane)) + '">'
        + esc(lvlTxt) + '</span></span>'
        + '<span class="num">' + lane.score.toFixed(1) + ' ' + arrow + ' ' + slope
        + (lane.credential ? ' · ' + esc(lane.credential.tier) : '') + '</span>'
        + '</div>'
        + '<div class="jantt-track">' + bars + marks + sparkSvg(lane.spark) + '</div>'
        + '</div>';
    });

    host.innerHTML = '<div class="jantt-axis">' + ticks + '</div>' + rows;
    state.painted = true;
    renderLegend(d);
  }

  function load() {
    var mine = ++seq;
    var days = state.days;
    window.apiFetch('/api/trustgraph/jantt?days=' + days, { signal: AbortSignal.timeout(25000) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (mine !== seq) return;       // a newer window was asked for
        if (!d || d.error) throw new Error((d && d.error) || 'empty response');
        state.data = d;
        renderMeta(d);
        renderAxes(d);
        renderCacCounts(d);
        render();
      })
      .catch(function (err) {
        if (mine !== seq) return;
        var host = el('trust-jantt');
        if (host && !state.data) {
          host.innerHTML = '<div class="intel-empty">Trust history unavailable: ' + esc(err.message) + '</div>';
        }
        console.warn('[trust-jantt] load failed:', err && err.message);
      });
  }

  function init() {
    var host = el('trust-jantt');
    if (!host) return;

    renderWindowButtons();

    var win = el('trust-jantt-window');
    if (win) {
      win.addEventListener('click', function (e) {
        var t = e.target;
        var d = t && t.getAttribute ? t.getAttribute('data-days') : null;
        if (!d) return;
        var next = parseInt(d, 10);
        if (next === state.days) return;
        state.days = next;
        renderWindowButtons();
        load();
      });
    }

    host.addEventListener('mousemove', showTip);
    host.addEventListener('mouseleave', hideTip);

    host.addEventListener('click', function (e) {
      var laneEl = e.target && e.target.closest ? e.target.closest('.jantt-lane') : null;
      if (!laneEl || !state.data) return;
      var lane = state.data.lanes[parseInt(laneEl.getAttribute('data-lane'), 10)];
      if (!lane) return;
      document.dispatchEvent(new CustomEvent('trust:select', {
        detail: { agent: state.selected === lane.agent ? null : lane.agent },
      }));
    });

    document.addEventListener('trust:select', function (e) {
      var next = e.detail && e.detail.agent ? e.detail.agent : null;
      if (next === state.selected) return;
      state.selected = next;
      render();
    });

    load();
    setInterval(load, 60000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

// ═══════════════════════════════════════════════════════════════════════════
// ACTIVITY INTELLIGENCE — the fullscreen board behind the Activity Log tile.
//
// What it shows, and why each piece is here:
//
//   Jantt timeline    — what ran when, and for how long. The Activity Log is
//                       a list of instants; a list of instants cannot tell
//                       you that one job held the stack for four minutes.
//   Traffic           — every request, counted live. The database only
//                       stores the interesting ones, so the stored rows
//                       cannot describe the shape of the load.
//   Functions         — what the fleet actually calls, and how often it
//                       fails when it does.
//   Errors            — grouped by shape, so a fault that fires sixty times
//                       reads as one fault and not sixty.
//   Key file versions — the fingerprint, line count and last commit of the
//                       files that get refactored. This is how you answer
//                       "was the code I am reading the code that threw?".
//   GitHub activity   — the commits behind those fingerprints.
//   Ship logs         — the log files on disk. No database connection, so
//                       nothing in them ever reaches the feed.
//   Coverage          — which log sources exist, and which of them the
//                       Activity Log is actually a view of.
//
// Nothing here is decorative: every panel is a number the server counted.
// ═══════════════════════════════════════════════════════════════════════════
(function () {
  var intelWindow = 60;
  var intelData = null;
  var intelTimer = null;
  var intelGithub = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function el(id) { return document.getElementById(id); }
  function setText(id, text) { var e = el(id); if (e) e.textContent = text; }
  function setHtml(id, html) { var e = el(id); if (e) e.innerHTML = html; }

  function fmtAge(iso) {
    if (!iso) return '—';
    var ms = Date.now() - new Date(iso).getTime();
    if (ms < 0) ms = 0;
    var s = Math.floor(ms / 1000);
    if (s < 60) return s + 's ago';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  }
  function fmtBytes(b) {
    if (b == null) return '—';
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / 1048576).toFixed(1) + ' MB';
  }
  function fmtMs(ms) {
    if (ms == null) return '—';
    if (ms < 1000) return Math.round(ms) + 'ms';
    if (ms < 60000) return (ms / 1000).toFixed(1) + 's';
    return (ms / 60000).toFixed(1) + 'm';
  }

  // ── Open / close ──────────────────────────────────────────────────────
  window.openActivityIntel = function () {
    var overlay = el('intel-overlay');
    if (!overlay) return;
    overlay.classList.add('open');
    document.body.style.overflow = 'hidden';
    refreshIntel(true);
    if (intelTimer) clearInterval(intelTimer);
    intelTimer = setInterval(function () { refreshIntel(false); }, 15000);
  };

  // A deep link, so an agent can send the operator a URL that opens the
  // board rather than a description of it. "?intel=1" on the dashboard.
  //
  // It waits for the document: dashboard.js is loaded BEFORE the overlay
  // markup, so at parse time there is no #intel-overlay to open, and a
  // deep link that silently does nothing is worse than no deep link.
  function openFromDeepLink() {
    try {
      if (/(?:^|[?&])intel=1\b/.test(window.location.search)) window.openActivityIntel();
    } catch (e) { /* a malformed URL is not worth breaking the page over */ }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', openFromDeepLink);
  } else {
    openFromDeepLink();
  }
  window.closeActivityIntel = function () {
    var overlay = el('intel-overlay');
    if (overlay) overlay.classList.remove('open');
    document.body.style.overflow = '';
    if (intelTimer) { clearInterval(intelTimer); intelTimer = null; }
  };
  window.setIntelWindow = function (minutes) {
    intelWindow = minutes;
    var buttons = document.querySelectorAll('#intel-head .intel-btn[data-window]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].classList.toggle('on', buttons[i].getAttribute('data-window') === String(minutes));
    }
    refreshIntel(true);
  };
  window.refreshIntel = function (force) { loadIntel(force); };

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      var overlay = el('intel-overlay');
      if (overlay && overlay.classList.contains('open')) window.closeActivityIntel();
    }
  });

  // ── Load ──────────────────────────────────────────────────────────────
  function loadIntel(force) {
    if (!force && intelData && Date.now() - intelData._loaded < 5000) return;
    setText('intel-generated', 'loading…');
    window.apiFetch('/api/log-intel?window=' + intelWindow, { signal: AbortSignal.timeout(30000) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || d.error) {
          setText('intel-generated', 'unavailable: ' + (d && d.error ? d.error : 'no data'));
          return;
        }
        intelData = d;
        intelData._loaded = Date.now();
        renderIntel(d);
        loadIntelLog();
        loadIntelGithub();
      })
      .catch(function (e) {
        setText('intel-generated', 'unavailable: ' + e.message);
      });
  }

  function loadIntelLog() {
    window.apiFetch('/api/activity-log?limit=200', { signal: AbortSignal.timeout(25000) })
      .then(function (r) { return r.json(); })
      .then(function (rows) {
        if (!rows || !rows.length) {
          setHtml('intel-log', '<div class="intel-empty">No log rows in this window.</div>');
          return;
        }
        var html = rows.map(function (a) {
          var status = a.status || '';
          var isErr = status === 'error' || status === 'failed' || a.activity_type === 'http_error' || a.activity_type === 'tool_failed';
          var isWarn = a.activity_type === 'slow_request' || status === 'warning';
          var meta = [];
          if (a.status_code) meta.push('<span class="' + (isErr ? 'err' : 'ok') + '">' + a.status_code + '</span>');
          if (a.duration_ms != null) meta.push('<span class="' + (isWarn ? 'warn' : '') + '">' + fmtMs(a.duration_ms) + '</span>');
          if (a.function_name) meta.push('<span>' + esc(a.function_name) + '</span>');
          var t = a.created_at ? new Date(a.created_at).toISOString().slice(11, 19) : '--:--:--';
          var what = a.title || a.description || a.activity_type || '';
          return '<div class="intel-log-row" title="' + esc(a.description || '') + '">'
            + '<span class="t">' + t + '</span>'
            + '<span class="who">' + esc(a.actor || a.agent_id || '—') + '</span>'
            + '<span class="what" style="color:' + (isErr ? '#E4695A' : isWarn ? '#DC8A1E' : '#ECEDE6') + ';">' + esc(String(what).slice(0, 120)) + '</span>'
            + '<span class="meta">' + meta.join(' · ') + '</span>'
            + '</div>';
        }).join('');
        setHtml('intel-log', html);
        setText('intel-log-hint', rows.length + ' most recent rows');
      })
      .catch(function () { setHtml('intel-log', '<div class="intel-empty">Log stream unavailable.</div>'); });
  }

  function loadIntelGithub() {
    if (intelGithub) return;
    window.apiFetch('/api/dao/github', { signal: AbortSignal.timeout(25000) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        intelGithub = d;
        var commits = (d && d.recent_commits) || [];
        if (!commits.length) {
          setHtml('intel-github', '<div class="intel-empty">No commits returned' + (d && d.has_token === false ? ' (no GitHub token configured)' : '') + '.</div>');
          return;
        }
        var html = '<div class="intel-kv" style="margin-bottom:4px;"><span>repos <b>' + (d.total_repos || 0) + '</b></span></div>';
        html += commits.map(function (c) {
          var msg = (c.commit && c.commit.message) ? c.commit.message.split('\n')[0] : '?';
          var when = c.commit && c.commit.author ? c.commit.author.date : null;
          var sha = c.sha ? String(c.sha).slice(0, 7) : '';
          return '<div class="intel-row">'
            + '<span class="grow">' + (c._repo ? '<span style="color:#8FC97A;">' + esc(c._repo) + '</span> ' : '') + esc(msg.slice(0, 70)) + '</span>'
            + '<span class="intel-num">' + esc(sha) + ' · ' + fmtAge(when) + '</span>'
            + '</div>';
        }).join('');
        setHtml('intel-github', html);
      })
      .catch(function () { setHtml('intel-github', '<div class="intel-empty">GitHub unreachable.</div>'); });
  }

  // ── Render ────────────────────────────────────────────────────────────
  function renderIntel(d) {
    setText('intel-generated', d.generated_at ? 'as of ' + new Date(d.generated_at).toISOString().slice(11, 19) + ' UTC · last ' + d.window_minutes + ' min' : '—');
    renderJantt(d);
    renderTraffic(d);
    renderFunctions(d);
    renderErrors(d);
    renderFiles(d);
    renderShip(d);
    renderCoverage(d);
    renderSlow(d);
    renderSources(d);
  }

  function renderJantt(d) {
    var host = el('intel-jantt');
    if (!host) return;
    var lanes = d.lanes || [];
    if (!lanes.length) {
      host.innerHTML = '<div class="intel-empty">Nothing ran in this window.</div>';
      return;
    }
    var now = Date.now();
    var start = now - d.window_minutes * 60000;
    var span = now - start;

    // Axis
    var ticks = '';
    var step = d.window_minutes <= 60 ? 10 : (d.window_minutes <= 180 ? 30 : 120);
    for (var t = start; t <= now; t += step * 60000) {
      var pct = ((t - start) / span) * 100;
      var label = new Date(t).toISOString().slice(11, 16);
      ticks += '<span class="jantt-tick" style="left:' + pct.toFixed(2) + '%;">' + label + '</span>';
    }

    var rows = '';
    lanes.forEach(function (lane, li) {
      var bars = '';
      lane.bars.forEach(function (b, bi) {
        var left = ((b.start_ms - start) / span) * 100;
        var width = ((b.end_ms - b.start_ms) / span) * 100;
        if (left > 100) return;
        if (left < 0) { width += left; left = 0; }
        if (width <= 0) width = 0.18;
        var kind = 'request';
        if (b.type === 'cron' || b.type === 'cron_execution') kind = 'cron';
        else if (b.type === 'edge' || b.type === 'edge_function') kind = 'edge';
        else if (b.type === 'tool_execution') kind = 'tool';
        var bad = b.error || b.status === 'failed' || b.status === 'error';
        var warn = b.status === 'warning' || b.status === 'warn';
        if (bad) kind = 'err'; else if (warn) kind = 'warn';
        var title = b.label + ' · ' + fmtMs(b.duration_ms) + (b.error ? ' · ' + b.error : '');
        bars += '<div class="jbar ' + kind + '" style="left:' + left.toFixed(3) + '%;--w:' + width.toFixed(3) + '%;--i:' + (li * 6 + bi) + ';" title="' + esc(title) + '">' + esc(String(b.label).slice(0, 28)) + '</div>';
      });
      rows += '<div class="jantt-lane">'
        + '<div class="jantt-lane-label" title="' + esc(lane.actor) + '">' + esc(lane.actor) + ' <span class="kind">' + esc(lane.kind) + '</span></div>'
        + '<div class="jantt-track">' + bars + '</div>'
        + '</div>';
    });

    host.innerHTML = '<div class="jantt-axis">' + ticks + '</div>' + rows
      + '<div class="jantt-now" style="left:calc(132px + (100% - 132px) * 1);"></div>';
    // The playhead is positioned over the track area, not the whole lane, so
    // it is placed with a wrapper rather than a percentage of the page.
    var nowEl = host.querySelector('.jantt-now');
    if (nowEl) {
      nowEl.style.left = '100%';
      nowEl.style.marginLeft = '-132px';
      nowEl.style.position = 'absolute';
      nowEl.style.top = '16px';
      nowEl.style.height = 'calc(100% - 16px)';
    }
    setText('intel-jantt-hint', lanes.length + ' lanes · window ' + d.window_minutes + ' min');
  }

  function renderTraffic(d) {
    var host = el('intel-traffic');
    if (!host) return;
    var buckets = d.traffic && d.traffic.length ? d.traffic : [];
    if (!buckets.length) {
      setHtml('intel-traffic', '<div class="intel-empty">No live traffic counted yet — the relay counts every request as it passes.</div>');
      return;
    }
    var max = 1;
    buckets.forEach(function (b) { if (b.total > max) max = b.total; });
    // The viewBox is wider than the panel so the stroke is not stretched
    // into a band by preserveAspectRatio="none".
    var W = 240, H = 54;
    var step = buckets.length > 1 ? W / (buckets.length - 1) : W;
    var pts = [], errPts = [], area = [];
    buckets.forEach(function (b, i) {
      var x = (i * step).toFixed(2);
      var y = (H - (b.total / max) * (H - 6) - 3).toFixed(2);
      pts.push(x + ',' + y);
      area.push(x + ',' + H + ' ' + x + ',' + y);
      if (b.errors) {
        var ey = (H - (b.errors / max) * (H - 6) - 3).toFixed(2);
        errPts.push(x + ',' + ey);
      }
    });
    var svg = '<svg class="intel-spark" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">'
      + '<defs><linearGradient id="sparkfill" x1="0" y1="0" x2="0" y2="1">'
      + '<stop offset="0%" stop-color="#C9A227" stop-opacity="0.5"/><stop offset="100%" stop-color="#C9A227" stop-opacity="0"/>'
      + '</linearGradient></defs>'
      + '<polygon class="spark-area" points="' + area.join(' ') + '"/>'
      + '<polyline class="spark-line" points="' + pts.join(' ') + '"/>'
      + (errPts.length > 1 ? '<polyline class="spark-err" points="' + errPts.join(' ') + '"/>' : '')
      + '</svg>';
    var total = buckets.reduce(function (n, b) { return n + b.total; }, 0);
    var errs = buckets.reduce(function (n, b) { return n + b.errors; }, 0);
    var html = svg + '<div class="intel-kv" style="margin-top:4px;">'
      + '<span>requests <b>' + total + '</b></span>'
      + '<span>errors <b style="color:' + (errs ? '#E4695A' : '#8FC97A') + ';">' + errs + '</b></span>'
      + '<span>peak/min <b>' + max + '</b></span>'
      + '<span>minutes <b>' + buckets.length + '</b></span>'
      + '</div>'
      + '<div class="intel-empty" style="padding:2px 0;">counted in memory since the relay process started</div>';
    var top = d.traffic_top || [];
    if (top.length) {
      html += '<div style="margin-top:6px;">';
      top.slice(0, 6).forEach(function (t) {
        html += '<div class="intel-bar-row"><span class="intel-name" title="' + esc(t.path) + '">' + esc(t.path) + '</span><span class="intel-num">' + t.calls + '</span></div>';
      });
      html += '</div>';
    }
    setHtml('intel-traffic', html);
  }

  function renderFunctions(d) {
    var host = el('intel-functions');
    if (!host) return;
    var fns = d.functions || [];
    if (!fns.length) { setHtml('intel-functions', '<div class="intel-empty">No function calls recorded in this window.</div>'); return; }
    var max = fns[0].calls || 1;
    var html = fns.slice(0, 18).map(function (f, i) {
      var pct = (f.calls / max) * 100;
      var color = f.failures ? '#E4695A' : '#C9A227';
      return '<div class="intel-bar-row">'
        + '<span class="intel-name" title="' + esc(f.name) + ' · ' + esc((f.sources || []).join(', ')) + '">' + esc(f.name) + '</span>'
        + '<span class="intel-num">' + f.calls + ' call' + (f.calls === 1 ? '' : 's')
        + (f.failures ? ' · <span style="color:#E4695A;">' + f.failures + ' fail</span>' : '')
        + ' · ' + fmtMs(f.avg_ms) + '</span>'
        + '<span class="intel-bar-track"><span class="intel-bar-fill" style="background:' + color + ';--w:' + pct.toFixed(1) + '%;--i:' + i + ';"></span></span>'
        + '</div>';
    }).join('');
    setHtml('intel-functions', html);
  }

  function renderErrors(d) {
    var host = el('intel-errors');
    if (!host) return;
    var errs = d.errors || [];
    var html = '';

    // Refusals first. A request the relay said no to on purpose — a path
    // that does not exist, a file that is not on an allowlist — is not a
    // fault, and it was never ours to fix. It is security signal: somebody
    // is asking for /.env. Shown here, labelled as what it is, so it stops
    // looking like something broken.
    var refusals = d.refusals || { total: 0, by_reason: {}, paths: [] };
    if (refusals.total) {
      var reasons = Object.keys(refusals.by_reason || {}).map(function (r) {
        return esc(r.replace(/-/g, ' ')) + ' ' + refusals.by_reason[r];
      }).join(' · ');
      html += '<div style="border:1px solid #2A2E25;border-left:2px solid #63C7D4;border-radius:4px;padding:4px 6px;margin-bottom:6px;">'
        + '<div style="color:#63C7D4;font-size:0.55rem;">🛡️ <b>' + refusals.total + '</b> refused (not faults)</div>'
        + '<div style="color:#6C7263;font-size:0.5rem;">' + reasons + '</div>';
      (refusals.paths || []).slice(0, 4).forEach(function (p) {
        html += '<div style="color:#9AA091;font-size:0.5rem;font-family:\'Space Mono\',monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">'
          + esc(String(p.path).slice(0, 60)) + ' · ' + p.hits + '× · ' + p.sources + ' src</div>';
      });
      html += '</div>';
    }

    if (!errs.length) {
      html += '<div class="intel-empty">No faults in this window.</div>';
      setHtml('intel-errors', html);
      return;
    }

    html += errs.slice(0, 16).map(function (e) {
      var owner = (e.files && e.files.length) ? e.files[0] : null;
      var ver = e.file_version
        ? '<span class="intel-badge" title="the version of this file that was live when the error fired' + (e.file_version.estimated ? ' (estimated — watching started later)' : '') + '">@ ' + esc(e.file_version.version || '?')
          + (e.file_version.lines ? ' · ' + e.file_version.lines.toLocaleString() + 'ln' : '') + '</span>'
        : '';
      return '<div class="intel-row" title="' + esc(e.sample) + '">'
        + '<span class="grow" style="color:' + (e.stale ? '#9AA091' : '#E4695A') + ';">' + esc(e.sample.slice(0, 90)) + '</span>'
        + '<span class="intel-badge">' + e.count + '×</span>'
        + (owner ? '<span class="intel-badge" title="the file that owns the route">' + esc(owner.replace(/^relay\//, '')) + '</span>' : '')
        + ver
        + '<span class="intel-num">' + fmtAge(e.last_at) + '</span>'
        + '</div>';
    }).join('');

    var unresolved = errs.filter(function (e) { return !(e.files && e.files.length); }).length;
    if (unresolved) {
      html += '<div class="intel-empty" style="margin-top:4px;">' + unresolved + ' of these have no watched file owning the route.</div>';
    }
    setHtml('intel-errors', html);
  }

  function renderFiles(d) {
    var host = el('intel-files');
    if (!host) return;
    var files = d.infra || [];
    if (!files.length) { setHtml('intel-files', '<div class="intel-empty">No key files tracked.</div>'); return; }
    var html = files.map(function (f) {
      if (!f.exists) {
        return '<div class="file-row"><span class="path" style="color:#E4695A;">' + esc(f.path) + '</span><span class="ver">missing</span>'
          + '<span class="detail">the file this project depends on is not on disk</span></div>';
      }
      var churn = f.git && f.git.week_commits ? '<span class="churn">' + f.git.week_commits + ' commit' + (f.git.week_commits === 1 ? '' : 's') + ' this week</span>' : '';
      return '<div class="file-row">'
        + '<span class="path" title="' + esc(f.path) + '">' + esc(f.label) + '</span>'
        + '<span class="ver">' + esc(f.version || '—') + '</span>'
        + '<span class="detail">'
        + '<span>' + (f.lines != null ? f.lines.toLocaleString() : '—') + ' lines</span>'
        + '<span>' + fmtBytes(f.bytes) + '</span>'
        + '<span>' + f.function_count + ' fn · ' + f.route_count + ' routes</span>'
        + '<span>' + fmtAge(f.mtime) + '</span>'
        + (f.git ? '<span title="' + esc(f.git.subject || '') + '">git ' + esc(f.git.short) + '</span>' : '')
        + churn
        + '</span></div>';
    }).join('');
    setHtml('intel-files', html);
  }

  function renderShip(d) {
    var host = el('intel-ship');
    if (!host) return;
    var ship = d.ship;
    if (!ship) { setHtml('intel-ship', '<div class="intel-empty">Ship logs unavailable.</div>'); return; }
    var html = '<div class="intel-kv" style="margin-bottom:4px;">'
      + '<span>files <b>' + ship.file_count + '</b></span>'
      + '<span>live <b style="color:#8FC97A;">' + ship.live_count + '</b></span>'
      + '<span>error lines <b style="color:' + (ship.error_line_count ? '#E4695A' : '#8FC97A') + ';">' + ship.error_line_count + '</b></span>'
      + '</div>';

    // Every log file on disk, with the newest first. Clicking one tails it.
    var files = (ship.files || []).slice(0, 14);
    if (files.length) {
      html += '<div style="display:flex;flex-wrap:wrap;gap:3px;margin:4px 0;">';
      files.forEach(function (f) {
        html += '<button class="intel-filebtn" data-file="' + esc(f.name) + '" title="' + esc(f.name) + ' · ' + fmtBytes(f.bytes) + ' · ' + fmtAge(f.mtime) + '"'
          + ' onclick="tailShipLog(this)">' + esc(f.name.replace(/\.log$|\.err$/, '')) + '</button>';
      });
      html += '</div>';
    }

    var errs = (ship.error_lines || []).slice(0, 6);
    if (errs.length) {
      html += '<div style="margin-top:4px;padding-top:4px;border-top:1px solid var(--border);">'
        + '<div class="intel-empty" style="padding:2px 0;">recent error lines</div>';
      errs.forEach(function (e) {
        html += '<div class="intel-row" title="' + esc(e.line) + '">'
          + '<span class="intel-badge">' + esc(e.file.slice(0, 18)) + '</span>'
          + '<span class="grow" style="color:#E4695A;">' + esc(e.line.slice(0, 80)) + '</span>'
          + '</div>';
      });
      html += '</div>';
    }
    html += '<div id="intel-ship-tail"></div>';
    setHtml('intel-ship', html);
  }

  // Tail one log file. The files under logs/ are written by processes with
  // no database connection, so this is the only way to read what they say.
  window.tailShipLog = function (btn) {
    var host = el('intel-ship-tail');
    if (!host || !btn) return;
    var name = btn.getAttribute('data-file') || (btn.textContent || '').trim();
    var buttons = document.querySelectorAll('#intel-ship .intel-filebtn');
    for (var i = 0; i < buttons.length; i++) buttons[i].classList.remove('on');
    btn.classList.add('on');
    host.innerHTML = '<div class="intel-empty">reading ' + esc(name) + '…</div>';
    window.apiFetch('/api/ship-logs?file=' + encodeURIComponent(name) + '&lines=40')
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var tail = (data.tails && data.tails[0] && data.tails[0].lines) || [];
        if (!tail.length) { host.innerHTML = '<div class="intel-empty">no readable lines in ' + esc(name) + '</div>'; return; }
        var pre = document.createElement('div');
        pre.className = 'intel-tail';
        pre.textContent = tail.join('\n');
        host.innerHTML = '<div class="intel-empty" style="padding:2px 0;">tail of ' + esc(name) + '</div>';
        host.appendChild(pre);
      })
      .catch(function () { host.innerHTML = '<div class="intel-empty">could not read ' + esc(name) + '</div>'; });
  };

  function renderCoverage(d) {
    var host = el('intel-coverage');
    if (!host) return;
    var cov = d.coverage || [];
    if (!cov.length) { setHtml('intel-coverage', '<div class="intel-empty">No coverage data.</div>'); return; }
    var max = cov[0].rows || 1;
    var html = cov.map(function (c, i) {
      var pct = (c.rows / max) * 100;
      var color = c.in_feed ? '#C9A227' : '#63C7D4';
      return '<div class="intel-bar-row">'
        + '<span class="intel-name" title="' + esc(c.table) + '">' + esc(c.label) + (c.in_feed ? ' <span class="intel-badge">in feed</span>' : '') + '</span>'
        + '<span class="intel-num">' + c.rows.toLocaleString() + ' · ' + fmtAge(c.last_at) + '</span>'
        + '<span class="intel-bar-track"><span class="intel-bar-fill" style="background:' + color + ';--w:' + pct.toFixed(1) + '%;--i:' + i + ';"></span></span>'
        + '</div>';
    }).join('');
    var outside = cov.filter(function (c) { return !c.in_feed; }).length;
    html += '<div class="intel-empty" style="margin-top:4px;">' + outside + ' source' + (outside === 1 ? '' : 's') + ' hold rows the Activity Log does not show.</div>';
    setHtml('intel-coverage', html);
  }

  function renderSlow(d) {
    var host = el('intel-slow');
    if (!host) return;
    var slow = d.slowest || [];
    if (!slow.length) { setHtml('intel-slow', '<div class="intel-empty">Nothing slow enough to report.</div>'); return; }
    var max = slow[0].avg_ms || 1;
    var html = slow.map(function (s, i) {
      var pct = (s.avg_ms / max) * 100;
      return '<div class="intel-bar-row">'
        + '<span class="intel-name" title="' + esc(s.path) + '">' + esc(s.path) + '</span>'
        + '<span class="intel-num">avg ' + fmtMs(s.avg_ms) + ' · max ' + fmtMs(s.max_ms) + ' · ' + s.calls + ' calls</span>'
        + '<span class="intel-bar-track"><span class="intel-bar-fill" style="background:#DC8A1E;--w:' + pct.toFixed(1) + '%;--i:' + i + ';"></span></span>'
        + '</div>';
    }).join('');
    setHtml('intel-slow', html);
  }

  function renderSources(d) {
    var host = el('intel-sources');
    if (!host) return;
    var srcs = d.unknown_sources || [];
    if (!srcs.length) { setHtml('intel-sources', '<div class="intel-empty">Every row had a named agent — no unattributed traffic.</div>'); return; }
    var max = srcs[0].calls || 1;
    var html = srcs.map(function (s, i) {
      var pct = (s.calls / max) * 100;
      return '<div class="intel-bar-row" title="' + esc((s.paths || []).join(', ')) + '">'
        + '<span class="intel-name">' + esc(s.source) + '</span>'
        + '<span class="intel-num">' + s.calls.toLocaleString() + ' calls' + (s.failures ? ' · <span style="color:#E4695A;">' + s.failures + ' fail</span>' : '') + '</span>'
        + '<span class="intel-bar-track"><span class="intel-bar-fill" style="background:' + (s.failures ? '#E4695A' : '#63C7D4') + ';--w:' + pct.toFixed(1) + '%;--i:' + i + ';"></span></span>'
        + '</div>';
    }).join('');
    html += '<div class="intel-empty" style="margin-top:4px;">These callers send no agent id. They are clients, not agents — naming them as agents would be a guess.</div>';
    setHtml('intel-sources', html);
  }
})();

// ═══════════════════════════════════════════════════════════════════════════
// HARNESS FLEET + OPENFILM PROJECTS
// The OpenHands control-plane view. Two tiles in the Suite section, and one
// full-screen overlay (#harness-overlay) modelled on the Activity
// Intelligence overlay.
//
// Every number on these surfaces is a live read, not a stored verdict:
// /api/harnesses/board returns the registry with health re-checked by the
// relay every 60 seconds, plus the active-task load each runtime carries.
// ═══════════════════════════════════════════════════════════════════════════
(function () {
  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtBytes(n) {
    if (n == null) return '';
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(0) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }
  function fmtAgo(ts) {
    if (!ts) return 'never';
    var ms = Date.now() - new Date(ts).getTime();
    if (ms < 60000) return Math.round(ms / 1000) + 's ago';
    if (ms < 3600000) return Math.round(ms / 60000) + 'm ago';
    if (ms < 86400000) return Math.round(ms / 3600000) + 'h ago';
    return Math.round(ms / 86400000) + 'd ago';
  }
  function statusClass(s) {
    var allowed = ['healthy', 'degraded', 'down', 'not-installed', 'unknown'];
    return allowed.indexOf(s) >= 0 ? s : 'unknown';
  }

  // ── Compact fleet list (the tile) ───────────────────────────────────────
  var lastBoard = null;

  window.loadHarnessFleet = function () {
    apiFetch('/api/harnesses/board')
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || d.error) throw new Error((d && d.error) || 'empty response');
        lastBoard = d;
        renderFleetList(d);
      })
      .catch(function (err) {
        var host = el('harness-fleet-list');
        if (host) host.innerHTML = '<div class="stat"><span class="label" style="color:#E4695A;">Fleet read failed: ' + esc(err && err.message) + '</span></div>';
        console.warn('[harness-fleet] load failed:', err && err.message);
      });
  };

  function renderFleetList(d) {
    var listEl = el('harness-fleet-list');
    var sumEl = el('harness-fleet-summary');
    if (!listEl || !sumEl) return;
    var s = d.summary || {};
    sumEl.textContent = 'installed ' + (s.installed || 0) + '/' + (s.total || 0)
      + ' · healthy ' + (s.healthy || 0)
      + (s.degraded ? ' · degraded ' + s.degraded : '')
      + (s.down ? ' · down ' + s.down : '')
      + (s['not-installed'] ? ' · not-installed ' + s['not-installed'] : '');
    var html = (d.harnesses || []).map(function (h) {
      var caps = (h.capabilities || []).slice(0, 3).map(function (c) {
        return '<span style="border:1px solid var(--border);border-radius:3px;padding:0 3px;font-size:0.48rem;color:var(--text-dim);">' + esc(c) + '</span>';
      }).join(' ');
      var errLine = '';
      if (h.status === 'down' || h.status === 'degraded') {
        errLine = '<div style="color:#E4695A;font-size:0.52rem;">' + esc((h.error || 'unreachable') + '').slice(0, 90) + '</div>';
      } else if (h.status === 'not-installed') {
        errLine = '<div style="color:var(--text-dim);font-size:0.52rem;">' + esc((h.installHint || 'not installed') + '').slice(0, 90) + '</div>';
      }
      var open = h.ui
        ? ' <button class="hf-open" data-ui="' + esc(h.ui) + '" title="Open this runtime\'s UI" style="background:none;border:1px solid var(--border);color:#4ade80;border-radius:4px;padding:0 5px;font-size:0.5rem;cursor:pointer;">UI ↗</button>'
        : '';
      return '<div style="display:flex;align-items:flex-start;gap:7px;padding:5px 6px;background:#0a0a14;border:1px solid var(--border);border-radius:6px;">'
        + '<span class="harness-status-dot harness-status-' + statusClass(h.status) + '" title="' + esc(h.status) + '" style="margin-top:2px;"></span>'
        + '<span style="min-width:82px;"><b style="font-size:0.62rem;color:var(--text-primary);display:block;">' + esc(h.name) + '</b>'
        + '<span style="font-size:0.5rem;color:var(--text-dim);">' + esc(h.type) + ' · ' + esc(h.mode || '?') + '</span>'
        + '</span>'
        + '<span style="flex:1;min-width:0;">' + caps + errLine + '</span>'
        + '<span style="font-size:0.5rem;color:var(--text-dim);white-space:nowrap;margin-top:1px;">load ' + (h.load || 0) + '</span>'
        + open
        + '</div>';
    }).join('');
    listEl.innerHTML = html;
    listEl.querySelectorAll('.hf-open').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openBrowserPane(btn.getAttribute('data-ui'), 'harness');
      });
    });
  }

  // ── Full board (the overlay) ───────────────────────────────────────────
  window.openHarnessBoard = function () {
    var overlay = el('harness-overlay');
    if (!overlay) return;
    overlay.classList.add('open');
    document.body.style.overflow = 'hidden';
    refreshHarnessBoard(true);
  };
  window.closeHarnessBoard = function () {
    var overlay = el('harness-overlay');
    if (!overlay) return;
    overlay.classList.remove('open');
    document.body.style.overflow = '';
  };
  window.refreshHarnessBoard = function () {
    apiFetch('/api/harnesses/board')
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || d.error) throw new Error((d && d.error) || 'empty response');
        lastBoard = d;
        renderBoard(d);
      })
      .catch(function (err) {
        var host = el('harness-grid');
        if (host) host.innerHTML = '<div class="intel-card"><div class="intel-empty" style="color:#E4695A;">Board failed: ' + esc(err && err.message) + '</div></div>';
      });
  };

  function renderBoard(d) {
    var gen = el('harness-generated');
    if (gen) gen.textContent = 're-checked by the relay every 60s · generated ' + new Date(d.generatedAt).toLocaleTimeString();

    var s = d.summary || {};
    var sum = el('harness-summary');
    if (sum) {
      sum.innerHTML = [
        ['healthy', s.healthy],
        ['degraded', s.degraded],
        ['down', s.down],
        ['not-installed', s['not-installed']],
        ['unknown', s.unknown],
      ].filter(function (p) { return (p[1] || 0) > 0 || p[0] === 'healthy'; })
       .map(function (p) {
          return '<span><span class="harness-status-dot harness-status-' + p[0] + '"></span>' + p[0] + ' <b>' + p[1] + '</b></span>';
        }).join('')
        + '<span style="color:var(--text-dim);">total ' + (s.total || 0) + ' · installed ' + (s.installed || 0) + '</span>';
    }

    var gridEl = el('harness-grid');
    if (!gridEl) return;
    gridEl.innerHTML = (d.harnesses || []).map(function (h) {
      var dot = '<span class="harness-status-dot harness-status-' + statusClass(h.status) + '"></span>';
      var caps = (h.capabilities || []).map(function (c) {
        return '<span style="border:1px solid var(--border);border-radius:3px;padding:1px 5px;font-size:0.52rem;color:var(--text-dim);">' + esc(c) + '</span>';
      }).join(' ');
      var errLine = h.error
        ? '<div style="color:#E4695A;font-size:0.58rem;margin-top:4px;word-break:break-word;">' + esc(String(h.error).slice(0, 180)) + '</div>'
        : '';
      var open = h.ui
        ? '<button class="intel-btn hb-open" data-ui="' + esc(h.ui) + '" style="margin-top:6px;">open UI ↗</button>'
        : '';
      return '<div class="intel-card">'
        + '<h4>' + dot + esc(h.name) + ' <span class="hint">' + esc(h.type) + '</span></h4>'
        + '<div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:6px;">' + caps + '</div>'
        + '<div style="font-family:\'Space Mono\',monospace;font-size:0.58rem;color:var(--text-dim);line-height:1.6;">'
        + 'endpoint: ' + esc(h.endpoint || '—') + '<br>'
        + 'mode: ' + esc(h.mode || '?') + ' · load: ' + (h.load || 0) + ' · supervised: ' + (h.supervised ? 'yes' : 'no') + '<br>'
        + 'last check: ' + esc(h.lastCheck ? fmtAgo(h.lastCheck) : 'never')
        + '</div>'
        + errLine
        + open
        + '</div>';
    }).join('');
    gridEl.querySelectorAll('.hb-open').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openBrowserPane(btn.getAttribute('data-ui'), 'harness');
      });
    });
  }

  // ── Routing test ───────────────────────────────────────────────────────
  window.routeHarness = function () {
    var input = el('harness-route-input');
    var out = el('harness-route-result');
    if (!input || !out) return;
    var cap = input.value.trim();
    if (!cap) { out.textContent = 'enter a capability'; return; }
    out.textContent = 'asking the registry…';
    apiFetch('/api/harnesses/find-best', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: cap, capabilities: [cap] }),
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (d && d.harness) {
        out.textContent = '→ ' + d.harness.name + ' (' + d.harness.id + ') · ' + d.harness.status;
        out.style.color = '#4ade80';
      } else {
        out.textContent = 'no healthy harness matches "' + cap + '"';
        out.style.color = '#E4695A';
      }
    }).catch(function (err) {
      out.textContent = 'routing failed: ' + (err && err.message);
      out.style.color = '#E4695A';
    });
  };

  // ── OpenFilm projects ──────────────────────────────────────────────────
  window.loadOpenfilmProjects = function () {
    apiFetch('/api/openfilm/projects')
      .then(function (r) { return r.json(); })
      .then(function (d) {
        var host = el('openfilm-projects');
        if (!host) return;
        var projects = (d && d.projects) || [];
        if (!projects.length) { host.innerHTML = '<div class="stat"><span class="label">No OpenFilm projects found.</span></div>'; return; }
        host.innerHTML = projects.map(function (p) {
          var meta = [
            p.scenes + ' scene' + (p.scenes === 1 ? '' : 's'),
            (Math.round(p.duration || 0)) + 's',
            p.voiceover ? 'voiceover' : null,
            p.mp4 ? p.mp4.name + ' · ' + fmtBytes(p.mp4.bytes) : 'not rendered',
            'modified ' + fmtAgo(p.updatedAt),
          ].filter(Boolean).join(' · ');
          return '<div style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:#0a0a14;border:1px solid var(--border);border-radius:6px;">'
            + '<span style="font-size:1rem;">🎬</span>'
            + '<span style="flex:1;min-width:0;"><b style="font-size:0.68rem;color:var(--text-primary);display:block;">' + esc(p.name) + '</b>'
            + '<span style="font-size:0.52rem;color:var(--text-dim);">' + esc(meta) + '</span></span>'
            + '<button class="of-open" data-project="' + esc(p.name) + '" style="background:#f472b6;color:#0D0F0C;border:0;border-radius:5px;padding:4px 10px;font-size:0.6rem;font-weight:600;cursor:pointer;white-space:nowrap;">Open ↗</button>'
            + '</div>';
        }).join('');
        host.querySelectorAll('.of-open').forEach(function (btn) {
          btn.addEventListener('click', function () { openOpenFilmInStudio(btn.getAttribute('data-project'), btn); });
        });
      })
      .catch(function (err) {
        var host = el('openfilm-projects');
        if (host) host.innerHTML = '<div class="stat"><span class="label" style="color:#E4695A;">Could not read projects: ' + esc(err && err.message) + '</span></div>';
        console.warn('[openfilm-projects] load failed:', err && err.message);
      });
  };

  // Opening a film needs the Studio's cookie key, which only `openfilm open`
  // prints. Ask the relay to run it; the output contains the keyed URL.
  window.openOpenFilmInStudio = function (project, btn) {
    if (btn) { btn.textContent = 'opening…'; btn.disabled = true; }
    apiFetch('/tools/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'openfilm', args: { action: 'open', project: project } }),
    }).then(function (r) { return r.json(); }).then(function (d) {
      var output = (d && d.output) || '';
      var m = output.match(/https?:\/\/[^\s]+key=[^\s]+/);
      if (m) {
        openBrowserPane(m[0], project);
      } else {
        throw new Error('no studio URL in the openfilm output');
      }
    }).catch(function (err) {
      var host = el('openfilm-projects');
      if (host) host.insertAdjacentHTML('beforeend', '<div class="stat"><span class="label" style="color:#E4695A;">Open failed for ' + esc(project) + ': ' + esc(err && err.message) + '</span></div>');
    }).finally ? null : null;
    if (btn) {
      setTimeout(function () { btn.textContent = 'Open ↗'; btn.disabled = false; }, 4000);
    }
  };

  function init() {
    var t = el('harness-fleet-list');
    var p = el('openfilm-projects');
    if (t) loadHarnessFleet();
    if (p) loadOpenfilmProjects();
    setInterval(loadHarnessFleet, 60000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
