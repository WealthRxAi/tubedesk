/* Agent desks: every agent TubeDesk runs, grouped by desk; the approval queue (nothing goes live without your yes);
   the sponsor desk (brands found in competitors' descriptions → contact → pitch → deal → invoice); and the knowledge
   base every agent reads first. */
(() => {
  const { view, api, h, raw, fmt, empty, stat, toast, err, busy, state } = TD;
  const TABS = [['map', 'Agent map'], ['approvals', 'Waits for you'], ['sponsors', 'Sponsors'], ['knowledge', 'Knowledge']];
  const KIND_LABEL = { voice: 'Voice', audience: 'Audience', brand_look: 'Brand look', sponsor_rules: 'Sponsor rules', notes: 'Notes' };
  const owned = () => (state.channels || []).filter(c => c.kind === 'owned');

  view('/desks', async main => {
    const tab = (location.hash.match(/^#\/desks\/([a-z]+)/) || [])[1] || 'map';
    main.innerHTML = h`<div class="page-head"><div><h1>Agent desks</h1><div class="sub">Every agent working your channels, what each one needs, and the things that wait for your yes.</div></div></div>
      <div class="tabs">${TABS.map(([k, l]) => h`<a href="#/desks/${k}" class="${tab === k ? 'active' : ''}">${l}</a>`).join('')}</div><div id="body"><div class="loading"><span class="spinner"></span></div></div>`;
    const body = main.querySelector('#body');
    try { await ({ map, approvals, sponsors, knowledge }[tab] || map)(body); } catch (e) { body.innerHTML = h`<div class="note bad">${e.message}</div>`; }
  });

  // ---------------- agent map ----------------
  async function map(body) {
    const m = await api('/agents/map');
    const y = m.yesterday;
    const missingText = { ai: 'AI provider', google: 'Google sign-in', competitors: 'competitors', instagram: 'Instagram', phone: 'phone alerts', mail: 'Mail on this Mac' };
    body.innerHTML = h`<div class="grid g4" style="margin-bottom:14px">${raw(stat('Agents', m.total))}${raw(stat('Ready', m.ready))}${raw(stat('Waiting for your yes', m.pendingApprovals))}${raw(stat('Reels made (24 h)', y.reelsMade))}</div>
      ${!m.readiness.phone ? h`<div class="note warn" style="margin-bottom:14px"><b>Approvals need a phone channel.</b> Add your iMessage number or an ntfy topic in Virality radar → Autopilot → Phone alerts, so pitches and final cuts reach you.</div>` : ''}
      <div class="desk-grid">${m.desks.map(d => h`<div class="card desk" style="--desk:${d.color}"><h2><span><i class="dot"></i>${d.name}</span><span class="badge">${d.agents.length} agents</span></h2><div class="mini" style="margin-bottom:8px">${d.blurb}</div>
        ${d.agents.map(a => h`<div class="agent ${a.ready ? '' : 'off'}" title="${a.does}"><span class="nm">${a.name}${a.gate ? h` <span class="badge warn">your yes</span>` : ''}</span><span class="mini">${a.last24h ? `${a.last24h} today · ` : ''}${a.ready ? a.runs : 'needs ' + a.missing.map(x => missingText[x] || x).join(', ')}</span></div>`).join('')}
      </div>`).join('')}</div>
      <div class="card" style="margin-top:14px"><h2>Waits for you</h2><div class="grid g4">${m.gates.map(g => h`<div class="card tight"><b>${g.name}</b><div class="mini">${g.detail}</div><span class="badge ${g.ready ? 'ok' : 'warn'}">${g.via === 'you' ? 'you' : g.ready ? 'on your phone' : 'phone not set up'}</span></div>`).join('')}</div></div>
      <div class="src">Each agent has a workflow file in the TubeDesk folder (agents/&lt;desk&gt;/&lt;agent&gt;.md). Any AI connected to TubeDesk can call agent_map for this same list.</div>`;
  }

  // ---------------- approvals ----------------
  async function approvals(body) {
    const r = await api('/approvals');
    const pend = r.items.filter(a => a.status === 'pending'), rest = r.items.filter(a => a.status !== 'pending');
    const card = a => h`<div class="card" data-id="${a.id}" style="margin-bottom:10px"><h2 style="margin:0 0 4px">${a.title}<span class="badge ${a.status === 'pending' ? 'warn' : a.status === 'done' ? 'ok' : a.status === 'failed' ? 'bad' : ''}">${a.status}</span></h2>
      <div class="mini">${a.requestedBy || 'TubeDesk'} · ${String(a.createdAt).slice(0, 16)}${a.decidedVia ? ` · decided on ${a.decidedVia}` : ''}</div>
      ${a.preview && a.status === 'pending' ? h`<video src="/api/approvals/${a.id}/preview" controls preload="metadata" style="max-width:360px;max-height:420px;border-radius:10px;margin-top:8px;background:#000"></video>` : ''}
      <pre class="pre" style="white-space:pre-wrap;margin:8px 0">${a.summary || ''}</pre>
      ${a.error ? h`<div class="note bad">${a.error}</div>` : ''}
      ${a.status === 'pending' ? h`<button class="sm" data-act="approve">Approve</button> <button class="sm ghost" data-act="deny">Deny</button>` : ''}</div>`;
    body.innerHTML = h`<div class="grid g4" style="margin-bottom:14px">${raw(stat('Pending', r.counts.pending))}${raw(stat('Done', r.counts.done))}${raw(stat('Denied', r.counts.denied))}${raw(stat('Failed', r.counts.failed))}</div>
      ${pend.length ? pend.map(card).join('') : empty('Nothing is waiting for you.')}
      ${rest.length ? h`<h3 style="margin-top:18px">Recent</h3>${rest.slice(0, 20).map(card).join('')}` : ''}`;
    body.querySelectorAll('[data-act]').forEach(b => b.onclick = async e => {
      const id = e.target.closest('[data-id]').dataset.id, act = e.target.dataset.act;
      busy(e.target, true);
      try { const x = await api(`/approvals/${id}/${act}`, { method: 'POST' }); toast(x.status === 'done' ? 'Approved — done' : x.status === 'failed' ? 'Approved, but it failed: ' + x.error : x.status, x.status === 'failed' ? 'err' : 'ok'); approvals(body); }
      catch (x2) { err(x2); busy(e.target, false); }
    });
  }

  // ---------------- sponsors ----------------
  async function sponsors(body) {
    const r = await api('/sponsors');
    const s = r.summary, chans = owned();
    const chName = id => chans.find(c => c.id === id)?.title || id;
    body.innerHTML = h`<div class="grid g4" style="margin-bottom:14px">${raw(stat('Brands found', s.brands))}${raw(stat('With a contact', s.withContact))}${raw(stat('Pitches sent', s.pitchesSent))}${raw(stat('Deals', s.deals))}</div>
      <div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap"><button id="find" class="sm">Scan competitors for sponsors</button><button id="run" class="sm ghost">Run the full sponsor desk now</button></div>
      <div class="card"><h2>Brands paying channels like yours</h2>${r.brands.length ? h`<table class="tbl"><thead><tr><th>Brand</th><th>Fit</th><th>Seen on</th><th>Evidence</th><th>Contact</th><th>Status</th><th></th></tr></thead><tbody>
        ${r.brands.map(b => h`<tr data-id="${b.id}"><td><b>${b.name}</b><div class="mini">${b.domain}</div></td><td><span class="badge x">${b.fit}</span></td><td class="mini">${b.channels.join(', ')}<br>${b.mentions} mention${b.mentions === 1 ? '' : 's'} · last ${b.lastSeen || '—'}</td><td class="mini" style="max-width:320px">${b.evidence[0]?.line || ''}</td>
          <td class="mini">${b.contactEmail || h`<button class="sm ghost" data-act="contact">Find</button>`}</td><td><span class="badge">${b.status}</span></td>
          <td>${b.contactEmail && b.status === 'found' ? h`<select data-ch>${(b.ownedChannels.length ? b.ownedChannels : chans.map(c => c.id)).map(id => h`<option value="${id}">${chName(id)}</option>`).join('')}</select> <button class="sm" data-act="pitch">Draft pitch</button>` : ''}</td></tr>`).join('')}</tbody></table>` : empty('No brands yet. Track a few competitors, then scan.')}</div>
      <div class="card" style="margin-top:14px"><h2>Deals</h2>${r.deals.length ? h`<table class="tbl"><thead><tr><th>Brand</th><th>Deliverables</th><th>Amount</th><th>Status</th><th>Due</th><th></th></tr></thead><tbody>${r.deals.map(d => h`<tr data-deal="${d.id}"><td>${d.brand_name}</td><td class="mini">${d.deliverables || ''}</td><td>${d.amount ? `${d.currency} ${fmt(d.amount)}` : '—'}</td><td><span class="badge ${d.status === 'paid' ? 'ok' : d.overdueDays ? 'bad' : ''}">${d.status}${d.overdueDays ? ` · ${d.overdueDays} d overdue` : ''}</span></td><td class="mini">${d.due_at || ''}</td>
        <td>${d.status === 'agreed' ? h`<button class="sm ghost" data-deal-act="invoiced">Mark invoiced</button>` : d.status === 'invoiced' ? h`<button class="sm ghost" data-deal-act="paid">Mark paid</button>` : ''}</td></tr>`).join('')}</tbody></table>` : h`<div class="mini">No deals yet.</div>`}
        <form id="deal" class="row" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px"><input name="brandName" placeholder="Brand" required><input name="deliverables" placeholder="Deliverables (e.g. 60s mention)"><input name="amount" type="number" step="0.01" placeholder="Amount"><input name="contactEmail" type="email" placeholder="Billing email"><select name="channel">${chans.map(c => h`<option value="${c.id}">${c.title}</option>`).join('')}</select><button class="sm">Add deal</button></form></div>
      <div class="card" style="margin-top:14px"><h2>Pitches</h2>${r.pitches.length ? r.pitches.map(p => h`<div class="kv"><b>${p.brand} → ${chName(p.channel_id)}</b><span><span class="badge ${p.status === 'sent' ? 'ok' : p.status === 'failed' ? 'bad' : 'warn'}">${p.status.replace('_', ' ')}</span> ${p.subject} <span class="mini">${p.to_email} · ${String(p.created_at).slice(0, 10)}</span></span></div>`).join('') : h`<div class="mini">Pitches the desk drafts show here; each waits for your yes before it sends.</div>`}</div>`;
    body.querySelector('#find').onclick = async e => { busy(e.target, true); try { const x = await api('/sponsors/find', { method: 'POST' }); toast(`${x.brands} brands in ${x.scanned} competitor uploads`, 'ok'); sponsors(body); } catch (x2) { err(x2); busy(e.target, false); } };
    body.querySelector('#run').onclick = async e => { busy(e.target, true); try { const x = await api('/sponsors/run', { method: 'POST' }); toast(`${x.drafted.length} pitch${x.drafted.length === 1 ? '' : 'es'} drafted${x.skipped.length ? `, ${x.skipped.length} skipped` : ''}`, 'ok'); sponsors(body); } catch (x2) { err(x2); busy(e.target, false); } };
    body.querySelectorAll('[data-act]').forEach(b => b.onclick = async e => {
      const tr = e.target.closest('tr'), id = tr.dataset.id;
      busy(e.target, true);
      try {
        if (e.target.dataset.act === 'contact') { const x = await api(`/sponsors/brands/${id}/contact`, { method: 'POST', body: { force: true } }); toast(x.email ? `Found ${x.email}` : 'No address on their site — add one by hand in the brand notes', x.email ? 'ok' : ''); }
        else { const x = await api(`/sponsors/brands/${id}/pitch`, { method: 'POST', body: { channel: tr.querySelector('[data-ch]').value } }); toast(x.sent ? 'Pitch sent' : 'Pitch drafted — waiting for your yes', 'ok'); }
        sponsors(body);
      } catch (x2) { err(x2); busy(e.target, false); }
    });
    body.querySelectorAll('[data-deal-act]').forEach(b => b.onclick = async e => { busy(e.target, true); try { await api(`/sponsors/deals/${e.target.closest('tr').dataset.deal}`, { method: 'PATCH', body: { status: e.target.dataset.dealAct } }); sponsors(body); } catch (x2) { err(x2); busy(e.target, false); } });
    body.querySelector('#deal').onsubmit = async e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); try { await api('/sponsors/deals', { method: 'POST', body: { ...f, amount: f.amount ? Number(f.amount) : null, contactEmail: f.contactEmail || null } }); toast('Deal added', 'ok'); sponsors(body); } catch (x2) { err(x2); } };
  }

  // ---------------- knowledge ----------------
  async function knowledge(body) {
    const chans = owned();
    const sel = (location.hash.match(/[?&]channel=([^&]+)/) || [])[1] || chans[0]?.id || 'all';
    const k = await api(`/knowledge?channel=${encodeURIComponent(sel)}`);
    const all = sel === 'all';
    body.innerHTML = h`<div style="display:flex;gap:8px;align-items:center;margin-bottom:12px"><select id="ch"><option value="all" ${all ? 'selected' : ''}>All brands</option>${chans.map(c => h`<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${c.title}</option>`).join('')}</select><button id="learn" class="sm ghost" ${all ? 'disabled' : ''}>Draft the voice from my uploads</button></div>
      <div class="note" style="margin-bottom:12px">Every agent reads this before it writes for ${all ? 'any brand' : 'this channel'}: titles, scripts, ideas, replies and sponsor pitches. A channel's own entry wins over the all-brands one.</div>
      ${['voice', 'audience', 'brand_look', 'sponsor_rules', 'notes'].map(kind => { const e = k.entries[kind]; return h`<div class="card tight" style="margin-bottom:10px"><b>${KIND_LABEL[kind]}</b> ${e ? h`<span class="mini">${e.scope}${e.source === 'auto' ? ' · drafted by the voice learner' : ''} · ${String(e.updatedAt).slice(0, 10)}</span>` : ''}
        <textarea data-kind="${kind}" rows="${kind === 'voice' ? 6 : 3}" style="width:100%;margin-top:6px" placeholder="${kind === 'sponsor_rules' ? 'e.g. No crypto, gambling or VPNs. Minimum $500 per integration. Only products I would use myself.' : ''}">${e && (e.scope === 'channel' || all) ? e.body : ''}</textarea>
        ${e && e.scope === 'all brands' && !all ? h`<div class="mini">Using the all-brands entry: ${e.body.slice(0, 160)}${e.body.length > 160 ? '…' : ''}</div>` : ''}</div>`; }).join('')}
      <button id="save" class="sm">Save</button>
      ${k.bestTitles?.length ? h`<div class="card" style="margin-top:14px"><h2>Best titles so far <span class="mini">(kept live from your own breakouts)</span></h2>${k.bestTitles.map(t => h`<div class="kv"><b>${t.x}×</b><span>${t.title} <span class="mini">${t.format} · ${fmt(t.views)} views</span></span></div>`).join('')}</div>` : ''}`;
    body.querySelector('#ch').onchange = e => { location.hash = `#/desks/knowledge?channel=${encodeURIComponent(e.target.value)}`; };
    body.querySelector('#save').onclick = async e => {
      busy(e.target, true);
      try { for (const ta of body.querySelectorAll('textarea[data-kind]')) { const prev = k.entries[ta.dataset.kind]; const mine = prev && (prev.scope === 'channel' || all) ? prev.body : ''; if (ta.value.trim() !== mine.trim()) await api('/knowledge', { method: 'PUT', body: { channel: sel, kind: ta.dataset.kind, body: ta.value } }); } toast('Saved', 'ok'); knowledge(body); }
      catch (x2) { err(x2); busy(e.target, false); }
    };
    body.querySelector('#learn').onclick = async e => { busy(e.target, true); try { const [x] = await api('/knowledge/learn-voice', { method: 'POST', body: { channel: sel, force: true } }); toast(x.error || x.skipped || 'Voice drafted', x.error ? 'err' : 'ok'); knowledge(body); } catch (x2) { err(x2); busy(e.target, false); } };
  }
})();
