(() => {
  'use strict';
  const root = document.getElementById('real-world');
  if (!root) return;
  const $ = id => root.querySelector(`#rw-${id}`);
  const assetRoot = new URL('./', document.currentScript.src);
  const data = window.REALWORLD_REPLAY_DATA;
  const errorBox = $('error-notice');
  const showError = message => { errorBox.textContent = message; errorBox.hidden = false; };
  if (!data || !Array.isArray(data.subtasks) || !data.subtasks.length) {
    showError('The real-robot replay could not load. Please check that realworld/data.js and its media folder are available.');
    $('play-button').disabled = true;
    $('replay-button').disabled = true;
    $('execution-seek').disabled = true;
    return;
  }

  const plan = $('plan-video');
  const execution = $('execution-video');
  const replay = $('replay');
  const seek = $('execution-seek');
  const threshold = Number(data.threshold ?? .95);
  const transitionDuration = 850;
  const state = {
    index: 0, phase: 'plan', running: false, started: false, time: 0, token: 0,
    switchTimer: null, switchStarted: 0, switchRemaining: transitionDuration
  };
  let pendingSeek = null;
  let seekGuard = null;
  let seekActive = false;
  let resumeAfterSeek = false;
  let animationFrame = null;
  let lastDrawnTime = NaN;
  const clamp = (number, min, max) => Math.min(max, Math.max(min, number));
  const subtask = () => data.subtasks[state.index];
  const duration = () => Math.max(.001, Number(subtask().execution_duration) || 1);
  const samples = () => subtask().progress || [];
  const fmt = value => Number.isFinite(Number(value))
    ? Number(value).toFixed(Number(value) === 0 ? 2 : 3) : '—';
  const currentSource = video => video.readyState >= 1 && video.currentSrc === video.src;
  $('task-instruction').textContent = data.instruction || '';

  const navButtons = data.subtasks.map((task, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'subtask-button';
    button.setAttribute('aria-label', `Subtask ${index + 1}: ${task.label}`);
    button.setAttribute('aria-controls', 'rw-replay');
    const number = document.createElement('span');
    number.className = 'nav-index';
    number.textContent = String(index + 1).padStart(2, '0');
    const label = document.createElement('span');
    label.className = 'nav-label';
    label.textContent = task.label;
    button.append(number, label);
    button.addEventListener('click', () => selectTask(index, state.running));
    $('subtask-nav').append(button);
    return button;
  });

  const chart = { width: 540, height: 246, left: 40, right: 522, top: 23, bottom: 205, min: -.05, max: 1.05 };
  const x = time => chart.left + time / duration() * (chart.right - chart.left);
  const y = value => chart.bottom - (Number(value) - chart.min) / (chart.max - chart.min) * (chart.bottom - chart.top);
  function svgElement(tag, attributes, text) {
    const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attributes || {}).forEach(([name, value]) => element.setAttribute(name, value));
    if (text !== undefined) element.textContent = text;
    return element;
  }
  function setupAxes() {
    const values = samples();
    chart.min = Math.min(-.05, ...values);
    chart.max = Math.max(1.05, ...values);
    const grid = $('chart-grid');
    grid.replaceChildren();
    [0, .25, .5, .75, 1].forEach(value => {
      grid.append(svgElement('line', { x1: chart.left, x2: chart.right, y1: y(value), y2: y(value), class: 'chart-grid-line' }));
      grid.append(svgElement('text', { x: chart.left - 8, y: y(value) + 3, 'text-anchor': 'end', class: 'chart-tick' }, value === 0 || value === 1 ? String(value) : value.toFixed(2)));
    });
    const thresholdLine = $('threshold-line');
    thresholdLine.setAttribute('x1', chart.left);
    thresholdLine.setAttribute('x2', chart.right);
    thresholdLine.setAttribute('y1', y(threshold));
    thresholdLine.setAttribute('y2', y(threshold));
    const thresholdLabel = $('threshold-label');
    thresholdLabel.setAttribute('x', chart.right - 3);
    thresholdLabel.setAttribute('y', y(threshold) - 7);
    thresholdLabel.textContent = `${threshold.toFixed(2)} reference`;
    const labelBounds = thresholdLabel.getBBox();
    const labelBackground = $('threshold-label-bg');
    labelBackground.setAttribute('x', labelBounds.x - 4);
    labelBackground.setAttribute('y', labelBounds.y - 2);
    labelBackground.setAttribute('width', labelBounds.width + 8);
    labelBackground.setAttribute('height', labelBounds.height + 4);
    const clip = $('chart-clip').querySelector('rect');
    clip.setAttribute('x', chart.left);
    clip.setAttribute('y', chart.top);
    clip.setAttribute('width', chart.right - chart.left);
    clip.setAttribute('height', chart.bottom - chart.top);
    $('chart-cursor').setAttribute('y1', chart.top);
    $('chart-cursor').setAttribute('y2', chart.bottom);
    const axisTitle = $('progress-chart').querySelector('.chart-axis-title');
    axisTitle.setAttribute('x', (chart.left + chart.right) / 2);
    axisTitle.setAttribute('y', chart.height - 3);
    const ticks = $('chart-x-ticks');
    ticks.replaceChildren();
    const intervals = chart.right - chart.left < 240 ? 2 : 4;
    for (let i = 0; i <= intervals; i++) {
      const time = duration() * i / intervals;
      ticks.append(svgElement('text', { x: x(time), y: chart.bottom + 16, 'text-anchor': i === 0 ? 'start' : i === intervals ? 'end' : 'middle', class: 'chart-tick' }, Number(time.toFixed(1))));
    }
  }

  function progressAt(time) {
    const values = samples();
    if (!values.length) return { index: 0, value: 0 };
    const index = clamp(time / duration(), 0, 1) * (values.length - 1);
    const left = Math.floor(index);
    const right = Math.min(left + 1, values.length - 1);
    const fraction = index - left;
    return { index, value: Number(values[left]) + fraction * (Number(values[right]) - Number(values[left])) };
  }
  function drawProgress(force = false) {
    if (!force && lastDrawnTime === state.time) return;
    lastDrawnTime = state.time;
    const values = samples();
    const head = progressAt(state.time);
    const points = [];
    for (let i = 0; i <= Math.floor(head.index) && i < values.length; i++) {
      points.push({ time: values.length > 1 ? i / (values.length - 1) * duration() : 0, value: Number(values[i]) });
    }
    if (!points.length || state.time > points[points.length - 1].time) points.push({ time: state.time, value: head.value });
    const path = points.map((point, index) => `${index ? 'L' : 'M'}${x(point.time).toFixed(2)},${y(point.value).toFixed(2)}`).join(' ');
    $('progress-line').setAttribute('d', path);
    $('progress-area').setAttribute('d', path ? `${path} L${x(state.time)},${y(0)} L${x(0)},${y(0)}Z` : '');
    $('progress-dot').setAttribute('cx', x(state.time));
    $('progress-dot').setAttribute('cy', y(head.value));
    $('chart-cursor').setAttribute('x1', x(state.time));
    $('chart-cursor').setAttribute('x2', x(state.time));
    $('progress-value').textContent = fmt(head.value);
    seek.value = state.time;
    seek.setAttribute('aria-valuetext', `${state.time.toFixed(1)} of ${duration().toFixed(1)} seconds`);
    seek.style.background = `linear-gradient(to right,#2857b8 ${state.time / duration() * 100}%,#dde4ee 0)`;
    $('time-readout').textContent = `${state.time.toFixed(1)} / ${duration().toFixed(1)} s`;
  }
  function resizeChart() {
    const svg = $('progress-chart');
    const bounds = svg.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    chart.width = bounds.width;
    chart.height = bounds.height;
    chart.right = Math.max(chart.left + 20, chart.width - 14);
    chart.bottom = Math.max(chart.top + 15, chart.height - 35);
    svg.setAttribute('viewBox', `0 0 ${chart.width} ${chart.height}`);
    setupAxes();
    drawProgress(true);
  }
  function resizeBridge() {
    const bridge = $('switch-bridge');
    const bounds = bridge.getBoundingClientRect();
    if (!bounds.width) return;
    const planBounds = $('plan-panel').getBoundingClientRect();
    const progressBounds = $('progress-panel').getBoundingClientRect();
    const stacked = Math.abs(progressBounds.top - planBounds.top) > 1;
    const from = stacked ? bounds.width * .85 : progressBounds.left + progressBounds.width / 2 - bounds.left;
    const to = stacked ? bounds.width * .15 : planBounds.left + planBounds.width / 2 - bounds.left;
    bridge.querySelector('svg').setAttribute('viewBox', `0 0 ${bounds.width} 38`);
    $('bridge-path').setAttribute('d', `M${from} 34V22Q${from} 9 ${from - 13} 9H${to + 13}Q${to} 9 ${to} 22V34`);
  }

  function updateUI() {
    replay.dataset.phase = state.phase;
    replay.dataset.running = String(state.running);
    let phaseLabel = 'Ready to play';
    if (state.phase === 'plan' && state.started) phaseLabel = state.running ? 'Playing visual plan' : 'Visual plan paused';
    if (state.phase === 'execution') phaseLabel = state.running ? 'Execution + progress' : 'Execution paused';
    if (state.phase === 'switch') phaseLabel = state.running ? 'Next visual plan' : 'Transition paused';
    if (state.phase === 'done') phaseLabel = 'Recording complete';
    $('phase-badge').textContent = phaseLabel;
    $('play-text').textContent = state.running ? 'Pause' : state.phase === 'done' ? 'Play again' : state.started ? 'Continue playback' : 'Play episode';
    $('play-icon').innerHTML = state.running ? '<path d="M5 4h3v12H5zM12 4h3v12h-3z"/>' : '<path d="M6 3.5 16 10 6 16.5Z"/>';
    $('plan-panel').classList.toggle('active-panel', state.phase === 'plan');
    $('execution-panel').classList.toggle('active-panel', state.phase === 'execution');
    $('plan-state').textContent = state.phase === 'plan' ? state.running ? 'Playing' : state.started ? 'Paused' : 'Ready' : 'Plan ready';
    $('execution-state').textContent = state.phase === 'plan' ? 'Waiting' : state.phase === 'execution' ? state.running ? 'Executing' : 'Paused' : 'Ended';
    $('curve-state').textContent = state.phase === 'plan' ? 'Revealed with execution' : state.phase === 'done' ? 'Final predicted progress' : state.phase === 'switch' ? 'Subtask interval ended' : 'Predicted progress';
    $('plan-wait').classList.toggle('off', state.started || state.phase !== 'plan');
    $('execution-wait').classList.toggle('off', state.phase !== 'plan');
    $('completion-toast').hidden = state.phase !== 'done';
    $('chart-note').textContent = state.phase === 'switch' ? 'Next: a new visual plan.' : state.phase === 'done' ? `Final predicted progress: ${fmt(progressAt(duration()).value)}.` : 'Progress connects execution to the next visual plan.';
  }
  function setPhase(phase) { state.phase = phase; updateUI(); }
  function stopSwitchTimer() {
    if (state.switchTimer !== null) {
      clearTimeout(state.switchTimer);
      state.switchTimer = null;
      state.switchRemaining = Math.max(0, state.switchRemaining - (performance.now() - state.switchStarted));
    }
  }
  function pause() {
    state.running = false;
    plan.pause();
    execution.pause();
    stopSwitchTimer();
    updateUI();
  }
  async function safePlay(video, token) {
    try {
      await video.play();
      if (token !== state.token) return;
      if (!state.running) video.pause();
    } catch (error) {
      if (token !== state.token || error.name === 'AbortError') return;
      pause();
      showError(error.name === 'NotAllowedError' ? 'Select Continue playback to resume the video.' : 'The video could not play. Please check that the realworld media folder is complete.');
    }
  }
  function resumeSwitch() {
    stopSwitchTimer();
    state.switchStarted = performance.now();
    const token = state.token;
    state.switchTimer = setTimeout(() => {
      state.switchTimer = null;
      if (state.running && token === state.token && state.phase === 'switch') selectTask(state.index + 1, true);
    }, state.switchRemaining);
  }
  function ensureAnimation() {
    if (animationFrame !== null) return;
    animationFrame = requestAnimationFrame(() => {
      animationFrame = null;
      if (state.running && state.phase === 'execution') syncExecution();
      if (state.running) ensureAnimation();
    });
  }
  function start() {
    errorBox.hidden = true;
    if (state.phase === 'done') { selectTask(0, true); return; }
    state.running = true;
    state.started = true;
    updateUI();
    ensureAnimation();
    if (state.phase === 'plan') safePlay(plan, state.token);
    else if (state.phase === 'execution') {
      if (state.time >= duration() - .001 || execution.ended) finishExecution();
      else safePlay(execution, state.token);
    } else if (state.phase === 'switch') resumeSwitch();
  }
  function loadVideo(video, source, poster) {
    video.pause();
    video.playbackRate = 1;
    if (poster) video.poster = new URL(poster, assetRoot).href;
    else video.removeAttribute('poster');
    video.src = new URL(source, assetRoot).href;
    video.load();
  }
  function selectTask(index, autoplay = false) {
    if (index < 0 || index >= data.subtasks.length) return;
    pause();
    state.token++;
    pendingSeek = null;
    seekGuard = null;
    seekActive = false;
    resumeAfterSeek = false;
    state.index = index;
    state.started = false;
    state.time = 0;
    state.switchRemaining = transitionDuration;
    errorBox.hidden = true;
    const task = subtask();
    $('subtask-counter').textContent = `SUBTASK ${String(index + 1).padStart(2, '0')} / ${String(data.subtasks.length).padStart(2, '0')}`;
    $('subtask-label').textContent = task.label || `Subtask ${index + 1}`;
    $('subtask-instruction').textContent = task.instruction || '';
    navButtons.forEach((button, i) => {
      button.classList.toggle('active', i === index);
      button.setAttribute('aria-current', i === index ? 'step' : 'false');
    });
    seek.max = duration();
    loadVideo(plan, task.plan_src, task.plan_poster);
    loadVideo(execution, task.execution_src, task.execution_poster);
    setPhase('plan');
    setupAxes();
    drawProgress(true);
    if (autoplay) start();
  }
  function applyPendingSeek() {
    if (!pendingSeek || pendingSeek.token !== state.token || !currentSource(execution)) return;
    const { time } = pendingSeek;
    pendingSeek = null;
    if (!execution.seeking && Math.abs(execution.currentTime - time) < .001) {
      seekGuard = null;
      return;
    }
    execution.currentTime = Math.min(time, execution.duration || duration());
  }
  function syncExecution(forceEnd = false) {
    if (!forceEnd && (seekGuard || !currentSource(execution))) return;
    state.time = forceEnd ? duration() : clamp(execution.currentTime || 0, 0, duration());
    drawProgress();
    if (!forceEnd && state.phase === 'execution' && state.running && state.time >= duration() - .001) finishExecution();
  }
  function finishExecution() {
    if (state.phase !== 'execution') return;
    execution.pause();
    seekGuard = null;
    pendingSeek = null;
    syncExecution(true);
    if (state.index < data.subtasks.length - 1) {
      state.switchRemaining = transitionDuration;
      setPhase('switch');
      if (state.running) resumeSwitch();
    } else {
      state.running = false;
      setPhase('done');
    }
  }

  plan.addEventListener('ended', () => {
    if (state.phase !== 'plan' || !currentSource(plan) || !plan.ended) return;
    state.started = true;
    state.time = 0;
    setPhase('execution');
    drawProgress(true);
    if (state.running) safePlay(execution, state.token);
  });
  execution.addEventListener('ended', () => {
    if (currentSource(execution) && execution.ended && !seekGuard) finishExecution();
  });
  execution.addEventListener('timeupdate', () => {
    if (state.phase === 'execution') syncExecution();
  });
  execution.addEventListener('loadedmetadata', applyPendingSeek);
  execution.addEventListener('seeked', () => {
    if (!currentSource(execution) || !seekGuard || seekGuard.token !== state.token) return;
    if (Math.abs(execution.currentTime - seekGuard.time) > .06) return;
    seekGuard = null;
    if (state.phase === 'execution') syncExecution();
  });
  [plan, execution].forEach(video => video.addEventListener('error', () => {
    if (!video.error || !video.getAttribute('src')) return;
    pause();
    showError('Video loading failed. Please check that the realworld media folder is complete and that the browser supports H.264 video.');
  }));
  $('play-button').addEventListener('click', () => state.running ? pause() : start());
  $('replay-button').addEventListener('click', () => selectTask(0, true));
  function beginSeek() {
    if (seekActive) return;
    seekActive = true;
    resumeAfterSeek = state.running;
    pause();
  }
  function seekTo(time) {
    beginSeek();
    state.token++;
    state.started = true;
    state.time = clamp(Number(time), 0, duration());
    seekGuard = { time: state.time, token: state.token };
    pendingSeek = { ...seekGuard };
    setPhase('execution');
    drawProgress(true);
    applyPendingSeek();
  }
  function endSeek() {
    if (!seekActive) return;
    seekActive = false;
    const shouldResume = resumeAfterSeek;
    resumeAfterSeek = false;
    if (shouldResume) start();
  }
  seek.addEventListener('pointerdown', beginSeek);
  seek.addEventListener('input', () => seekTo(seek.value));
  seek.addEventListener('change', endSeek);
  seek.addEventListener('pointercancel', endSeek);
  root.addEventListener('keydown', event => {
    if (event.code !== 'Space' || ['INPUT', 'BUTTON', 'SELECT', 'TEXTAREA', 'VIDEO'].includes(event.target.tagName)) return;
    event.preventDefault();
    state.running ? pause() : start();
  });
  selectTask(0);
  resizeChart();
  resizeBridge();
  if (window.ResizeObserver) {
    new ResizeObserver(resizeChart).observe($('progress-chart'));
    new ResizeObserver(resizeBridge).observe(root.querySelector('.playback-grid'));
  } else {
    window.addEventListener('resize', () => { resizeChart(); resizeBridge(); });
  }
})();
