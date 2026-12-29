(function () {
  'use strict';

  const { GAMES, STRATEGIES, analyze, recommend, nextDrawDate, pad } = window.LotteryModel;
  const mainContent = document.getElementById('main-content');
  const syncButton = document.getElementById('sync-button');
  const health = document.getElementById('data-health');
  const modalBackdrop = document.getElementById('modal-backdrop');
  const modalContent = document.getElementById('modal-content');
  const installButton = document.getElementById('install-button');
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  let deferredInstallPrompt = null;

  const storage = {
    get(key, fallback) {
      try {
        const value = localStorage.getItem('shuxuan:' + key);
        return value ? JSON.parse(value) : fallback;
      } catch (_) { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem('shuxuan:' + key, JSON.stringify(value)); } catch (_) { /* 隐私模式下仅保留当前会话 */ }
    }
  };

  const state = {
    view: 'home',
    game: storage.get('game', 'ssq'),
    strategy: storage.get('strategy', 'balanced'),
    sampleSize: storage.get('sampleSize', 100),
    data: { ssq: null, dlt: null },
    errors: {},
    models: {},
    activeIndex: { ssq: 0, dlt: 0 },
    favorites: storage.get('favorites', []),
    history: storage.get('history', []),
    savedTab: 'favorites',
    drawRows: 20,
    loading: true,
    syncing: false,
    fetching: false,
    lastDay: localDateKey(new Date())
  };

  function icon(name) {
    return '<svg aria-hidden="true"><use href="#i-' + name + '"/></svg>';
  }

  function localDateKey(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }

  function formatNumber(value) {
    return new Intl.NumberFormat('zh-CN').format(value);
  }

  function formatDate(dateText, withYear) {
    const parts = dateText.slice(0, 10).split('-');
    return (withYear ? parts[0] + '年' : '') + Number(parts[1]) + '月' + Number(parts[2]) + '日';
  }

  function formatDateTime(isoText) {
    if (!isoText) return '未知';
    const date = new Date(isoText);
    if (Number.isNaN(date.getTime())) return isoText;
    return date.getMonth() + 1 + '月' + date.getDate() + '日 ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  }

  function nextDrawText(game) {
    const next = nextDrawDate(game, new Date());
    if (!next) return '待官方公告';
    const today = new Date();
    const isToday = localDateKey(next) === localDateKey(today);
    return (isToday ? '今天' : (next.getMonth() + 1) + '月' + next.getDate() + '日') + ' 周' + weekdays[next.getDay()];
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>'"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]);
  }

  function gameSwitch(activeGame) {
    return '<div class="game-switch" role="tablist" aria-label="选择彩种">' + Object.values(GAMES).map(game =>
      '<button class="game-option ' + (activeGame === game.id ? 'active' : '') + '" data-game="' + game.id + '" role="tab" aria-selected="' + (activeGame === game.id) + '">' +
      '<i class="game-dot"></i><strong>' + game.name + '</strong><small>' + game.en + '</small></button>'
    ).join('') + '</div>';
  }

  function ball(number, type, size, stat) {
    const tooltip = stat ? '近样本出现 ' + stat.count + ' 次，近期频率 ' + (stat.recentRate * 100).toFixed(1) + '%，当前遗漏 ' + stat.omission + ' 期' : '';
    return '<span class="lottery-ball ' + (type === 'special' ? 'special ' : '') + (size || '') + '" ' + (tooltip ? 'title="' + tooltip + '"' : '') + '>' + pad(number) + '</span>';
  }

  function ballRow(numbers, size, stats) {
    const config = GAMES[numbers.game || state.game];
    const main = numbers.main.map(number => {
      const stat = stats ? stats.mainStats.find(item => item.number === number) : null;
      return ball(number, 'main', size, stat);
    }).join('');
    const special = numbers.special.map(number => {
      const stat = stats ? stats.specialStats.find(item => item.number === number) : null;
      return ball(number, 'special', size, stat);
    }).join('');
    return '<div class="ball-row" aria-label="' + config.name + '号码">' + main + '<i class="ball-separator"></i>' + special + '</div>';
  }

  function pageHeading(eyebrow, title, subtitle, showDate) {
    const now = new Date();
    return '<div class="page-heading"><div><p class="eyebrow">' + eyebrow + '</p><h1>' + title + '</h1><p class="subtitle">' + subtitle + '</p></div>' +
      (showDate ? '<div class="date-block">' + icon('calendar') + '<div><strong>' + (now.getMonth() + 1) + '月' + now.getDate() + '日 · 周' + weekdays[now.getDay()] + '</strong><span>每日检查官方开奖更新</span></div></div>' : '') + '</div>';
  }

  function getModel(game) {
    const data = state.data[game];
    if (!data) return null;
    const key = [data.draws[0].issue, state.strategy, state.sampleSize, data.draws.length].join(':');
    if (!state.models[game] || state.models[game].key !== key) {
      const analysis = analyze(data.draws, game, state.sampleSize);
      const items = recommend(data.draws, game, { strategy: state.strategy, sampleSize: state.sampleSize, count: 3 });
      state.models[game] = { key, analysis, items };
      state.activeIndex[game] = 0;
      addHistory(game, items, analysis);
    }
    return state.models[game];
  }

  function addHistory(game, items, analysis) {
    const id = [game, analysis.latestIssue, state.strategy, analysis.sampleSize].join(':');
    if (state.history.some(record => record.id === id)) return;
    state.history.unshift({
      id,
      game,
      createdAt: new Date().toISOString(),
      basis: { issue: analysis.latestIssue, date: analysis.latestDate, sampleSize: analysis.sampleSize, strategy: state.strategy },
      items: items.map(item => ({ id: item.id, main: item.main, special: item.special, stats: item.stats }))
    });
    state.history = state.history.slice(0, 50);
    storage.set('history', state.history);
  }

  function renderHome() {
    const game = state.game;
    const config = GAMES[game];
    if (!state.data[game]) return renderDataError(game);
    const model = getModel(game);
    const analysis = model.analysis;
    const activeIndex = Math.min(state.activeIndex[game], model.items.length - 1);
    const current = model.items[activeIndex];
    const latest = state.data[game].draws[0];
    const favorite = state.favorites.some(item => item.id === current.id);
    const staleNotice = state.data[game].stale ? '<div class="science-note">' + icon('info') + '<p><strong>当前为离线缓存。</strong>暂时无法连接官方接口，页面仍使用 ' + formatDateTime(state.data[game].fetchedAt) + ' 同步的数据。</p></div>' : '';

    return '<section class="view home-view">' +
      pageHeading('DAILY STATISTICAL PICK', '用数据，理性选一组。', '不预测运气，只呈现 ' + analysis.sampleSize + ' 期真实开奖里的统计特征。', true) +
      gameSwitch(game) + staleNotice +
      '<div class="content-grid"><div class="primary-column">' +
        '<article class="card recommendation-card">' +
          '<div class="recommendation-top"><div><p class="card-kicker">' + config.name + ' · 数据截至第 ' + latest.issue + ' 期</p><h2>今日参考 · 第 ' + pad(activeIndex + 1) + ' 组</h2></div><span class="reference-badge">' + icon('check') + '确定性计算</span></div>' +
          '<div class="number-stage"><div class="number-group-label"><span>' + config.mainName + ' ' + config.mainCount + ' 个 + ' + config.specialName + ' ' + config.specialCount + ' 个</span><span>DATA-DRIVEN</span></div>' +
            '<div class="main-number-line">' + current.main.map(number => ball(number, 'main', '', analysis.mainStats.find(item => item.number === number))).join('') + '<i class="ball-separator"></i>' + current.special.map(number => ball(number, 'special', '', analysis.specialStats.find(item => item.number === number))).join('') + '</div>' +
            '<p class="number-caption">非随机生成 · 同一数据与参数得到同一结果</p></div>' +
          '<div class="combination-stats">' +
            '<div class="stat-item"><span>' + config.mainName + '和值</span><strong>' + current.stats.sum + '</strong></div>' +
            '<div class="stat-item"><span>奇偶比</span><strong>' + current.stats.oddText + '</strong></div>' +
            '<div class="stat-item"><span>三区比</span><strong>' + current.stats.zoneText + '</strong></div>' +
            '<div class="stat-item"><span>跨度</span><strong>' + current.stats.span + '</strong></div></div>' +
          '<div class="recommendation-actions">' +
            '<button class="button favorite ' + (favorite ? 'active' : '') + '" data-favorite-current="true">' + icon('heart') + (favorite ? '已收藏' : '收藏') + '</button>' +
            '<button class="button soft" data-copy-current="true">' + icon('copy') + '复制号码</button>' +
            '<button class="button primary" data-evidence-current="true">' + icon('chart') + '查看依据</button></div>' +
        '</article>' +
        '<div class="section-heading"><h2>其他统计参考</h2><span>降低组间重复度后的候选组合</span></div>' +
        '<div class="alternative-list">' + model.items.map((item, index) => index === activeIndex ? '' :
          '<button class="alternative-item" data-select-index="' + index + '"><span class="alternative-index">' + pad(index + 1) + '</span>' + ballRow(item, 'small') + icon('chevron') + '</button>'
        ).join('') + '</div>' +
      '</div><aside class="side-column">' +
        '<section class="card strategy-card"><div class="card-heading"><h2>选号策略</h2>' + icon('sliders') + '</div>' +
          '<div class="strategy-options">' + Object.values(STRATEGIES).map(strategy =>
            '<button class="strategy-option ' + (state.strategy === strategy.id ? 'active' : '') + '" data-strategy="' + strategy.id + '"><i class="radio-mark"></i><span class="strategy-copy"><strong>' + strategy.name + '</strong><small>' + strategy.description + '</small></span></button>'
          ).join('') + '</div>' +
          '<div class="sample-control"><label>历史样本范围<select id="sample-size" aria-label="历史样本范围">' + [30, 50, 100].map(size => '<option value="' + size + '" ' + (state.sampleSize === size ? 'selected' : '') + '>近 ' + size + ' 期</option>').join('') + '</select></label></div>' +
        '</section>' +
        '<section class="card latest-card"><div class="card-heading"><h2>最新官方开奖</h2><span class="reference-badge">已核验</span></div>' +
          '<div class="latest-meta"><strong>第 ' + latest.issue + ' 期</strong><span>·</span><span>' + formatDate(latest.date, true) + '</span></div>' +
          '<div class="latest-numbers">' + ballRow(latest, 'small') + '</div>' +
          '<p class="updated-line">' + icon('clock') + '下期开奖：' + nextDrawText(game) + ' · ' + config.drawTime + '</p>' +
          '<p class="updated-line">' + icon('database') + '同步于 ' + formatDateTime(state.data[game].fetchedAt) + ' · 共 ' + state.data[game].draws.length + ' 期</p>' +
          '<a class="official-link" href="' + config.sourceUrl + '" target="_blank" rel="noopener noreferrer">前往官方开奖页核对' + icon('external') + '</a>' +
        '</section>' +
      '</aside></div>' +
      '<div class="science-note">' + icon('shield') + '<p><strong>关于“科学预测”：</strong>每次开奖相互独立，所有合法组合的单注一等奖理论概率均约为 <strong>1 / ' + formatNumber(config.headPrizeOdds) + '</strong>。冷热、遗漏与结构分仅用于描述历史和排序，不会提高中奖概率。未满 18 岁禁止购彩，请理性量力而行。</p></div>' +
    '</section>';
  }

  function frequencyChart(stats, special) {
    const top = stats.slice(0, 8);
    const max = Math.max(...top.map(stat => stat.count), 1);
    return '<div class="frequency-list">' + top.map(stat =>
      '<div class="frequency-item"><span class="frequency-number ' + (special ? 'special' : '') + '">' + pad(stat.number) + '</span><div class="bar-track"><div class="bar-fill ' + (special ? 'special' : '') + '" style="width:' + Math.max(4, stat.count / max * 100).toFixed(1) + '%"></div></div><span class="frequency-value">' + stat.count + ' 次</span></div>'
    ).join('') + '</div>';
  }

  function renderDraws() {
    const game = state.game;
    const config = GAMES[game];
    if (!state.data[game]) return renderDataError(game);
    const model = getModel(game);
    const analysis = model.analysis;
    const data = state.data[game];
    const latest = data.draws[0];
    const longestOmission = analysis.mainStats.slice().sort((a, b) => b.omission - a.omission || a.number - b.number)[0];
    const visibleDraws = data.draws.slice(0, state.drawRows);

    return '<section class="view draws-view">' +
      pageHeading('OFFICIAL DRAW ARCHIVE', '开奖数据中心', '来自官方接口的真实历史开奖，自动同步并保留本地缓存。', false) +
      gameSwitch(game) +
      '<section class="card latest-draw-banner"><div><p class="card-kicker">LATEST OFFICIAL RESULT</p><h2>第 ' + latest.issue + ' 期开奖号码</h2><p>' + formatDate(latest.date, true) + ' · 数据来源：' + data.source + '</p></div>' + ballRow(latest, '') + '</section>' +
      '<div class="data-overview">' +
        '<article class="overview-card"><i class="overview-icon">' + icon('database') + '</i><span>统计样本</span><strong>' + analysis.sampleSize + ' 期</strong><small>缓存共 ' + data.draws.length + ' 期真实数据</small></article>' +
        '<article class="overview-card"><i class="overview-icon">' + icon('chart') + '</i><span>样本高频' + config.mainName + '</span><strong>' + analysis.hotMain.slice(0, 3).map(stat => pad(stat.number)).join(' · ') + '</strong><small>仅描述样本内出现次数</small></article>' +
        '<article class="overview-card"><i class="overview-icon">' + icon('clock') + '</i><span>当前最长遗漏</span><strong>' + pad(longestOmission.number) + ' · ' + longestOmission.omission + ' 期</strong><small>遗漏不代表下期更易出现</small></article>' +
        '<article class="overview-card"><i class="overview-icon">' + icon('calendar') + '</i><span>下期开奖</span><strong>' + nextDrawText(game) + '</strong><small>开奖时间 ' + config.drawTime + '</small></article></div>' +
      '<div class="analysis-grid">' +
        '<section class="card chart-card"><div class="card-heading"><h2>' + config.mainName + '频率排行</h2><span class="card-kicker">近 ' + analysis.sampleSize + ' 期</span></div><div class="chart-legend"><span><i></i>出现次数</span><span>理论每期出现率 ' + (config.mainCount / config.mainMax * 100).toFixed(1) + '%</span></div>' + frequencyChart(analysis.hotMain, false) + '</section>' +
        '<section class="card chart-card"><div class="card-heading"><h2>' + config.specialName + '频率排行</h2><span class="card-kicker">近 ' + analysis.sampleSize + ' 期</span></div><div class="chart-legend"><span><i></i>出现次数</span><span>理论每期出现率 ' + (config.specialCount / config.specialMax * 100).toFixed(1) + '%</span></div>' + frequencyChart(analysis.hotSpecial, true) + '</section></div>' +
      '<section class="card history-card"><div class="card-heading"><div><h2>历史开奖记录</h2><p>最新同步：' + formatDateTime(data.fetchedAt) + (data.stale ? ' · 离线缓存' : '') + '</p></div><a class="text-button" href="' + config.sourceUrl + '" target="_blank" rel="noopener noreferrer">官方来源' + icon('external') + '</a></div>' +
        '<div class="table-wrap"><table class="draw-table"><thead><tr><th>期号</th><th>开奖日期</th><th>开奖号码</th></tr></thead><tbody>' +
          visibleDraws.map(draw => '<tr><td class="issue-code">第 ' + draw.issue + ' 期</td><td class="draw-date">' + formatDate(draw.date, true) + '</td><td>' + ballRow(draw, 'tiny') + '</td></tr>').join('') +
        '</tbody></table></div>' +
        (state.drawRows < data.draws.length ? '<div class="table-footer"><button class="button soft" data-load-more="true">显示更多记录' + icon('arrow') + '</button></div>' : '') +
      '</section>' +
      '<div class="science-note">' + icon('info') + '<p>开奖结果通常在开奖日晚间更新。若官方尚未公布，本应用不会提前生成或填充所谓“当日开奖号码”；同步时间与缓存状态均公开显示。</p></div>' +
    '</section>';
  }

  function renderSaved() {
    const favoriteContent = state.favorites.length ? '<div class="saved-list">' + state.favorites.map(item => {
      const config = GAMES[item.game];
      return '<article class="card saved-card"><div class="saved-info"><div class="saved-meta"><span class="game-label ' + item.game + '">' + config.name + '</span><span>数据截至第 ' + item.basis.issue + ' 期</span><span>·</span><span>' + STRATEGIES[item.basis.strategy].name + '</span></div>' + ballRow(item, 'small') + '</div><div class="saved-actions"><button class="icon-button" data-copy-favorite="' + escapeHtml(item.id) + '" title="复制号码" aria-label="复制收藏号码">' + icon('copy') + '</button><button class="icon-button" data-remove-favorite="' + escapeHtml(item.id) + '" title="取消收藏" aria-label="取消收藏">' + icon('trash') + '</button></div></article>';
    }).join('') + '</div>' : emptyState('heart', '还没有收藏号码', '在今日推荐中点击“收藏”，即可把参考组合保存在本机。', '去看今日推荐');

    const historyContent = state.history.length ? '<div class="saved-list">' + state.history.map(record => {
      const config = GAMES[record.game];
      return '<article class="card record-card"><div class="record-head"><div><h3><span class="game-label ' + record.game + '">' + config.name + '</span></h3><p>基于第 ' + record.basis.issue + ' 期 · 近 ' + record.basis.sampleSize + ' 期 · ' + STRATEGIES[record.basis.strategy].name + '</p></div><span class="card-kicker">' + formatDateTime(record.createdAt) + '</span></div><div class="record-sets">' + record.items.map((item, index) => '<div class="record-set"><span>组合 ' + pad(index + 1) + '</span>' + ballRow(item, 'tiny') + '</div>').join('') + '</div></article>';
    }).join('') + '</div>' : emptyState('clock', '暂无生成记录', '切换彩种、策略或样本范围后，会自动保存本次统计结果。', '生成今日参考');

    return '<section class="view saved-view">' +
      pageHeading('YOUR LOCAL COLLECTION', '我的收藏', '收藏与生成记录仅保存在当前浏览器，不上传任何个人数据。', false) +
      '<div class="saved-tabs"><button class="saved-tab ' + (state.savedTab === 'favorites' ? 'active' : '') + '" data-saved-tab="favorites">已收藏<span>' + state.favorites.length + '</span></button><button class="saved-tab ' + (state.savedTab === 'history' ? 'active' : '') + '" data-saved-tab="history">生成记录<span>' + state.history.length + '</span></button></div>' +
      (state.savedTab === 'favorites' ? favoriteContent : historyContent) +
    '</section>';
  }

  function emptyState(iconName, title, copy, action) {
    return '<div class="empty-state"><div><i class="empty-icon">' + icon(iconName) + '</i><h2>' + title + '</h2><p>' + copy + '</p><button class="button primary" data-view="home">' + action + icon('arrow') + '</button></div></div>';
  }

  function renderModel() {
    const config = GAMES[state.game];
    const data = state.data[state.game];
    const sample = data ? data.draws.length : 0;
    return '<section class="view model-view">' +
      pageHeading('TRANSPARENT METHODOLOGY', '模型说明', '把计算方法、理论概率与局限性全部讲清楚。', false) +
      '<section class="card model-hero"><div><p class="eyebrow">SCIENCE BEFORE SUPERSTITION</p><h2>统计可以描述过去，<br>不能决定下一次开奖。</h2><p>本应用以真实开奖数据计算号码频率、近期衰减频率、当前遗漏与组合结构。所有计算在本机完成、结果可复核，但不把统计相关性包装成因果预测。</p></div><div class="probability-panel"><span>' + config.name + '单注一等奖理论概率</span><strong>1 / ' + formatNumber(config.headPrizeOdds) + '</strong><small>每一组合法号码完全相同，与冷热无关</small></div></section>' +
      '<div class="principle-grid">' +
        '<article class="card principle-card"><span class="principle-number">01</span><h3>频率标准化</h3><p>将号码实际出现率与理论出现率比较，并除以二项分布标准误，避免只按出现次数下结论。</p></article>' +
        '<article class="card principle-card"><span class="principle-number">02</span><h3>时间衰减</h3><p>近期数据使用 30 期半衰期的指数权重，同时使用有效样本量修正波动，降低近期噪声影响。</p></article>' +
        '<article class="card principle-card"><span class="principle-number">03</span><h3>遗漏描述</h3><p>计算距离上次出现的期数，并与理论平均间隔比较。遗漏不是“该出了”的依据。</p></article>' +
        '<article class="card principle-card"><span class="principle-number">04</span><h3>组合结构</h3><p>对候选池进行穷举，按历史样本的和值、奇偶、三区、连号和重号结构进行确定性排序。</p></article></div>' +
      '<div class="model-detail-grid"><section class="card formula-card"><h2>统计排序方法</h2><div class="formula-box">S(n) = w₁ · Z长期 + w₂ · Z近期 + w₃ · O遗漏 + w₄ · C结构</div><p>多维均衡策略偏向接近理论频率与典型结构的号码；近期活跃与冷号观察策略会调整各指标方向和权重。得分仅用于候选组合之间的相对排序，<strong>不是中奖率</strong>。</p>' +
        '<div class="parameter-list"><div class="parameter-row"><span>当前官方缓存</span><strong>' + sample + ' 期</strong></div><div class="parameter-row"><span>默认分析窗口</span><strong>近 ' + state.sampleSize + ' 期</strong></div><div class="parameter-row"><span>近期权重半衰期</span><strong>30 期</strong></div><div class="parameter-row"><span>号码选择方式</span><strong>候选池穷举，不使用随机数</strong></div><div class="parameter-row"><span>结果稳定性</span><strong>同数据、同参数、同结果</strong></div></div></section>' +
      '<section class="card limits-card"><h2>使用边界</h2><ul class="limit-list"><li>' + icon('check') + '<div><strong>独立事件</strong>历史号码不会改变下一期物理开奖结果。</div></li><li>' + icon('check') + '<div><strong>样本波动</strong>短期冷热很可能只是随机噪声，样本越大越趋近理论值。</div></li><li>' + icon('check') + '<div><strong>官方数据为准</strong>开奖可能存在公告延迟，购彩与兑奖请以官方公告为准。</div></li><li>' + icon('check') + '<div><strong>只做数据参考</strong>不提供倍投、追号、购彩金额或回本建议。</div></li></ul><div class="age-note">未满 18 岁禁止购彩 · 理性娱乐 · 量力而行</div></section></div>' +
    '</section>';
  }

  function renderDataError(game) {
    const message = state.errors[game] || '暂无可用开奖数据';
    const help = location.protocol === 'shuxuan:'
      ? '请检查网络连接后重新同步。已有缓存时会自动离线使用。'
      : (location.protocol === 'file:'
        ? '浏览器直接打开文件无法同步数据，请通过本地 HTTP 服务访问。已有缓存时会自动离线使用。'
        : '请保持网络可用，并通过 start.bat 启动应用。已有缓存时会自动离线使用。');
    return '<section class="view"><div class="card error-card"><div><i class="empty-icon">' + icon('database') + '</i><h1>暂时无法读取开奖数据</h1><p>' + escapeHtml(message) + '</p><div class="error-help">' + help + '</div><button class="button primary" data-retry="true">' + icon('refresh') + '重新连接</button></div></div></section>';
  }

  function render(options) {
    const preserveScroll = options && options.preserveScroll;
    const scrollY = window.scrollY;
    document.querySelectorAll('[data-view]').forEach(button => {
      if (button.classList.contains('nav-item') || button.classList.contains('mobile-nav-item')) {
        button.classList.toggle('active', button.dataset.view === state.view);
      }
    });
    const hasAnyData = Boolean(state.data.ssq || state.data.dlt);
    if (state.loading && !hasAnyData) {
      mainContent.innerHTML = '<div class="initial-loading"><span class="loading-mark"><i></i><i></i><i></i></span><p>正在读取官方开奖数据…</p></div>';
    } else {
      if (state.view === 'draws') mainContent.innerHTML = renderDraws();
      else if (state.view === 'saved') mainContent.innerHTML = renderSaved();
      else if (state.view === 'model') mainContent.innerHTML = renderModel();
      else mainContent.innerHTML = renderHome();
    }
    renderHealth();
    if (preserveScroll) requestAnimationFrame(() => window.scrollTo(0, scrollY));
  }

  function renderHealth() {
    const online = Object.values(state.data).filter(Boolean).length;
    health.classList.toggle('online', online > 0 && !Object.keys(state.errors).length);
    health.classList.toggle('offline', online === 0 && !state.loading);
    health.querySelector('span').textContent = state.syncing ? '正在同步官方开奖' : online === 2 ? '官方数据已连接' : online === 1 ? '部分数据可用' : '等待数据连接';
    syncButton.classList.toggle('loading', state.syncing);
    syncButton.disabled = state.syncing;
  }

  async function fetchData(game, force) {
    let payload;
    if (typeof window.shuxuanFetch === 'function') {
      const nativePayload = await window.shuxuanFetch(game, Boolean(force));
      payload = typeof nativePayload === 'string' ? JSON.parse(nativePayload) : nativePayload;
    } else {
      if (location.protocol === 'file:') throw new Error('浏览器直接打开文件无法安全同步数据，请通过本地 HTTP 服务访问。');
      const response = await fetch('./api/draws?game=' + game + (force ? '&refresh=1' : ''), { cache: 'no-store', headers: { Accept: 'application/json' } });
      payload = await response.json().catch(() => null);
      if (!response.ok || !payload || !Array.isArray(payload.draws)) {
        throw new Error(payload && (payload.error || payload.message) ? (payload.error || payload.message) : '官方数据接口返回异常（HTTP ' + response.status + '）');
      }
    }
    if (!payload || !Array.isArray(payload.draws)) {
      throw new Error('官方数据接口返回异常，请稍后重试。');
    }
    if (!payload.draws.length || !payload.draws.every(draw => draw.issue && draw.date && Array.isArray(draw.main) && Array.isArray(draw.special))) {
      throw new Error('开奖数据格式不完整，已停止计算，请稍后重试。');
    }
    state.data[game] = payload;
    delete state.errors[game];
    delete state.models[game];
    return payload;
  }

  async function loadAll(force, silent) {
    if (state.fetching) return;
    state.fetching = true;
    state.syncing = Boolean(force);
    if (!silent) state.loading = true;
    render({ preserveScroll: silent });
    const games = ['ssq', 'dlt'];
    const results = await Promise.allSettled(games.map(game => fetchData(game, force)));
    results.forEach((result, index) => {
      if (result.status === 'rejected') state.errors[games[index]] = result.reason.message || '连接失败';
    });
    state.loading = false;
    state.fetching = false;
    state.syncing = false;
    state.lastDay = localDateKey(new Date());
    render({ preserveScroll: silent });
    if (force) {
      const successCount = results.filter(result => result.status === 'fulfilled').length;
      if (successCount === 2) toast('开奖数据已同步，统计结果已重新计算');
      else if (successCount === 1) toast('部分数据已更新，另一官方接口暂不可用', true);
      else toast('暂时无法连接官方接口，请检查网络后重试', true);
    }
  }

  function currentRecommendation() {
    const model = state.models[state.game] || getModel(state.game);
    return model ? model.items[state.activeIndex[state.game]] : null;
  }

  function recommendationText(item) {
    const config = GAMES[item.game];
    return config.name + '｜' + config.mainName + ' ' + item.main.map(pad).join(' ') + '｜' + config.specialName + ' ' + item.special.map(pad).join(' ') + '（统计参考，非中奖预测）';
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
      else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        const copied = document.execCommand('copy');
        textarea.remove();
        if (!copied) throw new Error('copy failed');
      }
      toast('号码已复制');
    } catch (_) { toast('复制失败，请手动选择号码', true); }
  }

  function toggleFavorite() {
    const current = currentRecommendation();
    if (!current) return;
    const index = state.favorites.findIndex(item => item.id === current.id);
    if (index >= 0) {
      state.favorites.splice(index, 1);
      toast('已取消收藏');
    } else {
      state.favorites.unshift(Object.assign({}, current, { savedAt: new Date().toISOString() }));
      toast('已收藏到本机');
    }
    storage.set('favorites', state.favorites);
    render({ preserveScroll: true });
  }

  function showEvidence() {
    const current = currentRecommendation();
    if (!current) return;
    const config = GAMES[state.game];
    const analysis = state.models[state.game].analysis;
    const rows = current.main.map(number => ({ number, type: config.mainName, stat: analysis.mainStats.find(item => item.number === number) }))
      .concat(current.special.map(number => ({ number, type: config.specialName, stat: analysis.specialStats.find(item => item.number === number) })));
    modalContent.innerHTML = '<div class="modal-head"><p class="eyebrow">NUMBER EVIDENCE</p><h2 id="modal-title">这组号码的数据依据</h2><p>' + config.name + ' · 近 ' + analysis.sampleSize + ' 期 · 截至第 ' + analysis.latestIssue + ' 期</p></div>' +
      '<div class="evidence-summary"><span class="evidence-tag">' + STRATEGIES[state.strategy].name + '</span><span class="evidence-tag">和值 ' + current.stats.sum + '</span><span class="evidence-tag">奇偶 ' + current.stats.oddText + '</span><span class="evidence-tag">三区 ' + current.stats.zoneText + '</span><span class="evidence-tag">与上期重号 ' + current.stats.repeat + ' 个</span></div>' +
      '<div class="table-wrap"><table class="draw-table evidence-table"><thead><tr><th>区域</th><th>号码</th><th>出现次数</th><th>样本频率</th><th>理论频率</th><th>当前遗漏</th></tr></thead><tbody>' + rows.map(row =>
        '<tr><td>' + row.type + '</td><td>' + ball(row.number, row.type === config.specialName ? 'special' : 'main', 'tiny') + '</td><td>' + row.stat.count + ' 次</td><td>' + (row.stat.rate * 100).toFixed(1) + '%</td><td>' + (row.stat.theoreticalRate * 100).toFixed(1) + '%</td><td>' + row.stat.omission + ' 期</td></tr>'
      ).join('') + '</tbody></table></div>' +
      '<p class="modal-note">' + icon('info') + '<span>近期频率使用 30 期半衰期加权。以上数据解释“为什么被模型选中”，不代表该号码下期更容易开出。每一组合法号码的理论概率完全相同。</span></p>';
    openModal();
  }

  function openModal() {
    modalBackdrop.hidden = false;
    document.body.style.overflow = 'hidden';
    document.getElementById('modal-close').focus();
  }

  function closeModal() {
    modalBackdrop.hidden = true;
    document.body.style.overflow = '';
  }

  function toast(message, error) {
    const region = document.getElementById('toast-region');
    const element = document.createElement('div');
    element.className = 'toast' + (error ? ' error' : '');
    element.innerHTML = icon(error ? 'info' : 'check');
    const text = document.createElement('span');
    text.textContent = message;
    element.appendChild(text);
    region.appendChild(element);
    setTimeout(() => {
      element.classList.add('leaving');
      setTimeout(() => element.remove(), 250);
    }, 2800);
  }

  function navigate(view) {
    if (!['home', 'draws', 'saved', 'model'].includes(view)) return;
    state.view = view;
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  document.addEventListener('click', event => {
    const target = event.target.closest('button, a');
    if (!target) return;
    if (target.dataset.view) navigate(target.dataset.view);
    else if (target.dataset.game) {
      state.game = target.dataset.game;
      state.drawRows = 20;
      storage.set('game', state.game);
      render();
    } else if (target.dataset.strategy) {
      state.strategy = target.dataset.strategy;
      storage.set('strategy', state.strategy);
      render({ preserveScroll: true });
      toast('已按“' + STRATEGIES[state.strategy].name + '”重新计算');
    } else if (target.dataset.selectIndex !== undefined) {
      state.activeIndex[state.game] = Number(target.dataset.selectIndex);
      render({ preserveScroll: true });
    } else if (target.dataset.favoriteCurrent) toggleFavorite();
    else if (target.dataset.copyCurrent) copyText(recommendationText(currentRecommendation()));
    else if (target.dataset.evidenceCurrent) showEvidence();
    else if (target.dataset.loadMore) {
      state.drawRows += 20;
      render({ preserveScroll: true });
    } else if (target.dataset.savedTab) {
      state.savedTab = target.dataset.savedTab;
      render();
    } else if (target.dataset.removeFavorite) {
      state.favorites = state.favorites.filter(item => item.id !== target.dataset.removeFavorite);
      storage.set('favorites', state.favorites);
      render({ preserveScroll: true });
      toast('已移除收藏');
    } else if (target.dataset.copyFavorite) {
      const favorite = state.favorites.find(item => item.id === target.dataset.copyFavorite);
      if (favorite) copyText(recommendationText(favorite));
    } else if (target.dataset.retry) loadAll(false, false);
  });

  document.addEventListener('change', event => {
    if (event.target.id === 'sample-size') {
      state.sampleSize = Number(event.target.value);
      storage.set('sampleSize', state.sampleSize);
      render({ preserveScroll: true });
      toast('已切换为近 ' + state.sampleSize + ' 期样本');
    }
  });

  syncButton.addEventListener('click', () => loadAll(true, true));
  document.getElementById('modal-close').addEventListener('click', closeModal);
  modalBackdrop.addEventListener('click', event => { if (event.target === modalBackdrop) closeModal(); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && !modalBackdrop.hidden) closeModal(); });

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferredInstallPrompt = event;
    installButton.hidden = false;
  });
  installButton.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    installButton.hidden = true;
  });
  window.addEventListener('appinstalled', () => toast('数选已安装，可从桌面打开'));

  setInterval(() => {
    const today = localDateKey(new Date());
    if (today !== state.lastDay) loadAll(true, true);
  }, 60000);
  setInterval(() => loadAll(false, true), 15 * 60 * 1000);

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
  }

  loadAll(false, false);
})();
