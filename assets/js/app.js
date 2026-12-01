/* ==========================================================================
   地理學習知識庫｜Frontend Application Controller
   安全原則：前端僅保存公開 Edge Function URL，絕不含任何私鑰、密碼或明文書籍內容。
   所有書籍簡報、搜尋索引、團隊筆記與金鑰治理均由 60 天輪替金鑰向後端驗證後動態下發。
   ========================================================================== */
(() => {
  'use strict';

  const API_URL = 'https://cowljafosekwvxithwjd.supabase.co/functions/v1/geo-knowledge-hub';
  const STORAGE_KEY = 'GEO_KB_ACCESS_KEY_V1';

  const PILLAR_SLOTS = [
    {
      pillar: 'G2',
      pillar_name: '地緣政治與大國博弈',
      title: '預留擴充席位｜地緣戰略經典',
      desc: '從地理宿命、海權與陸權角力、關鍵海峽與能源咽喉，解析大國競爭背後的空間邏輯。',
      candidates: ['《地理的囚徒》提姆·馬歇爾', '《海權論》馬漢', '《歷史的地理樞紐》麥金德'],
    },
    {
      pillar: 'G3',
      pillar_name: '中國歷史地理與區域演化',
      title: '預留擴充席位｜中國區域與遷徙史',
      desc: '深入追蹤歷代疆域政區變遷、大運河經濟命脈、南北經濟重心轉移與大型移民潮。',
      candidates: ['《中國歷代政治得失與空間治理》', '《大運河與帝國漕運體系》', '《中國移民史精華導讀》'],
    },
    {
      pillar: 'G4',
      pillar_name: '經濟地理、氣候與資源通道',
      title: '預留擴充席位｜資源、氣候與全球鏈',
      desc: '連結自然資源分佈、氣候週期、港航物流與現代產業聚落，建立跨國商業與投資的地理框架。',
      candidates: ['《槍炮、病菌與鋼鐵》賈德·戴蒙', '《能源與文明》瓦茨拉夫·斯米爾', '《全球航運咽喉與供應鏈地圖》'],
    },
  ];

  const NOTE_CAT_LABELS = {
    insight: '地理洞察',
    team_discussion: '團隊討論',
    application: '管理與策略啟示',
    further_reading: '延伸閱讀',
  };

  const EVENT_LABELS = {
    login: '登入知識庫',
    key_issue: '發行 60 天新金鑰',
    key_rotate: '管理員輪替金鑰',
    key_rotate_self: '成員自助輪替 60 天金鑰',
    key_revoke: '撤銷存取金鑰',
    note_create: '新增團隊筆記',
    note_delete: '刪除團隊筆記',
    deck_upsert: '發布／更新書籍簡報',
  };

  const state = {
    key: '',
    remember: false,
    member: null,
    catalog: [],
    allNotes: [],
    activePillar: 'ALL',
    searchQuery: '',
    currentDeck: null,
    currentDeckNotes: [],
    slideIdx: 0,
    showNotes: true,
    timerSeconds: 600,
    timerRunning: false,
    timerHandle: null,
  };

  /* ---------- Utilities ---------- */
  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));

  const escRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const fmtDate = (iso) => {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleDateString('zh-TW', {
        timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
      });
    } catch { return String(iso); }
  };

  const fmtDateTime = (iso) => {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleString('zh-TW', {
        timeZone: 'Asia/Taipei', hour12: false,
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      });
    } catch { return String(iso); }
  };

  function showToast(msg, isErr = false) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'toast' + (isErr ? ' is-err' : '');
    el.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add('hidden'), 3800);
  }

  function loadStoredKey() {
    const s = sessionStorage.getItem(STORAGE_KEY);
    if (s) { state.remember = false; return s; }
    const l = localStorage.getItem(STORAGE_KEY);
    if (l) { state.remember = true; return l; }
    return '';
  }

  function saveStoredKey(key, remember) {
    state.key = key || '';
    state.remember = Boolean(remember);
    sessionStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(STORAGE_KEY);
    if (!key) return;
    if (remember) localStorage.setItem(STORAGE_KEY, key);
    else sessionStorage.setItem(STORAGE_KEY, key);
  }

  async function api(payload, keyOverride = null) {
    const token = keyOverride || state.key;
    const resp = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => ({ error: 'invalid_response' }));
    if (!resp.ok) {
      const err = new Error(data.error || `http_${resp.status}`);
      err.code = data.error || `http_${resp.status}`;
      err.status = resp.status;
      err.expired_at = data.expired_at;
      throw err;
    }
    return data;
  }

  function mapAuthError(err) {
    if (err.code === 'expired') {
      return `此存取金鑰已於 ${fmtDate(err.expired_at)} 超過 60 天效期並自動停用，請聯繫管理員更換新金鑰。`;
    }
    if (err.code === 'revoked') {
      return '此存取金鑰已被撤銷或輪替作廢，請改用最新核發的金鑰登入。';
    }
    if (err.code === 'unauthorized') {
      return '存取金鑰格式錯誤或無效，請確認完整貼上 geo_ 開頭之 68 碼金鑰。';
    }
    if (err.code === 'origin_denied') {
      return '來源網域未授權，請透過官方 GitHub Pages 網址開啟本知識庫。';
    }
    return `連線或驗證失敗（${err.message || '請稍後再試'}）`;
  }

  /* ---------- Gate & Session Lifecycle ---------- */
  function showGate(errorMsg = '') {
    stopTimer();
    $('appShell').classList.add('hidden');
    $('gateView').classList.remove('hidden');
    const box = $('gateErrorBox');
    if (errorMsg) {
      box.textContent = errorMsg;
      box.classList.remove('hidden');
    } else {
      box.classList.add('hidden');
    }
  }

  async function enterApp(key, remember, isExplicitLogin = false) {
    const res = await api({ action: 'catalog', login: isExplicitLogin }, key);
    saveStoredKey(key, remember);
    state.member = res.member;
    state.catalog = Array.isArray(res.decks) ? res.decks : [];
    $('gateView').classList.add('hidden');
    $('appShell').classList.remove('hidden');
    renderMemberStatus();
    renderPortalStats();
    renderBooksGrid();
    populateNoteDeckSelect();
    loadAllNotes();
    handleHashRoute();
  }

  function renderMemberStatus() {
    const m = state.member;
    if (!m) return;
    const pill = $('keyStatusPill');
    const roleTag = m.role === 'admin' ? '管理員' : '成員';
    $('keyStatusText').textContent = `🔑 ${m.label}（${roleTag}）｜剩 ${m.days_remaining} 天`;
    pill.classList.remove('is-warn', 'is-urgent');
    if (m.status === 'urgent') pill.classList.add('is-urgent');
    else if (m.status === 'due_soon') pill.classList.add('is-warn');

    $('openAdminConsoleBtn').classList.toggle('hidden', m.role !== 'admin');
    $('statKeyDays').textContent = `${m.days_remaining} 天`;

    const banner = $('expiryBanner');
    if (m.days_remaining <= 14) {
      banner.classList.remove('hidden');
      banner.classList.toggle('is-urgent', m.days_remaining <= 5);
      $('expiryBannerText').textContent =
        m.days_remaining <= 5
          ? `⚠️ 緊急提醒：您的 60 天存取金鑰僅剩 ${m.days_remaining} 天到期（${fmtDate(m.expires_at)}），逾期將自動鎖定，請立即更換！`
          : `🔔 60 天輪替提醒：您的存取金鑰將於 ${fmtDate(m.expires_at)} 到期（剩餘 ${m.days_remaining} 天），建議提前一鍵輪替。`;
    } else {
      banner.classList.add('hidden');
    }
  }

  function renderPortalStats() {
    const decks = state.catalog;
    const totalSlides = decks.reduce((s, d) => s + (d.slide_count || 0), 0);
    const totalNotes = decks.reduce((s, d) => s + (d.note_count || 0), 0);
    $('statDecks').textContent = `${decks.length} 本`;
    $('statSlides').textContent = `${totalSlides} 頁`;
    $('statNotes').textContent = `${totalNotes} 則`;
  }

  /* ---------- Extensible 4-Pillar Library Grid ---------- */
  function renderBooksGrid() {
    const grid = $('booksGrid');
    const pillar = state.activePillar;
    const filteredDecks = pillar === 'ALL'
      ? state.catalog
      : state.catalog.filter((d) => d.pillar === pillar);

    const htmlParts = [];

    filteredDecks.forEach((d, idx) => {
      const mins = Math.max(1, Math.round((d.total_seconds || 600) / 60));
      const featured = idx === 0 && filteredDecks.length >= 1 && pillar === 'ALL' ? ' book-card--featured' : '';
      const coverSrc = d.cover_image || 'assets/images/cover-heyi-shijie.jpg';
      htmlParts.push(`
        <article class="book-card${featured}">
          <div class="book-cover-wrap">
            <img src="${esc(coverSrc)}" alt="${esc(d.title)} 重繪封面" loading="lazy">
            <span class="book-cover-badge">${esc(d.pillar)} · ${esc(d.kind || '麥肯錫導讀')}</span>
          </div>
          <div class="book-body">
            <div class="book-meta-row">
              <span class="pillar-pill">${esc(d.pillar_name || d.pillar)}</span>
              <span>作者：${esc(d.author || '—')}</span>
              <span>·</span>
              <span>${mins} 分鐘 / ${d.slide_count || 0} 頁</span>
              <span>·</span>
              <span>筆記 ${d.note_count || 0} 則</span>
            </div>
            <h3 class="book-title">${esc(d.title)}</h3>
            <p class="book-subtitle">${esc(d.subtitle || '')}</p>
            <p class="book-thesis"><strong>核心主張：</strong>${esc(d.core_thesis || d.summary || '')}</p>
            <div class="book-tags">
              ${(d.tags || []).slice(0, 7).map((t) => `<span class="tag-pill">#${esc(t)}</span>`).join('')}
            </div>
            <div class="book-actions">
              <button type="button" class="btn btn-primary" data-open-deck="${esc(d.id)}" data-slide="1">
                開啟 10 分鐘完整簡報 →
              </button>
              <button type="button" class="btn btn-outline btn-sm" data-open-deck="${esc(d.id)}" data-slide="${d.slide_count || 16}">
                總結與名詞附錄
              </button>
            </div>
          </div>
        </article>
      `);
    });

    // Show reserved extensible pillar slots when matching filter
    const slots = pillar === 'ALL'
      ? PILLAR_SLOTS
      : PILLAR_SLOTS.filter((s) => s.pillar === pillar);

    slots.forEach((slot) => {
      const hasPublished = state.catalog.some((d) => d.pillar === slot.pillar);
      if (hasPublished && pillar === 'ALL') return;
      htmlParts.push(`
        <article class="slot-card">
          <div class="slot-header">
            <span class="pillar-pill">${esc(slot.pillar)} · ${esc(slot.pillar_name)}</span>
            <span class="slot-status">預留擴充框架</span>
          </div>
          <h3>${esc(slot.title)}</h3>
          <p>${esc(slot.desc)}</p>
          <ul class="slot-candidates">
            ${slot.candidates.map((c) => `<li>候選書單：${esc(c)}</li>`).join('')}
          </ul>
          <div class="slot-footer">
            <span>免改前端碼 · JSON 一鍵匯入</span>
            ${state.member?.role === 'admin'
              ? `<button type="button" class="btn btn-outline btn-xs" data-open-expand="1">＋ 匯入新書</button>`
              : `<span>即將收錄</span>`}
          </div>
        </article>
      `);
    });

    grid.innerHTML = htmlParts.join('');
  }

  /* ---------- Cross-Book Keyword Search ---------- */
  function searchCatalog(rawQuery) {
    const q = String(rawQuery || '').trim();
    if (!q) return [];
    const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = [];

    for (const deck of state.catalog) {
      const slides = deck.slides || [];
      for (const s of slides) {
        const hay = `${deck.title} ${deck.author} ${(deck.tags || []).join(' ')} ${s.text}`.toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) continue;

        let score = 0;
        const titleLow = String(s.title || '').toLowerCase();
        tokens.forEach((t) => {
          if (titleLow.includes(t)) score += 10;
          if (String(s.stage || '').toLowerCase().includes(t)) score += 4;
          score += 1;
        });

        // Extract clean snippet around first matched token
        const text = String(s.text || '');
        const firstIdx = text.toLowerCase().indexOf(tokens[0]);
        let snippet = '';
        if (firstIdx >= 0) {
          const start = Math.max(0, firstIdx - 38);
          const end = Math.min(text.length, firstIdx + 115);
          snippet = (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
        } else {
          snippet = text.slice(0, 120) + (text.length > 120 ? '…' : '');
        }

        hits.push({
          deckId: deck.id,
          deckTitle: deck.title,
          pillar: deck.pillar,
          slideIndex: s.index,
          stage: s.stage,
          slideTitle: s.title,
          snippet,
          score,
        });
      }
    }
    return hits.sort((a, b) => b.score - a.score || a.slideIndex - b.slideIndex);
  }

  function highlightHtml(text, query) {
    const safe = esc(text);
    const tokens = String(query || '').trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return safe;
    const re = new RegExp(`(${tokens.map(escRegExp).join('|')})`, 'gi');
    return safe.replace(re, '<mark>$1</mark>');
  }

  function renderSearchHits(container, hits, query) {
    if (!query.trim()) {
      container.innerHTML = '<p class="hint-text" style="padding:16px 4px;">請輸入關鍵字（支援多關鍵字空格查詢，例如：<code>黃河 氣候</code>、<code>新加坡 滴灌</code>、<code>鄭和 哥倫布</code>）。</p>';
      return;
    }
    if (!hits.length) {
      container.innerHTML = `<p class="hint-text" style="padding:16px 4px;">找不到符合「<strong>${esc(query)}</strong>」的內容，請嘗試其他地理名詞或人名。</p>`;
      return;
    }
    container.innerHTML = hits.map((h) => `
      <button type="button" class="search-hit-card" data-jump-deck="${esc(h.deckId)}" data-jump-slide="${h.slideIndex}">
        <div class="hit-meta">
          <span>${esc(h.deckTitle)}</span>
          <span>·</span>
          <span>P${String(h.slideIndex).padStart(2, '0')} · ${esc(h.stage)}</span>
        </div>
        <h4 class="hit-title">${highlightHtml(h.slideTitle, query)}</h4>
        <p class="hit-snippet">${highlightHtml(h.snippet, query)}</p>
      </button>
    `).join('');
  }

  function handlePortalSearchInput(val) {
    state.searchQuery = val;
    const clearBtn = $('portalSearchClear');
    const resSec = $('portalSearchResultsSection');
    const q = val.trim();
    clearBtn.classList.toggle('hidden', !q);
    if (!q) {
      resSec.classList.add('hidden');
      return;
    }
    const hits = searchCatalog(q);
    $('searchResultsHeading').textContent = `「${q}」共找到 ${hits.length} 處跨書關聯頁`;
    renderSearchHits($('portalSearchResultsGrid'), hits, q);
    resSec.classList.remove('hidden');
  }

  /* ---------- Team Co-Learning Notes ---------- */
  function populateNoteDeckSelect() {
    const sel = $('portalNoteDeck');
    sel.innerHTML = state.catalog
      .map((d) => `<option value="${esc(d.id)}">${esc(d.title)}（${esc(d.author)}）</option>`)
      .join('');
  }

  async function loadAllNotes() {
    try {
      const res = await api({ action: 'notes.list' });
      state.allNotes = Array.isArray(res.notes) ? res.notes : [];
      $('statNotes').textContent = `${state.allNotes.length} 則`;
      renderPortalNotes();
    } catch { /* ignore */ }
  }

  function renderPortalNotes() {
    const list = $('portalNotesList');
    if (!state.allNotes.length) {
      list.innerHTML = '<div class="note-item"><p class="hint-text" style="margin:0;">目前尚無團隊共學筆記，歡迎在左側寫下第一則閱讀啟示！</p></div>';
      return;
    }
    const deckMap = Object.fromEntries(state.catalog.map((d) => [d.id, d.title]));
    list.innerHTML = state.allNotes.map((n) => {
      const canDel = state.member?.role === 'admin' || state.member?.id === n.author_key_id;
      return `
        <article class="note-item">
          <div class="note-item-head">
            <span class="note-cat-badge">${esc(NOTE_CAT_LABELS[n.category] || n.category)}</span>
            <span class="note-author">${esc(n.author_label)}</span>
            <span class="hint-text">· ${esc(deckMap[n.deck_id] || n.deck_id)}${n.slide_no ? ` #P${String(n.slide_no).padStart(2, '0')}` : ''}</span>
            <span class="note-time">${esc(fmtDateTime(n.created_at))}</span>
            ${canDel ? `<button type="button" class="btn btn-danger-outline btn-xs" data-del-note="${esc(n.id)}">刪除</button>` : ''}
          </div>
          <p class="note-body">${esc(n.content)}</p>
          ${n.slide_no ? `<button type="button" class="note-jump-btn" data-jump-deck="${esc(n.deck_id)}" data-jump-slide="${n.slide_no}">前往該頁簡報 #P${String(n.slide_no).padStart(2, '0')} →</button>` : ''}
        </article>
      `;
    }).join('');
  }

  /* ---------- McKinsey 10-Min Deck Theatre ---------- */
  async function openDeck(deckId, slideNum = 1) {
    try {
      const res = await api({ action: 'deck', id: deckId });
      state.currentDeck = res.deck;
      state.currentDeckNotes = Array.isArray(res.notes) ? res.notes : [];
      const total = state.currentDeck.slides.length;
      state.slideIdx = Math.max(0, Math.min(total - 1, Number(slideNum) - 1));

      $('portalView').classList.add('hidden');
      $('deckView').classList.remove('hidden');
      $('deckToolbarTitle').textContent = `${state.currentDeck.title}｜${state.currentDeck.author}`;
      resetTimer(state.currentDeck.slides.reduce((a, s) => a + (Number(s.seconds) || 0), 0) || 600);
      renderCurrentSlide();
      renderDeckNotesDrawer();
      updateHash(`#deck/${deckId}/slide-${state.slideIdx + 1}`);
      window.scrollTo({ top: 0, behavior: 'instant' });
    } catch (err) {
      showToast('無法載入簡報：' + err.message, true);
    }
  }

  function closeDeckToPortal() {
    stopTimer();
    $('deckView').classList.add('hidden');
    $('portalView').classList.remove('hidden');
    $('deckCommentsDrawer').classList.add('hidden');
    $('slideOverviewModal').classList.add('hidden');
    state.currentDeck = null;
    updateHash('#home');
    loadAllNotes();
  }

  function parseThreePartNotes(raw) {
    const txt = String(raw || '');
    const m1 = txt.match(/①[^：\n]*[：:]\s*([\s\S]*?)(?=②|$)/);
    const m2 = txt.match(/②[^：\n]*[：:]\s*([\s\S]*?)(?=③|$)/);
    const m3 = txt.match(/③[^：\n]*[：:]\s*([\s\S]*)$/);
    if (m1 || m2 || m3) {
      return [
        { label: '① 本頁結論', body: (m1?.[1] || '—').trim() },
        { label: '② 補充說明（忠於原書）', body: (m2?.[1] || '—').trim() },
        { label: '③ 下一頁轉場', body: (m3?.[1] || '—').trim() },
      ];
    }
    return [{ label: '講者備忘稿', body: txt }];
  }

  function renderCurrentSlide() {
    const deck = state.currentDeck;
    if (!deck) return;
    const slides = deck.slides;
    const s = slides[state.slideIdx];
    const num = state.slideIdx + 1;
    const total = slides.length;

    $('slideCounter').textContent = `${String(num).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
    $('deckProgressBar').style.width = `${(num / total) * 100}%`;
    $('prevSlideBtn').disabled = num === 1;
    $('nextSlideBtn').disabled = num === total;
    $('slidePaceBadge').textContent = `建議停留 ${s.seconds || 40} 秒｜累積節奏 ${Math.round(slides.slice(0, num).reduce((a, x) => a + (Number(x.seconds) || 0), 0) / 60 * 10) / 10} / 10.0 分`;
    $('drawerSlideBadge').textContent = `P${String(num).padStart(2, '0')}`;

    const stage = $('slideStage');
    stage.className = 'slide-stage' + (s.layout === 'cover' ? ' slide-stage--cover' : '');

    if (s.layout === 'cover') {
      const coverImg = s.figure?.src || deck.cover_image || 'assets/images/cover-heyi-shijie.jpg';
      stage.innerHTML = `
        <div>
          <div class="slide-kicker-row">
            <span class="eyebrow-badge eyebrow-badge--gold">${esc(deck.pillar)} · ${esc(deck.pillar_name)}</span>
            <span class="eyebrow-badge">麥肯錫 10 分鐘精華導讀 · ${total} 頁</span>
          </div>
          <h1 style="font-family:var(--font-serif);font-size:clamp(26px,3.2vw,40px);margin:14px 0 10px;line-height:1.25;">${esc(deck.title)}</h1>
          <p style="font-size:16px;color:#FDE68A;margin:0 0 18px;font-weight:600;">${esc(deck.subtitle || '')}</p>
          <div style="padding:14px 16px;background:rgba(255,255,255,0.08);border-left:3.5px solid var(--gold-400);border-radius:0 8px 8px 0;margin-bottom:20px;">
            <div style="font-size:11px;font-family:var(--font-mono);color:#FDE68A;letter-spacing:0.1em;margin-bottom:4px;">CORE THESIS｜全書一句話核心主張</div>
            <div style="font-size:15.5px;color:#F8FAFC;line-height:1.55;">${esc(s.title)}</div>
          </div>
          <div class="metrics-strip" style="margin-bottom:18px;">
            ${(s.metrics || []).map((m) => `
              <div class="metric-box" style="background:rgba(255,255,255,0.07);border-color:rgba(255,255,255,0.16);border-top-color:var(--gold-400);">
                <span class="metric-val" style="color:#FDE68A;">${esc(m.value)}</span>
                <span class="metric-lbl" style="color:#CBD5E1;">${esc(m.label)}</span>
              </div>
            `).join('')}
          </div>
          <p style="margin:0;font-size:13px;color:#94A3B8;">
            作者：${esc(deck.author)} ｜ 出版：${esc(deck.publisher || '—')} ｜ 嚴格忠於原書文本・零幻覺編纂
          </p>
        </div>
        <div class="cover-art-frame" data-lightbox-img="${esc(coverImg)}" data-lightbox-cap="${esc(s.figure?.caption || deck.title + ' 重繪典藏封面')}">
          <img src="${esc(coverImg)}" alt="${esc(deck.title)} 重繪封面">
        </div>
      `;
    } else {
      const figHtml = s.figure
        ? (s.figure.type === 'image'
          ? `<div class="figure-panel" data-lightbox-img="${esc(s.figure.src)}" data-lightbox-cap="${esc(s.figure.caption || s.figure.alt || '')}">
               <div class="figure-canvas"><img src="${esc(s.figure.src)}" alt="${esc(s.figure.alt || '')}"></div>
               <p class="figure-caption"><span>${esc(s.figure.caption || '')}</span><span>🔍 點擊放大</span></p>
             </div>`
          : `<div class="figure-panel" data-lightbox-svg="1" data-lightbox-cap="${esc(s.figure.caption || s.figure.alt || '')}">
               <div class="figure-canvas">${s.figure.svg || ''}</div>
               <p class="figure-caption"><span>${esc(s.figure.caption || '')}</span><span>🔍 點擊放大</span></p>
             </div>`)
        : '';

      const glossaryHtml = Array.isArray(s.glossary) && s.glossary.length
        ? `<div class="figure-panel" style="cursor:default;">
             <div style="font-size:12px;font-weight:700;color:var(--gold-600);margin-bottom:10px;letter-spacing:0.06em;">APPENDIX｜全書核心名詞與檢索錨點</div>
             <div class="glossary-grid">
               ${s.glossary.map((g) => `<div class="glossary-item"><strong>${esc(g.term)}</strong><span>${esc(g.desc)}</span></div>`).join('')}
             </div>
           </div>`
        : '';

      stage.innerHTML = `
        <header class="slide-header">
          <div class="slide-kicker-row">
            <span class="stage-pill">${esc(s.stage)}</span>
            ${(s.badges || []).map((b) => `<span class="slide-badge">${esc(b)}</span>`).join('')}
          </div>
          <h2 class="slide-action-title">${esc(s.title)}</h2>
          <p class="slide-lead">${esc(s.lead || '')}</p>
        </header>

        <div class="slide-body-grid">
          <div class="slide-col-left">
            ${s.metrics && s.metrics.length ? `
              <div class="metrics-strip">
                ${s.metrics.map((m) => `
                  <div class="metric-box${m.tone === 'gold' ? ' metric-box--gold' : ''}">
                    <span class="metric-val">${esc(m.value)}</span>
                    <span class="metric-lbl">${esc(m.label)}</span>
                  </div>
                `).join('')}
              </div>` : ''}

            <div class="points-stack">
              ${(s.points || []).map(([head, body]) => `
                <div class="point-card">
                  <strong>${esc(head)}</strong>
                  <p>${esc(body)}</p>
                </div>
              `).join('')}
            </div>

            ${s.callout ? `
              <div class="callout-box">
                <span class="callout-label">${esc(s.callout.label || 'KEY INSIGHT')}</span>
                <strong>${esc(s.callout.title || '')}</strong>
                <p>${esc(s.callout.body || '')}</p>
              </div>` : ''}
          </div>

          ${glossaryHtml || figHtml}
        </div>

        <footer class="slide-footer">
          <span>地理學習知識庫｜${esc(deck.title)}（${esc(deck.author)}）</span>
          <span>Slide ${String(num).padStart(2, '0')} / ${String(total).padStart(2, '0')} · 嚴格忠於來源文本</span>
        </footer>
      `;
    }

    // Speaker Notes
    const segments = parseThreePartNotes(s.notes);
    $('speakerNotesBody').innerHTML = segments
      .map((seg) => `<div class="note-segment"><strong>${esc(seg.label)}</strong>${esc(seg.body)}</div>`)
      .join('');
    $('speakerNotesPanel').classList.toggle('hidden', !state.showNotes);
    renderDeckNotesDrawer();
    updateHash(`#deck/${deck.id}/slide-${num}`);
  }

  function renderDeckNotesDrawer() {
    if (!state.currentDeck) return;
    const curSlideNo = state.slideIdx + 1;
    const pinned = state.currentDeckNotes.filter((n) => n.slide_no === curSlideNo);
    const others = state.currentDeckNotes.filter((n) => n.slide_no !== curSlideNo);
    const ordered = [...pinned, ...others];
    const list = $('deckNotesList');
    if (!ordered.length) {
      list.innerHTML = '<p class="hint-text">本書尚無團隊筆記，歡迎新增本頁心得或討論問題。</p>';
      return;
    }
    list.innerHTML = ordered.map((n) => {
      const isHere = n.slide_no === curSlideNo;
      const canDel = state.member?.role === 'admin' || state.member?.id === n.author_key_id;
      return `
        <div class="note-item" style="padding:11px 12px;${isHere ? 'border-color:var(--gold-500);background:#FFFDF7;' : ''}">
          <div class="note-item-head" style="margin-bottom:5px;">
            <span class="note-cat-badge">${esc(NOTE_CAT_LABELS[n.category] || n.category)}</span>
            ${n.slide_no ? `<span class="badge-mini">P${String(n.slide_no).padStart(2, '0')}</span>` : ''}
            <span class="note-author">${esc(n.author_label)}</span>
            ${canDel ? `<button type="button" class="btn btn-danger-outline btn-xs" style="margin-left:auto;" data-del-note="${esc(n.id)}">刪</button>` : ''}
          </div>
          <p class="note-body" style="font-size:13px;">${esc(n.content)}</p>
        </div>
      `;
    }).join('');
  }

  function renderSlideOverview() {
    if (!state.currentDeck) return;
    $('overviewModalTitle').textContent = `${state.currentDeck.title} — 全 ${state.currentDeck.slides.length} 頁架構總覽`;
    $('slideOverviewGrid').innerHTML = state.currentDeck.slides.map((s, i) => `
      <button type="button" class="overview-tile${i === state.slideIdx ? ' current' : ''}" data-go-slide="${i}">
        <span class="overview-num">P${String(i + 1).padStart(2, '0')} · ${esc(s.stage)} (${s.seconds || 40}s)</span>
        <strong>${esc(s.title)}</strong>
      </button>
    `).join('');
    $('slideOverviewModal').classList.remove('hidden');
  }

  /* ---------- 10-Minute Presenter Timer ---------- */
  function fmtTimer(sec) {
    const neg = sec < 0;
    const abs = Math.abs(sec);
    const m = Math.floor(abs / 60);
    const s = abs % 60;
    return `${neg ? '-' : ''}${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  function resetTimer(sec = 600) {
    stopTimer();
    state.timerSeconds = sec;
    $('timerDisplay').textContent = fmtTimer(sec);
    $('timerToggleBtn').classList.remove('running');
  }
  function stopTimer() {
    clearInterval(state.timerHandle);
    state.timerHandle = null;
    state.timerRunning = false;
    $('timerToggleBtn')?.classList.remove('running');
  }
  function toggleTimer() {
    if (state.timerRunning) {
      stopTimer();
    } else {
      state.timerRunning = true;
      $('timerToggleBtn').classList.add('running');
      state.timerHandle = setInterval(() => {
        state.timerSeconds -= 1;
        $('timerDisplay').textContent = fmtTimer(state.timerSeconds);
      }, 1000);
    }
  }

  /* ---------- Self 60-Day Key Rotation ---------- */
  function openSelfRotateModal() {
    const m = state.member;
    if (!m) return;
    $('selfKeyMetaBox').innerHTML = `
      <div><span class="lbl">持有人標籤</span><strong>${esc(m.label)}</strong></div>
      <div><span class="lbl">角色與對象</span><strong>${m.role === 'admin' ? '管理員' : '一般成員'} / ${m.audience === 'personal' ? '個人' : '團隊'}</strong></div>
      <div><span class="lbl">目前金鑰摘要</span><strong style="font-family:var(--font-mono);">${esc(m.key_hint || 'geo_...')}</strong></div>
      <div><span class="lbl">核發日期</span><strong>${esc(fmtDate(m.issued_at))}</strong></div>
      <div><span class="lbl">60 天到期日</span><strong>${esc(fmtDate(m.expires_at))}</strong></div>
      <div><span class="lbl">剩餘有效天數</span><strong>${m.days_remaining} / 60 天</strong></div>
    `;
    $('selfRotateResultBox').classList.add('hidden');
    $('selfRotateResultBox').innerHTML = '';
    $('confirmSelfRotateBtn').disabled = false;
    $('selfRotateModal').classList.remove('hidden');
  }

  async function doSelfRotate() {
    if (!confirm('確定要立即輪替您的存取金鑰？舊金鑰將立即失效，並核發全新 60 天有效金鑰。')) return;
    const btn = $('confirmSelfRotateBtn');
    btn.disabled = true;
    try {
      const res = await api({ action: 'keys.rotate_self' });
      saveStoredKey(res.key, state.remember);
      if (res.member) state.member = res.member;
      renderMemberStatus();
      openSelfRotateModal();
      const box = $('selfRotateResultBox');
      box.innerHTML = `
        <div><strong>✅ 已完成 60 天金鑰輪替！</strong>舊金鑰已作廢，本裝置已自動切換至新金鑰，效期至 <strong>${esc(fmtDate(state.member?.expires_at))}</strong>。</div>
        <div style="margin-top:4px;">請務必立即複製並妥善保存（此金鑰僅顯示一次）：</div>
        <div class="key-code-row">
          <code>${esc(res.key)}</code>
          <button type="button" class="btn btn-primary btn-xs" data-copy-text="${esc(res.key)}">複製新金鑰</button>
        </div>
      `;
      box.classList.remove('hidden');
      showToast('60 天金鑰輪替成功！請立即複製備份新金鑰。');
    } catch (err) {
      showToast('輪替失敗：' + err.message, true);
      btn.disabled = false;
    }
  }

  /* ---------- Admin Console (Keys, Audit, Book JSON Expansion) ---------- */
  async function openAdminModal(initialTab = 'keys') {
    if (state.member?.role !== 'admin') return;
    $('adminModal').classList.remove('hidden');
    switchAdminTab(initialTab);
    await refreshAdminConsole();
  }

  function switchAdminTab(tabName) {
    document.querySelectorAll('.admin-tab').forEach((b) =>
      b.classList.toggle('active', b.dataset.tab === tabName));
    $('adminTabKeys').classList.toggle('hidden', tabName !== 'keys');
    $('adminTabAudit').classList.toggle('hidden', tabName !== 'audit');
    $('adminTabExpand').classList.toggle('hidden', tabName !== 'expand');
  }

  async function refreshAdminConsole() {
    try {
      const res = await api({ action: 'keys.list' });
      const statusMap = {
        active: '使用中', due_soon: '即將到期', urgent: '緊急輪替', expired: '已逾 60 天', revoked: '已撤銷',
      };
      $('adminKeysTableBody').innerHTML = (res.keys || []).map((k) => {
        const isAlive = !k.revoked_at;
        const isSelf = k.id === state.member?.id;
        return `
          <tr>
            <td><strong>${esc(k.label)}</strong>${isSelf ? ' <span class="badge-mini">目前登入</span>' : ''}</td>
            <td>${k.role === 'admin' ? '管理員' : '團隊成員'} · ${k.audience === 'personal' ? '個人' : '團隊'}</td>
            <td style="font-family:var(--font-mono);font-size:12px;">${esc(k.key_hint || '—')}</td>
            <td>
              <span class="status-badge status-${esc(k.status)}">${esc(statusMap[k.status] || k.status)}</span>
              <div style="font-size:11.5px;color:var(--ink-500);margin-top:2px;">
                ${k.revoked_at ? `撤銷於 ${fmtDate(k.revoked_at)}` : `剩 ${k.days_remaining} 天（至 ${fmtDate(k.expires_at)}）`}
              </div>
            </td>
            <td style="font-size:12px;color:var(--ink-500);">
              ${k.last_used_at ? fmtDateTime(k.last_used_at) : '尚未使用'}<br>共 ${k.usage_count || 0} 次
            </td>
            <td>
              ${isAlive ? `
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <button type="button" class="btn btn-outline btn-xs" data-admin-rotate="${esc(k.id)}" data-label="${esc(k.label)}">輪替 +60天</button>
                  <button type="button" class="btn btn-danger-outline btn-xs" data-admin-revoke="${esc(k.id)}" data-label="${esc(k.label)}">撤銷</button>
                </div>` : '<span class="hint-text">—</span>'}
            </td>
          </tr>
        `;
      }).join('');

      $('adminAuditTableBody').innerHTML = (res.logs || []).map((l) => `
        <tr>
          <td style="font-family:var(--font-mono);font-size:12px;">${esc(fmtDateTime(l.created_at))}</td>
          <td><strong>${esc(l.actor_label)}</strong></td>
          <td>${esc(EVENT_LABELS[l.event_type] || l.event_type)}</td>
          <td>${esc(l.target_label || '—')}</td>
        </tr>
      `).join('');
    } catch (err) {
      showToast('讀取管理後台資料失敗：' + err.message, true);
    }
  }

  function revealAdminKey(title, keyValue) {
    const box = $('adminNewKeyReveal');
    box.innerHTML = `
      <div><strong>✅ ${esc(title)}</strong>（60 天有效，此明文金鑰僅顯示一次，請立即複製交付）：</div>
      <div class="key-code-row">
        <code>${esc(keyValue)}</code>
        <button type="button" class="btn btn-primary btn-xs" data-copy-text="${esc(keyValue)}">複製金鑰</button>
      </div>
    `;
    box.classList.remove('hidden');
  }

  /* ---------- Hash Routing ---------- */
  function updateHash(h) {
    if (location.hash !== h) history.replaceState(null, '', h);
  }
  function handleHashRoute() {
    const m = location.hash.match(/^#deck\/([a-z0-9-]+)(?:\/slide-(\d+))?$/);
    if (m) {
      openDeck(m[1], m[2] ? Number(m[2]) : 1);
    }
  }

  /* ---------- Event Wiring ---------- */
  function bindEvents() {
    $('toggleKeyVisBtn').addEventListener('click', () => {
      const inp = $('accessKeyInput');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });

    $('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const key = $('accessKeyInput').value.trim();
      const remember = $('rememberKeyChk').checked;
      const btn = $('loginSubmitBtn');
      const errBox = $('gateErrorBox');
      errBox.classList.add('hidden');
      btn.disabled = true;
      try {
        await enterApp(key, remember, true);
        $('accessKeyInput').value = '';
        showToast(`歡迎回來，${state.member?.label || ''}！`);
      } catch (err) {
        errBox.textContent = mapAuthError(err);
        errBox.classList.remove('hidden');
      } finally {
        btn.disabled = false;
      }
    });

    $('logoutBtn').addEventListener('click', () => {
      saveStoredKey('', false);
      state.member = null;
      state.catalog = [];
      state.currentDeck = null;
      updateHash('#');
      showGate('您已安全登出地理學習知識庫。');
    });

    $('brandHomeBtn').addEventListener('click', () => {
      if (state.currentDeck) closeDeckToPortal();
      else window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    // Portal search & chips
    $('portalSearchInput').addEventListener('input', (e) => handlePortalSearchInput(e.target.value));
    $('portalSearchClear').addEventListener('click', () => {
      $('portalSearchInput').value = '';
      handlePortalSearchInput('');
    });
    $('closeSearchResultsBtn').addEventListener('click', () => {
      $('portalSearchInput').value = '';
      handlePortalSearchInput('');
    });
    $('quickSearchChips').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-q]');
      if (!btn) return;
      $('portalSearchInput').value = btn.dataset.q;
      handlePortalSearchInput(btn.dataset.q);
      $('portalSearchResultsSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // Ctrl+K Global Search Modal
    const openSearchModal = () => {
      $('searchModal').classList.remove('hidden');
      const inp = $('modalSearchInput');
      inp.focus();
      inp.select();
      renderSearchHits($('modalSearchResults'), searchCatalog(inp.value), inp.value);
    };
    $('openSearchModalBtn').addEventListener('click', openSearchModal);
    $('modalSearchInput').addEventListener('input', (e) => {
      renderSearchHits($('modalSearchResults'), searchCatalog(e.target.value), e.target.value);
    });
    $('searchModal').addEventListener('click', (e) => {
      if (e.target.id === 'searchModal') $('searchModal').classList.add('hidden');
    });

    // Pillar tabs
    $('pillarTabs').addEventListener('click', (e) => {
      const tab = e.target.closest('.pillar-tab');
      if (!tab) return;
      state.activePillar = tab.dataset.pillar;
      document.querySelectorAll('.pillar-tab').forEach((b) =>
        b.classList.toggle('active', b === tab));
      renderBooksGrid();
    });

    // Portal Note Composer
    $('portalNoteForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const deck_id = $('portalNoteDeck').value;
      const category = $('portalNoteCategory').value;
      const slideVal = $('portalNoteSlide').value.trim();
      const content = $('portalNoteContent').value.trim();
      if (!deck_id || !content) return;
      try {
        await api({
          action: 'notes.create',
          deck_id, category,
          slide_no: slideVal ? Number(slideVal) : null,
          content,
        });
        $('portalNoteContent').value = '';
        $('portalNoteSlide').value = '';
        showToast('團隊共學筆記已同步至 Supabase！');
        await loadAllNotes();
      } catch (err) {
        showToast('發布筆記失敗：' + err.message, true);
      }
    });

    // Deck Theatre controls
    $('backToPortalBtn').addEventListener('click', closeDeckToPortal);
    $('prevSlideBtn').addEventListener('click', () => {
      if (state.currentDeck && state.slideIdx > 0) { state.slideIdx -= 1; renderCurrentSlide(); }
    });
    $('nextSlideBtn').addEventListener('click', () => {
      if (state.currentDeck && state.slideIdx < state.currentDeck.slides.length - 1) {
        state.slideIdx += 1; renderCurrentSlide();
      }
    });
    $('timerToggleBtn').addEventListener('click', toggleTimer);
    $('toggleOverviewBtn').addEventListener('click', renderSlideOverview);
    $('closeOverviewBtn').addEventListener('click', () => $('slideOverviewModal').classList.add('hidden'));
    $('slideOverviewModal').addEventListener('click', (e) => {
      if (e.target.id === 'slideOverviewModal') $('slideOverviewModal').classList.add('hidden');
    });
    $('toggleNotesBtn').addEventListener('click', () => {
      state.showNotes = !state.showNotes;
      $('toggleNotesBtn').classList.toggle('active', state.showNotes);
      $('speakerNotesPanel').classList.toggle('hidden', !state.showNotes);
    });
    $('toggleDeckCommentsBtn').addEventListener('click', () => {
      $('deckCommentsDrawer').classList.toggle('hidden');
    });
    $('closeCommentsDrawerBtn').addEventListener('click', () => {
      $('deckCommentsDrawer').classList.add('hidden');
    });
    $('toggleFullscreenBtn').addEventListener('click', () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
      else document.exitFullscreen?.();
    });

    $('deckNoteForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.currentDeck) return;
      const category = $('deckNoteCategory').value;
      const content = $('deckNoteContent').value.trim();
      if (!content) return;
      try {
        const res = await api({
          action: 'notes.create',
          deck_id: state.currentDeck.id,
          slide_no: state.slideIdx + 1,
          category, content,
        });
        state.currentDeckNotes.unshift(res.note);
        $('deckNoteContent').value = '';
        renderDeckNotesDrawer();
        showToast(`已儲存第 ${state.slideIdx + 1} 頁團隊筆記！`);
      } catch (err) {
        showToast('儲存筆記失敗：' + err.message, true);
      }
    });

    // Self-rotation & Admin Console
    $('keyStatusPill').addEventListener('click', openSelfRotateModal);
    $('bannerRotateBtn').addEventListener('click', openSelfRotateModal);
    $('closeSelfRotateBtn').addEventListener('click', () => $('selfRotateModal').classList.add('hidden'));
    $('cancelSelfRotateBtn').addEventListener('click', () => $('selfRotateModal').classList.add('hidden'));
    $('confirmSelfRotateBtn').addEventListener('click', doSelfRotate);

    $('openAdminConsoleBtn').addEventListener('click', () => openAdminModal('keys'));
    $('closeAdminModalBtn').addEventListener('click', () => $('adminModal').classList.add('hidden'));
    document.querySelectorAll('.admin-tab').forEach((b) =>
      b.addEventListener('click', () => switchAdminTab(b.dataset.tab)));

    $('issueKeyForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const label = $('newKeyLabel').value.trim();
      const audience = $('newKeyAudience').value;
      const role = $('newKeyRole').value;
      if (!label) return;
      try {
        const res = await api({ action: 'keys.issue', label, audience, role });
        $('newKeyLabel').value = '';
        revealAdminKey(`已為「${label}」發行新金鑰`, res.key);
        showToast(`已成功發行 60 天新金鑰：${label}`);
        await refreshAdminConsole();
      } catch (err) {
        showToast('發行金鑰失敗：' + err.message, true);
      }
    });

    // Expand New Book JSON
    $('deckJsonFileInput').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      $('deckJsonTextarea').value = await f.text();
    });
    $('loadSampleDeckJsonBtn').addEventListener('click', () => {
      $('deckJsonTextarea').value = JSON.stringify({
        id: 'new-geography-book',
        pillar: 'G2',
        pillar_name: '地緣政治與大國博弈',
        kind: '書籍精讀',
        title: '《範例：地理的囚徒》',
        subtitle: '十張地圖看懂全球政治與大國宿命',
        author: '作者姓名',
        publisher: '出版社',
        date: new Date().toISOString().slice(0, 10),
        audience: ['personal', 'team'],
        tags: ['地緣政治', '大國博弈'],
        cover_image: 'assets/images/cover-heyi-shijie.jpg',
        core_thesis: '一句話核心主張...',
        summary: '書籍摘要...',
        slides: [{
          layout: 'cover',
          stage: '封面',
          title: '全書一句話核心主張',
          metrics: [{ value: '10 分鐘', label: '完整導讀' }],
          notes: '① 本頁結論：...\n② 補充說明：...\n③ 下一頁轉場：...',
          seconds: 30,
        }],
      }, null, 2);
    });
    $('upsertDeckBtn').addEventListener('click', async () => {
      const fb = $('expandFeedbackBox');
      fb.classList.add('hidden');
      try {
        const parsed = JSON.parse($('deckJsonTextarea').value);
        const res = await api({ action: 'decks.upsert', deck: parsed });
        fb.className = 'alert-box alert-ok';
        fb.textContent = `✅ 簡報「${res.upserted}」（共 ${res.slides} 頁）已發布至 Supabase 並同步至首頁書庫與關鍵字搜尋索引！`;
        fb.classList.remove('hidden');
        const cat = await api({ action: 'catalog' });
        state.catalog = cat.decks || [];
        renderPortalStats();
        renderBooksGrid();
        populateNoteDeckSelect();
      } catch (err) {
        fb.className = 'alert-box alert-error';
        fb.textContent = `發布失敗：${err.message}`;
        fb.classList.remove('hidden');
      }
    });

    // Lightbox
    $('closeLightboxBtn').addEventListener('click', () => $('lightboxModal').classList.add('hidden'));
    $('lightboxModal').addEventListener('click', (e) => {
      if (e.target.id === 'lightboxModal') $('lightboxModal').classList.add('hidden');
    });

    // Global delegated clicks
    document.body.addEventListener('click', async (e) => {
      const openDeckBtn = e.target.closest('[data-open-deck]');
      if (openDeckBtn) {
        openDeck(openDeckBtn.dataset.openDeck, Number(openDeckBtn.dataset.slide || 1));
        return;
      }
      const jumpBtn = e.target.closest('[data-jump-deck]');
      if (jumpBtn) {
        $('searchModal').classList.add('hidden');
        openDeck(jumpBtn.dataset.jumpDeck, Number(jumpBtn.dataset.jumpSlide || 1));
        return;
      }
      const goSlideBtn = e.target.closest('[data-go-slide]');
      if (goSlideBtn && state.currentDeck) {
        state.slideIdx = Number(goSlideBtn.dataset.goSlide);
        $('slideOverviewModal').classList.add('hidden');
        renderCurrentSlide();
        return;
      }
      const openExpandBtn = e.target.closest('[data-open-expand]');
      if (openExpandBtn) {
        openAdminModal('expand');
        return;
      }
      const copyBtn = e.target.closest('[data-copy-text]');
      if (copyBtn) {
        await navigator.clipboard?.writeText(copyBtn.dataset.copyText);
        showToast('已複製金鑰至剪貼簿！');
        return;
      }
      const delNoteBtn = e.target.closest('[data-del-note]');
      if (delNoteBtn) {
        if (!confirm('確定要刪除此則筆記？')) return;
        const id = delNoteBtn.dataset.delNote;
        try {
          await api({ action: 'notes.delete', id });
          state.allNotes = state.allNotes.filter((n) => n.id !== id);
          state.currentDeckNotes = state.currentDeckNotes.filter((n) => n.id !== id);
          renderPortalNotes();
          renderDeckNotesDrawer();
          $('statNotes').textContent = `${state.allNotes.length} 則`;
          showToast('已刪除筆記。');
        } catch (err) {
          showToast('刪除失敗：' + err.message, true);
        }
        return;
      }
      const rotBtn = e.target.closest('[data-admin-rotate]');
      if (rotBtn) {
        const lbl = rotBtn.dataset.label;
        if (!confirm(`確定要為「${lbl}」輪替 60 天新金鑰？舊金鑰將立即失效。`)) return;
        try {
          const res = await api({ action: 'keys.rotate', id: rotBtn.dataset.adminRotate });
          if (res.self && res.key) {
            saveStoredKey(res.key, state.remember);
            const sess = await api({ action: 'session' });
            state.member = sess.member;
            renderMemberStatus();
          }
          revealAdminKey(`已為「${lbl}」完成 60 天輪替`, res.key);
          showToast(`已完成「${lbl}」金鑰輪替！`);
          await refreshAdminConsole();
        } catch (err) {
          showToast('輪替失敗：' + err.message, true);
        }
        return;
      }
      const revBtn = e.target.closest('[data-admin-revoke]');
      if (revBtn) {
        const lbl = revBtn.dataset.label;
        if (!confirm(`確定要永久撤銷「${lbl}」的存取金鑰？`)) return;
        try {
          await api({ action: 'keys.revoke', id: revBtn.dataset.adminRevoke });
          showToast(`已撤銷「${lbl}」金鑰。`);
          await refreshAdminConsole();
        } catch (err) {
          showToast('撤銷失敗（若為最後一把有效管理員金鑰將無法撤銷）', true);
        }
        return;
      }
      const lbImg = e.target.closest('[data-lightbox-img]');
      if (lbImg) {
        $('lightboxContent').innerHTML = `<img src="${esc(lbImg.dataset.lightboxImg)}" alt="">`;
        $('lightboxCaption').textContent = lbImg.dataset.lightboxCap || '';
        $('lightboxModal').classList.remove('hidden');
        return;
      }
      const lbSvg = e.target.closest('[data-lightbox-svg]');
      if (lbSvg) {
        const svgEl = lbSvg.querySelector('svg');
        if (svgEl) {
          $('lightboxContent').innerHTML = svgEl.outerHTML;
          $('lightboxCaption').textContent = lbSvg.dataset.lightboxCap || '';
          $('lightboxModal').classList.remove('hidden');
        }
      }
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (state.member) openSearchModal();
        return;
      }
      if (e.key === 'Escape') {
        ['searchModal', 'slideOverviewModal', 'selfRotateModal', 'adminModal', 'lightboxModal']
          .forEach((id) => $(id)?.classList.add('hidden'));
        return;
      }
      if (!state.currentDeck) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        if (state.slideIdx < state.currentDeck.slides.length - 1) { state.slideIdx += 1; renderCurrentSlide(); }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (state.slideIdx > 0) { state.slideIdx -= 1; renderCurrentSlide(); }
      } else if (e.key.toLowerCase() === 'n') {
        $('toggleNotesBtn').click();
      } else if (e.key.toLowerCase() === 't') {
        toggleTimer();
      } else if (e.key.toLowerCase() === 'g') {
        renderSlideOverview();
      } else if (e.key.toLowerCase() === 'c') {
        $('toggleDeckCommentsBtn').click();
      } else if (e.key.toLowerCase() === 'f') {
        $('toggleFullscreenBtn').click();
      }
    });
  }

  /* ---------- Bootstrap ---------- */
  async function init() {
    bindEvents();
    const saved = loadStoredKey();
    if (!saved) { showGate(); return; }
    try {
      await enterApp(saved, state.remember, false);
    } catch (err) {
      saveStoredKey('', false);
      showGate(mapAuthError(err));
    }
  }

  init();
})();
