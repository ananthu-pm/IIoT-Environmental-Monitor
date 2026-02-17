// ═══════════════════════════════════════════════════════════════════
//  IIoT Environmental Monitoring Dashboard — Application Logic
// ═══════════════════════════════════════════════════════════════════

const TOTAL_ROOMS = 20, HISTORY_LENGTH = 25, UPDATE_INTERVAL = 5000;
const TEMP_ALERT = 30, HUM_ALERT = 60;
let currentView = 'home'; // 'home' | 'stat' | 'room'
let currentStatType = null; // 'temp' | 'hum' | 'online' | 'alerts'
let currentRoomId = null;

// ─── STATE ────────────────────────────────────────────────────────
const rooms = Array.from({ length: TOTAL_ROOMS }, (_, i) => {
    const r = {
        id: i + 1, name: `Room ${i + 1}`, temp: 22 + Math.random() * 6, hum: 40 + Math.random() * 15,
        status: 'online', tempHistory: [], humHistory: [], lastUpdate: new Date()
    };
    for (let j = 0; j < HISTORY_LENGTH; j++) {
        r.tempHistory.push(22 + Math.random() * 6);
        r.humHistory.push(40 + Math.random() * 15);
    }
    // Extended history — generate realistic multi-range data
    r.extTempHistory = []; r.extHumHistory = [];
    const now = Date.now();
    const isHot = r.id % 7 === 0, isHumid = r.id % 5 === 0;
    const baseTmp = isHot ? 29 : 24, baseHum = isHumid ? 58 : 45;
    // Generate ~3 years of hourly data with realistic patterns
    const totalHours = 3 * 365 * 24; // ~26280 points
    let tVal = baseTmp, hVal = baseHum;
    for (let h = 0; h < totalHours; h++) {
        // Daily cycle (sinusoidal), seasonal cycle, random spikes
        const daily = Math.sin((h % 24) / 24 * Math.PI * 2 - Math.PI / 2) * 3;
        const seasonal = Math.sin(h / (365 * 24) * Math.PI * 2) * 4;
        const spike = Math.random() < 0.005 ? (Math.random() - 0.5) * 10 : 0;
        const noise = (Math.random() - 0.5) * 1.5;
        tVal = baseTmp + daily + seasonal + spike + noise;
        tVal = Math.max(16, Math.min(40, tVal));
        const hDaily = Math.sin((h % 24) / 24 * Math.PI * 2 + Math.PI / 3) * 5;
        const hSeasonal = Math.sin(h / (365 * 24) * Math.PI * 2 + Math.PI) * 6;
        const hNoise = (Math.random() - 0.5) * 3;
        const hSpike = Math.random() < 0.005 ? (Math.random() - 0.5) * 15 : 0;
        hVal = baseHum + hDaily + hSeasonal + hSpike + hNoise;
        hVal = Math.max(20, Math.min(85, hVal));
        r.extTempHistory.push({ t: now - (totalHours - h) * 3600000, v: tVal });
        r.extHumHistory.push({ t: now - (totalHours - h) * 3600000, v: hVal });
    }
    return r;
});

// ─── SPARKLINE ────────────────────────────────────────────────────
function sparkline(data, color, w = 260, h = 50) {
    if (!data || data.length < 2) return '';
    const mn = Math.min(...data) - 1, mx = Math.max(...data) + 1, rng = mx - mn || 1, step = w / (data.length - 1);
    const pts = data.map((v, i) => `${(i * step).toFixed(1)},${(h - ((v - mn) / rng) * (h - 4) - 2).toFixed(1)}`);
    const id = color.replace(/[^a-z0-9]/gi, '');
    return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" style="width:100%;height:${h}px;display:block;">
    <defs><linearGradient id="g-${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity="0.3"/><stop offset="100%" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    <path d="M${pts[0]} ${pts.map(p => `L${p}`).join(' ')} L${w},${h} L0,${h} Z" fill="url(#g-${id})" opacity="0.15"/>
    <polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

// ─── FULL CHART (for room detail) — with tooltips & time axis ─────
let chartCounter = 0;
function renderChart(dataArr, color, label, w = 900, h = 250) {
    if (!dataArr || dataArr.length < 2) return '<p class="text-slate-500 text-sm p-4">No data available</p>';
    // Downsample if too many points (keep max ~500 for performance)
    let data = dataArr;
    if (data.length > 500) {
        const factor = Math.ceil(data.length / 500);
        data = data.filter((_, i) => i % factor === 0);
    }
    const vals = data.map(d => d.v), times = data.map(d => d.t);
    const mn = Math.min(...vals) - 1, mx = Math.max(...vals) + 1, rng = mx - mn || 1;
    const padL = 45, padR = 10, padT = 10, padB = 35;
    const plotW = w - padL - padR, plotH = h - padT - padB;
    const step = plotW / (vals.length - 1);
    const chartId = 'chart-' + (chartCounter++);
    // Compute point positions
    const ptsArr = vals.map((v, i) => ({
        x: padL + i * step,
        y: padT + plotH - ((v - mn) / rng) * plotH,
        v: v, t: times[i]
    }));
    const polyline = ptsArr.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const areaPath = `M${ptsArr[0].x.toFixed(1)},${ptsArr[0].y.toFixed(1)} ` +
        ptsArr.map(p => `L${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ') +
        ` L${(padL + plotW).toFixed(1)},${(padT + plotH).toFixed(1)} L${padL},${(padT + plotH).toFixed(1)} Z`;
    const gradId = 'grd-' + chartId;
    // Y-axis labels (5 ticks)
    let yAxis = '';
    for (let i = 0; i <= 4; i++) {
        const val = mn + (rng * i / 4);
        const y = padT + plotH - (i / 4) * plotH;
        yAxis += `<text x="${padL - 5}" y="${y + 4}" fill="#64748b" font-size="10" text-anchor="end">${val.toFixed(1)}</text>`;
        yAxis += `<line x1="${padL}" y1="${y}" x2="${padL + plotW}" y2="${y}" stroke="#1e293b" stroke-width="0.5"/>`;
    }
    // X-axis time labels (6-8 ticks)
    let xAxis = '';
    const tMin = times[0], tMax = times[times.length - 1], tRng = tMax - tMin;
    const xTicks = 7;
    for (let i = 0; i <= xTicks; i++) {
        const t = tMin + (tRng * i / xTicks);
        const x = padL + (plotW * i / xTicks);
        const d = new Date(t);
        let lbl;
        if (tRng < 7200000) lbl = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
        else if (tRng < 172800000) lbl = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
        else if (tRng < 5184000000) lbl = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
        else lbl = d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
        xAxis += `<text x="${x}" y="${padT + plotH + 20}" fill="#64748b" font-size="9" text-anchor="middle">${lbl}</text>`;
        xAxis += `<line x1="${x}" y1="${padT + plotH}" x2="${x}" y2="${padT + plotH + 5}" stroke="#334155" stroke-width="0.5"/>`;
    }
    // Store data for tooltip
    window['_cd_' + chartId] = { pts: ptsArr, color, padL, padR, padT, plotW, plotH, w, h };
    return `<div class="relative" id="${chartId}-wrap">
    <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" style="width:100%;height:${h}px;display:block;" id="${chartId}">
      ${yAxis}${xAxis}
      <defs><linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity="0.25"/><stop offset="100%" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
      <path d="${areaPath}" fill="url(#${gradId})"/>
      <polyline points="${polyline}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <line id="${chartId}-vline" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="#94a3b8" stroke-width="0.5" stroke-dasharray="3,3" style="display:none"/>
      <circle id="${chartId}-dot" cx="0" cy="0" r="4" fill="${color}" stroke="#0f172a" stroke-width="2" style="display:none"/>
      <rect x="0" y="0" width="${w}" height="${h}" fill="transparent" id="${chartId}-overlay" style="cursor:crosshair"/>
    </svg>
    <div id="${chartId}-tip" style="display:none;position:absolute;top:0;left:0;background:rgba(15,23,42,0.95);border:1px solid rgba(148,163,184,0.2);border-radius:8px;padding:6px 10px;pointer-events:none;z-index:10;white-space:nowrap;backdrop-filter:blur(8px);">
      <p id="${chartId}-tip-val" style="font-size:13px;font-weight:700;color:${color};margin:0"></p>
      <p id="${chartId}-tip-time" style="font-size:10px;color:#94a3b8;margin:2px 0 0"></p>
    </div>
  </div>`;
}

// ─── CHART TOOLTIP SETUP (called after render) ────────────────────
function setupChartTooltips() {
    document.querySelectorAll('[id$="-overlay"]').forEach(overlay => {
        const chartId = overlay.id.replace('-overlay', '');
        const cd = window['_cd_' + chartId];
        if (!cd) return;
        const svg = document.getElementById(chartId);
        const wrap = document.getElementById(chartId + '-wrap');
        const tip = document.getElementById(chartId + '-tip');
        const tipVal = document.getElementById(chartId + '-tip-val');
        const tipTime = document.getElementById(chartId + '-tip-time');
        const vline = document.getElementById(chartId + '-vline');
        const dot = document.getElementById(chartId + '-dot');
        overlay.addEventListener('mousemove', e => {
            const rect = svg.getBoundingClientRect();
            const scaleX = cd.w / rect.width;
            const mx = (e.clientX - rect.left) * scaleX;
            // Find nearest point
            let closest = cd.pts[0], minDist = Infinity;
            for (const p of cd.pts) {
                const d = Math.abs(p.x - mx);
                if (d < minDist) { minDist = d; closest = p; }
            }
            // Update crosshair
            vline.setAttribute('x1', closest.x); vline.setAttribute('x2', closest.x); vline.style.display = '';
            dot.setAttribute('cx', closest.x); dot.setAttribute('cy', closest.y); dot.style.display = '';
            // Update tooltip
            const dt = new Date(closest.t);
            tipVal.textContent = closest.v.toFixed(1);
            tipTime.textContent = dt.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
            // Position tooltip
            const tipX = (closest.x / cd.w) * rect.width;
            const tipY = (closest.y / cd.h) * rect.height;
            const flipX = tipX > rect.width * 0.7;
            tip.style.display = 'block';
            tip.style.left = flipX ? (tipX - tip.offsetWidth - 12) + 'px' : (tipX + 12) + 'px';
            tip.style.top = Math.max(0, tipY - 20) + 'px';
        });
        overlay.addEventListener('mouseleave', () => {
            tip.style.display = 'none'; vline.style.display = 'none'; dot.style.display = 'none';
        });
    });
}

function getTimeRangeData(room, type, range) {
    const src = type === 'temp' ? room.extTempHistory : room.extHumHistory;
    const now = Date.now();
    const ranges = { '1h': 3600000, '24h': 86400000, '1w': 604800000, '1m': 2592000000, '1y': 31536000000, '3y': 94608000000, 'all': Infinity };
    const ms = ranges[range] || Infinity;
    return ms === Infinity ? src : src.filter(d => (now - d.t) <= ms);
}

// ─── TIME HELPER ──────────────────────────────────────────────────
function timeSince(d) {
    const s = Math.floor((new Date() - d) / 1000);
    return s < 10 ? 'Just now' : s < 60 ? s + 's ago' : Math.floor(s / 60) + 'm ago';
}

// ─── RENDER: ROOM CARD ───────────────────────────────────────────
function renderCard(room) {
    const off = room.status === 'offline', alert = room.temp > TEMP_ALERT || room.hum > HUM_ALERT;
    const tHi = room.temp > TEMP_ALERT, hHi = room.hum > HUM_ALERT;
    let cls = 'glass-card'; if (off) cls += ' card-offline'; else if (alert) cls += ' card-alert';
    return `<div class="${cls} p-5 fade-in cursor-pointer" onclick="showRoom(${room.id})" id="room-card-${room.id}">
    <div class="flex items-center justify-between mb-4">
      <div class="flex items-center gap-2.5"><div class="w-8 h-8 rounded-lg bg-slate-700/60 flex items-center justify-center"><i data-lucide="cpu" class="w-4 h-4 text-slate-300"></i></div>
        <div><h3 class="text-sm font-semibold text-white">${room.name}</h3><p class="text-[10px] text-slate-500">ESP32 Node ${String(room.id).padStart(2, '0')}</p></div></div>
      <div class="flex items-center gap-1.5"><span class="status-dot ${off ? 'status-offline' : 'status-online'}"></span><span class="text-[10px] font-medium ${off ? 'text-red-400' : 'text-emerald-400'}">${off ? 'Offline' : 'Online'}</span></div>
    </div>
    <div class="grid grid-cols-2 gap-3 mb-4">
      <div class="rounded-xl bg-slate-800/50 px-3 py-2.5"><div class="flex items-center gap-1.5 mb-1"><i data-lucide="thermometer" class="w-3.5 h-3.5 ${tHi ? 'text-red-400' : 'text-cyan-400'}"></i><span class="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Temp</span>${tHi ? '<i data-lucide="arrow-up" class="w-3 h-3 text-red-400 ml-auto"></i>' : ''}</div><p class="text-xl font-bold ${tHi ? 'text-red-400' : 'value-temp'}">${off ? '—' : room.temp.toFixed(1)}°C</p></div>
      <div class="rounded-xl bg-slate-800/50 px-3 py-2.5"><div class="flex items-center gap-1.5 mb-1"><i data-lucide="droplets" class="w-3.5 h-3.5 ${hHi ? 'text-amber-400' : 'text-violet-400'}"></i><span class="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Humidity</span>${hHi ? '<i data-lucide="arrow-up" class="w-3 h-3 text-amber-400 ml-auto"></i>' : ''}</div><p class="text-xl font-bold ${hHi ? 'text-amber-400' : 'value-hum'}">${off ? '—' : room.hum.toFixed(1)}%</p></div>
    </div>
    <div class="mb-3 rounded-xl bg-slate-800/30 p-2"><p class="text-[9px] uppercase tracking-wider text-slate-600 font-semibold mb-1 px-1">Temp Trend</p>${sparkline(room.tempHistory, tHi ? '#f87171' : '#38bdf8')}</div>
    <div class="mb-3 rounded-xl bg-slate-800/30 p-2"><p class="text-[9px] uppercase tracking-wider text-slate-600 font-semibold mb-1 px-1">Humidity Trend</p>${sparkline(room.humHistory, hHi ? '#fbbf24' : '#a78bfa')}</div>
    <div class="flex items-center justify-between text-[10px] text-slate-500 pt-1"><div class="flex items-center gap-1"><i data-lucide="radio" class="w-3 h-3"></i><span>MQTT</span></div><div class="flex items-center gap-1"><i data-lucide="clock" class="w-3 h-3"></i><span>${timeSince(room.lastUpdate)}</span></div>${alert ? '<span class="text-red-400 font-semibold flex items-center gap-1"><i data-lucide="alert-triangle" class="w-3 h-3"></i>ALERT</span>' : ''}</div>
  </div>`;
}

// ─── RENDER: STAT DETAIL PANEL ────────────────────────────────────
function renderStatPanel(type) {
    const titles = { temp: 'Temperature by Room', hum: 'Humidity by Room', online: 'Connection Status', alerts: 'Active Alerts' };
    const icons = { temp: 'thermometer', hum: 'droplets', online: 'wifi', alerts: 'alert-triangle' };
    let sorted = [...rooms];
    if (type === 'temp') sorted.sort((a, b) => b.temp - a.temp);
    else if (type === 'hum') sorted.sort((a, b) => b.hum - a.hum);
    else if (type === 'online') sorted.sort((a, b) => (a.status === 'offline' ? 0 : 1) - (b.status === 'offline' ? 0 : 1));
    else if (type === 'alerts') { sorted = sorted.filter(r => r.temp > TEMP_ALERT || r.hum > HUM_ALERT || r.status === 'offline'); sorted.sort((a, b) => (b.temp - TEMP_ALERT) + (b.hum - HUM_ALERT) - ((a.temp - TEMP_ALERT) + (a.hum - HUM_ALERT))); }

    const rows = sorted.map(r => {
        let bad = false, valText = '', valColor = '';
        if (type === 'temp') { bad = r.temp > TEMP_ALERT; valText = r.status === 'offline' ? 'Offline' : r.temp.toFixed(1) + '°C'; valColor = bad ? 'text-red-400' : 'text-emerald-400'; }
        else if (type === 'hum') { bad = r.hum > HUM_ALERT; valText = r.status === 'offline' ? 'Offline' : r.hum.toFixed(1) + '%'; valColor = bad ? 'text-red-400' : 'text-emerald-400'; }
        else if (type === 'online') { bad = r.status === 'offline'; valText = bad ? 'Offline' : 'Online'; valColor = bad ? 'text-red-400' : 'text-emerald-400'; }
        else { bad = true; const issues = []; if (r.temp > TEMP_ALERT) issues.push('Temp: ' + r.temp.toFixed(1) + '°C'); if (r.hum > HUM_ALERT) issues.push('Hum: ' + r.hum.toFixed(1) + '%'); if (r.status === 'offline') issues.push('Offline'); valText = issues.join(' · '); valColor = 'text-red-400'; }
        return `<div class="flex items-center justify-between px-4 py-3 rounded-xl cursor-pointer transition-all hover:bg-slate-700/40 ${bad ? 'bg-red-500/8 border border-red-500/20' : 'bg-slate-800/30 border border-transparent'}" onclick="showRoom(${r.id})">
      <div class="flex items-center gap-3"><span class="status-dot ${bad ? 'status-offline' : 'status-online'}"></span><div><p class="text-sm font-semibold text-white">${r.name}</p><p class="text-[10px] text-slate-500">Node ${String(r.id).padStart(2, '0')}</p></div></div>
      <div class="text-right"><p class="text-sm font-bold ${valColor}">${valText}</p></div></div>`;
    }).join('');

    return `<div class="min-h-screen bg-mesh">
    <div class="sticky top-0 z-50 border-b border-slate-700/50" style="background:rgba(10,15,26,0.92);backdrop-filter:blur(20px);">
      <div class="max-w-3xl mx-auto px-4 py-4 flex items-center gap-3">
        <button onclick="goHome()" class="w-9 h-9 rounded-xl bg-slate-700/60 flex items-center justify-center hover:bg-slate-600/60 transition-colors"><i data-lucide="home" class="w-4 h-4 text-white"></i></button>
        <div class="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center"><i data-lucide="${icons[type]}" class="w-4 h-4 text-white"></i></div>
        <h2 class="text-lg font-bold text-white">${titles[type]}</h2>
        ${type !== 'alerts' ? `<span class="ml-auto text-xs text-slate-400">${sorted.length} rooms</span>` : `<span class="ml-auto text-xs text-red-400 font-semibold">${sorted.length} active</span>`}
      </div></div>
    <div class="max-w-3xl mx-auto px-4 py-4 space-y-2">${rows || '<p class="text-slate-500 text-center py-8">No alerts — all systems nominal ✓</p>'}</div></div>`;
}

// ─── RENDER: ROOM DETAIL VIEW ─────────────────────────────────────
let activeTimeRange = '1h';
function renderRoomDetail(roomId) {
    const room = rooms.find(r => r.id === roomId); if (!room) return '';
    const off = room.status === 'offline', tHi = room.temp > TEMP_ALERT, hHi = room.hum > HUM_ALERT;
    const prev = roomId > 1 ? roomId - 1 : TOTAL_ROOMS, next = roomId < TOTAL_ROOMS ? roomId + 1 : 1;
    const tabs = ['1h', '24h', '1w', '1m', '1y', '3y', 'all'];
    const tempData = getTimeRangeData(room, 'temp', activeTimeRange);
    const humData = getTimeRangeData(room, 'hum', activeTimeRange);

    return `<div class="min-h-screen bg-mesh">
    <div class="sticky top-0 z-50 border-b border-slate-700/50" style="background:rgba(10,15,26,0.92);backdrop-filter:blur(20px);">
      <div class="max-w-5xl mx-auto px-4 py-4 flex items-center gap-3">
        <button onclick="goHome()" class="w-9 h-9 rounded-xl bg-slate-700/60 flex items-center justify-center hover:bg-slate-600/60 transition-colors"><i data-lucide="home" class="w-4 h-4 text-white"></i></button>
        <button onclick="showRoom(${prev})" class="w-9 h-9 rounded-xl bg-slate-700/60 flex items-center justify-center hover:bg-slate-600/60 transition-colors"><i data-lucide="chevron-left" class="w-4 h-4 text-white"></i></button>
        <div class="flex-1 text-center"><h2 class="text-lg font-bold text-white">${room.name}</h2><p class="text-[10px] text-slate-400">ESP32 Node ${String(room.id).padStart(2, '0')} · ${off ? '<span class=text-red-400>Offline</span>' : '<span class=text-emerald-400>Online</span>'}</p></div>
        <button onclick="showRoom(${next})" class="w-9 h-9 rounded-xl bg-slate-700/60 flex items-center justify-center hover:bg-slate-600/60 transition-colors"><i data-lucide="chevron-right" class="w-4 h-4 text-white"></i></button>
      </div></div>
    <div class="max-w-5xl mx-auto px-4 py-6 space-y-6">
      <!-- Live Values -->
      <div class="grid grid-cols-2 gap-4">
        <div class="glass-card p-6 ${tHi ? 'card-alert' : ''}"><div class="flex items-center gap-2 mb-2"><i data-lucide="thermometer" class="w-5 h-5 ${tHi ? 'text-red-400' : 'text-cyan-400'}"></i><span class="text-xs uppercase tracking-wider text-slate-400 font-semibold">Temperature</span></div><p class="text-4xl font-bold ${tHi ? 'text-red-400' : 'value-temp'}">${off ? '—' : room.temp.toFixed(1)}<span class="text-lg">°C</span></p><p class="text-[10px] text-slate-500 mt-1">${tHi ? '⚠ Above threshold (' + TEMP_ALERT + '°C)' : 'Within normal range'}</p></div>
        <div class="glass-card p-6 ${hHi ? 'card-alert' : ''}"><div class="flex items-center gap-2 mb-2"><i data-lucide="droplets" class="w-5 h-5 ${hHi ? 'text-amber-400' : 'text-violet-400'}"></i><span class="text-xs uppercase tracking-wider text-slate-400 font-semibold">Humidity</span></div><p class="text-4xl font-bold ${hHi ? 'text-amber-400' : 'value-hum'}">${off ? '—' : room.hum.toFixed(1)}<span class="text-lg">%</span></p><p class="text-[10px] text-slate-500 mt-1">${hHi ? '⚠ Above threshold (' + HUM_ALERT + '%)' : 'Within normal range'}</p></div>
      </div>
      <!-- Time Range Tabs -->
      <div class="flex gap-2 flex-wrap">${tabs.map(t => `<button onclick="setTimeRange('${t}',${roomId})" class="px-4 py-2 rounded-xl text-xs font-semibold transition-all ${activeTimeRange === t ? 'bg-cyan-500 text-white shadow-lg shadow-cyan-500/20' : 'bg-slate-800/60 text-slate-400 hover:bg-slate-700/60'}">${t.toUpperCase()}</button>`).join('')}</div>
      <!-- Temperature Chart -->
      <div class="glass-card p-5"><p class="text-xs uppercase tracking-wider text-slate-400 font-semibold mb-3">Temperature History — ${activeTimeRange.toUpperCase()}</p><div class="overflow-hidden rounded-lg">${renderChart(tempData, tHi ? '#f87171' : '#38bdf8', 'Temp')}</div></div>
      <!-- Humidity Chart -->
      <div class="glass-card p-5"><p class="text-xs uppercase tracking-wider text-slate-400 font-semibold mb-3">Humidity History — ${activeTimeRange.toUpperCase()}</p><div class="overflow-hidden rounded-lg">${renderChart(humData, hHi ? '#fbbf24' : '#a78bfa', 'Hum')}</div></div>
    </div></div>`;
}

// ─── NAVIGATION ───────────────────────────────────────────────────
function goHome() { currentView = 'home'; currentStatType = null; currentRoomId = null; render(); }
function showStat(type) { currentView = 'stat'; currentStatType = type; render(); }
function showRoom(id) { currentView = 'room'; currentRoomId = id; activeTimeRange = '1h'; render(); }
function setTimeRange(range, id) { activeTimeRange = range; currentRoomId = id; render(); }

// ─── SYSTEM OVERVIEW UPDATER ──────────────────────────────────────
function updateOverview() {
    const on = rooms.filter(r => r.status === 'online'), al = on.filter(r => r.temp > TEMP_ALERT || r.hum > HUM_ALERT);
    const at = on.length ? (on.reduce((s, r) => s + r.temp, 0) / on.length).toFixed(1) : '—';
    const ah = on.length ? (on.reduce((s, r) => s + r.hum, 0) / on.length).toFixed(1) : '—';
    const el = id => document.getElementById(id);
    if (el('avg-temp')) el('avg-temp').textContent = at === '—' ? '—' : at + '°C';
    if (el('avg-hum')) el('avg-hum').textContent = ah === '—' ? '—' : ah + '%';
    if (el('nodes-online')) el('nodes-online').textContent = on.length + '/' + TOTAL_ROOMS;
    if (el('alert-count')) el('alert-count').textContent = al.length;
    if (el('header-time')) el('header-time').textContent = new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'medium' });
}

// ─── SIMULATED MQTT ───────────────────────────────────────────────
function simulate() {
    const now = Date.now();
    rooms.forEach(r => {
        if (r.status === 'online' && Math.random() < 0.03) { r.status = 'offline'; return; }
        if (r.status === 'offline' && Math.random() < 0.6) r.status = 'online';
        if (r.status === 'offline') return;
        const td = (Math.random() - 0.48) * 0.6, hd = (Math.random() - 0.48) * 1.0;
        const bt = r.id % 7 === 0 ? 29 : 24, bh = r.id % 5 === 0 ? 58 : 45;
        r.temp = Math.max(18, Math.min(38, r.temp + td + (bt - r.temp) * 0.05));
        r.hum = Math.max(25, Math.min(80, r.hum + hd + (bh - r.hum) * 0.05));
        r.tempHistory.push(r.temp); r.humHistory.push(r.hum);
        if (r.tempHistory.length > HISTORY_LENGTH) r.tempHistory.shift();
        if (r.humHistory.length > HISTORY_LENGTH) r.humHistory.shift();
        r.extTempHistory.push({ t: now, v: r.temp }); r.extHumHistory.push({ t: now, v: r.hum });
        r.lastUpdate = new Date();
    });
}

// ─── MAIN RENDER ──────────────────────────────────────────────────
function render() {
    const app = document.getElementById('app');
    if (currentView === 'stat') {
        document.getElementById('home-view').style.display = 'none';
        app.innerHTML = renderStatPanel(currentStatType);
    } else if (currentView === 'room') {
        document.getElementById('home-view').style.display = 'none';
        app.innerHTML = renderRoomDetail(currentRoomId);
    } else {
        app.innerHTML = '';
        document.getElementById('home-view').style.display = '';
        document.getElementById('room-grid').innerHTML = rooms.map(renderCard).join('');
        updateOverview();
    }
    if (window.lucide) lucide.createIcons();
    // Attach tooltip listeners to any charts on screen
    setTimeout(setupChartTooltips, 50);
}

// ─── KEYBOARD & BROWSER NAVIGATION ────────────────────────────────
document.addEventListener('keydown', e => {
    if (currentView === 'room' && currentRoomId) {
        if (e.key === 'ArrowLeft') {
            e.preventDefault();
            showRoom(currentRoomId > 1 ? currentRoomId - 1 : TOTAL_ROOMS);
        } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            showRoom(currentRoomId < TOTAL_ROOMS ? currentRoomId + 1 : 1);
        }
    }
    // Backspace or Escape → go home (from any sub-view)
    if ((e.key === 'Backspace' || e.key === 'Escape') && currentView !== 'home') {
        // Don't intercept if user is typing in an input
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
        e.preventDefault();
        goHome();
    }
});

// Browser back button / trackpad back gesture support via History API
function pushState(view, id) {
    const state = { view, id };
    history.pushState(state, '', '#' + view + (id ? '-' + id : ''));
}
window.addEventListener('popstate', e => {
    if (e.state) {
        if (e.state.view === 'room' && e.state.id) { currentView = 'room'; currentRoomId = e.state.id; activeTimeRange = '1h'; render(); }
        else if (e.state.view === 'stat' && e.state.id) { currentView = 'stat'; currentStatType = e.state.id; render(); }
        else { currentView = 'home'; currentStatType = null; currentRoomId = null; render(); }
    } else {
        currentView = 'home'; currentStatType = null; currentRoomId = null; render();
    }
});
// Override navigation functions to push history state
const _origGoHome = goHome, _origShowStat = showStat, _origShowRoom = showRoom;
goHome = function () { _origGoHome(); pushState('home', null); };
showStat = function (type) { _origShowStat(type); pushState('stat', type); };
showRoom = function (id) { _origShowRoom(id); pushState('room', id); };

// ─── INIT ─────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
    pushState('home', null); // initial state
    render();
    setInterval(() => { simulate(); render(); }, UPDATE_INTERVAL);
});
