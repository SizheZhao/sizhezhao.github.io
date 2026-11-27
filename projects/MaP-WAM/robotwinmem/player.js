(() => {
  'use strict';
  const root = document.getElementById('robotwin-mem');
  if (!root) return;
  const $ = id => root.querySelector(`#rt-${id}`);
  const assetRoot = new URL('./', document.currentScript.src);
  const errorBox = $('error-notice');
  function showError(message) { errorBox.textContent = message; errorBox.hidden = false; }
  const validEpisode = episode => episode && Array.isArray(episode.subtasks) && episode.subtasks.length;
  const suppliedTasks = window.ROBOTWINMEM_TASK_DATA;
  const taskCatalog = Array.isArray(suppliedTasks) ? suppliedTasks.filter(task => validEpisode(task.episode)) : [];
  if (!taskCatalog.length) {
    showError('Replay data was not found. Keep task-data.js and the media folder in the robotwinmem directory.');
    $('play-button').disabled = true;
    return;
  }
  let activeTaskIndex = Math.max(0, taskCatalog.findIndex(task => task.id === 'cover_blocks_hard'));
  let data = taskCatalog[activeTaskIndex].episode;
  const plan = $('plan-video');
  const execution = $('execution-video');
  const replay = $('replay');
  const seek = $('execution-seek');
  let threshold = Number(data.threshold ?? 0.95);
  const state = { index: 0, phase: 'plan', running: false, started: false, step: 0, frame: 0, token: 0, switchRemaining: 1500, switchStarted: 0, switchTimer: null };
  let lastDrawnStep = NaN;
  let seekingWasRunning = false;
  let pendingSeek = null;
  let seekGuard = null;
  const labelFor = (task, index) => task.label || `Subtask ${index + 1}`;
  const instructionFor = task => task.instruction || '';
  const fmt = value => Number.isFinite(Number(value)) ? Number(value).toFixed(3) : '—';
  const subtask = () => data.subtasks[state.index];
  const steps = task => task.frame_steps || [];
  const times = task => task.frame_times || [];
  const isSuccessfulEnd = task => task.end_reason === 'environment_success' || (state.index === data.subtasks.length - 1 && data.end_status === 'environment_success');
  let navButtons = [];
  function buildSubtaskNavigation() {
    const nav = $('subtask-nav');
    nav.replaceChildren();
    nav.style.setProperty('--rt-subtask-columns', Math.min(8, data.subtasks.length));
    nav.style.setProperty('--rt-subtask-columns-medium', Math.min(4, data.subtasks.length));
    nav.style.setProperty('--rt-subtask-columns-small', Math.min(2, data.subtasks.length));
    navButtons = data.subtasks.map((task, index) => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'subtask-button';
      button.title = instructionFor(task) || labelFor(task, index);
      button.setAttribute('aria-label', `Subtask ${index + 1}: ${labelFor(task, index)}`);
      const number = document.createElement('span'); number.className = 'nav-index'; number.textContent = String(index + 1).padStart(2, '0');
      const label = document.createElement('span'); label.className = 'nav-label'; label.textContent = labelFor(task, index);
      button.append(number, label);
      button.addEventListener('click', () => selectTask(index, state.running));
      nav.append(button);
      return button;
    });
  }
  const taskButtons = taskCatalog.map((task, index) => {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'task-select-button';
    button.textContent = task.label || task.id;
    button.setAttribute('aria-controls', 'rt-replay');
    button.addEventListener('click', () => {
      if (index !== activeTaskIndex) selectEpisode(index, state.running);
    });
    $('task-nav').append(button);
    return button;
  });

  const chart = { width: 540, height: 246, left: 45, right: 522, top: 27, bottom: 205, max: 1.05 };
  const chartStepSpan = () => Math.max(1, subtask().end_step - subtask().start_step) * (state.index === data.subtasks.length - 1 ? 2 : 1);
  const x = value => chart.left + ((value - subtask().start_step) / chartStepSpan()) * (chart.right - chart.left);
  const y = value => chart.bottom - (Math.max(0, Math.min(chart.max, Number(value))) / chart.max) * (chart.bottom - chart.top);
  function svgElement(tag, attrs, text) {
    const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attrs || {}).forEach(([name, value]) => element.setAttribute(name, value));
    if (text !== undefined) element.textContent = text;
    return element;
  }
  function setupAxes() {
    const task = subtask();
    const grid = $('chart-grid');
    grid.replaceChildren();
    [0, 0.25, 0.5, 0.75, 1].forEach(value => {
      grid.append(svgElement('line', { x1: chart.left, x2: chart.right, y1: y(value), y2: y(value), class: 'chart-grid-line' }));
      grid.append(svgElement('text', { x: chart.left - 9, y: y(value) + 4, 'text-anchor': 'end', class: 'chart-tick' }, value === 0 || value === 1 ? String(value) : value.toFixed(2)));
    });
    const thresholdLine = $('threshold-line');
    thresholdLine.setAttribute('x1', chart.left); thresholdLine.setAttribute('x2', chart.right);
    thresholdLine.setAttribute('y1', y(threshold)); thresholdLine.setAttribute('y2', y(threshold));
    $('threshold-label').setAttribute('x', chart.right - 5);
    $('threshold-label').setAttribute('y', y(threshold) - 8);
    $('threshold-label').textContent = `${threshold.toFixed(2)} threshold`;
    const labelBounds = $('threshold-label').getBBox();
    const labelBg = $('threshold-label-bg');
    labelBg.setAttribute('x', labelBounds.x - 5);
    labelBg.setAttribute('y', labelBounds.y - 3);
    labelBg.setAttribute('width', labelBounds.width + 10);
    labelBg.setAttribute('height', labelBounds.height + 6);
    const clip = $('chart-clip').querySelector('rect');
    clip.setAttribute('x', chart.left); clip.setAttribute('y', chart.top);
    clip.setAttribute('width', chart.right - chart.left); clip.setAttribute('height', chart.bottom - chart.top);
    $('chart-cursor').setAttribute('y1', chart.top); $('chart-cursor').setAttribute('y2', chart.bottom);
    const axisTitle = $('progress-chart').querySelector('.chart-axis-title');
    axisTitle.setAttribute('x', (chart.left + chart.right) / 2); axisTitle.setAttribute('y', chart.height - 3);
    $('chart-x-ticks').replaceChildren();
    const intervals = chart.right - chart.left < 240 ? 2 : 4;
    for (let i = 0; i <= intervals; i++) {
      const value = Math.round(task.start_step + chartStepSpan() * i / intervals);
      $('chart-x-ticks').append(svgElement('text', { x: x(value), y: chart.bottom + 19, 'text-anchor': i === 0 ? 'start' : i === intervals ? 'end' : 'middle', class: 'chart-tick' }, value - task.start_step));
    }
  }
  function resizeChart() {
    const svg = $('progress-chart');
    const bounds = svg.getBoundingClientRect();
    if (!bounds.width) return;
    chart.width = bounds.width; chart.height = bounds.height || 246;
    chart.right = chart.width - 18; chart.bottom = chart.height - 41;
    svg.setAttribute('viewBox', `0 0 ${chart.width} ${chart.height}`);
    setupAxes(); drawProgress(true);
  }
  function resizeBridge() {
    const bridge = $('switch-bridge');
    const bounds = bridge.getBoundingClientRect();
    if (!bounds.width) return;
    const planBounds = $('plan-panel').getBoundingClientRect();
    const progressBounds = $('progress-panel').getBoundingClientRect();
    const stacked = Math.abs(progressBounds.top - planBounds.top) > 1;
    const from = stacked ? bounds.width * 0.85 : progressBounds.left + progressBounds.width / 2 - bounds.left;
    const to = stacked ? bounds.width * 0.15 : planBounds.left + planBounds.width / 2 - bounds.left;
    bridge.querySelector('svg').setAttribute('viewBox', `0 0 ${bounds.width} 38`);
    $('bridge-path').setAttribute('d', `M${from} 34V22Q${from} 9 ${from-13} 9H${to+13}Q${to} 9 ${to} 22V34`);
  }
  function setCompletionVisible(visible) {
    const toast = $('completion-toast');
    toast.hidden = !visible;
    toast.setAttribute('aria-hidden', String(!visible));
    toast.classList.toggle('visible', visible);
  }
  function pathFor(points, field) {
    return points.map((point, i) => `${i ? 'L' : 'M'}${x(point.step).toFixed(2)},${y(point[field]).toFixed(2)}`).join(' ');
  }
  function drawProgress(force = false) {
    if (!force && lastDrawnStep === state.step) return;
    lastDrawnStep = state.step;
    const task = subtask();
    const visiblePoints = (task.points || []).filter(point => point.step <= state.step);
    const currentPoint = visiblePoints[visiblePoints.length - 1] || { step: task.start_step, value: 0 };
    const progressPath = pathFor(visiblePoints, 'value');
    $('progress-line').setAttribute('d', progressPath);
    $('progress-area').setAttribute('d', progressPath ? `${progressPath} L${x(currentPoint.step)},${chart.bottom} L${x(visiblePoints[0].step)},${chart.bottom}Z` : '');
    $('progress-dot').setAttribute('cx', x(currentPoint.step)); $('progress-dot').setAttribute('cy', y(currentPoint.value));
    $('chart-cursor').setAttribute('x1', x(state.step)); $('chart-cursor').setAttribute('x2', x(state.step));
    $('progress-value').textContent = fmt(currentPoint.value);
    seek.value = state.frame;
    seek.style.background = `linear-gradient(to right,#2857b8 ${(state.frame / Math.max(1, steps(task).length - 1)) * 100}%,#d9dee6 0)`;
  }

  function setPhase(phase) {
    state.phase = phase; replay.dataset.phase = phase;
    updateUI();
  }
  function updateUI() {
    replay.dataset.running = String(state.running);
    let phaseLabel = 'Ready to play';
    if (state.phase === 'plan') phaseLabel = state.started ? (state.running ? 'Playing visual plan' : 'Visual plan paused') : 'Ready to play';
    if (state.phase === 'execution') phaseLabel = state.running ? 'Execution + progress' : 'Execution paused';
    if (state.phase === 'switch') phaseLabel = state.running ? 'Progress triggers next plan' : 'Transition paused';
    if (state.phase === 'done') phaseLabel = isSuccessfulEnd(subtask()) ? 'Environment confirms success' : 'Recording ended';
    $('phase-badge').textContent = phaseLabel;
    $('play-text').textContent = state.running ? 'Pause' : state.phase === 'done' ? 'Play again' : state.started ? 'Continue playback' : 'Play episode';
    $('play-icon').innerHTML = state.running ? '<path d="M5 4h3v12H5zM12 4h3v12h-3z"/>' : '<path d="M6 3.5 16 10 6 16.5Z"/>';
    $('plan-panel').classList.toggle('active-panel', state.phase === 'plan');
    $('execution-panel').classList.toggle('active-panel', state.phase === 'execution');
    $('plan-state').textContent = state.phase === 'plan' ? (state.running ? 'Playing' : state.started ? 'Paused' : 'Ready') : 'Plan ready';
    $('execution-state').textContent = state.phase === 'plan' ? 'Waiting' : state.phase === 'execution' ? (state.running ? 'Executing' : 'Paused') : state.phase === 'done' ? 'Ended' : 'Subtask complete';
    $('curve-state').textContent = state.phase === 'plan' ? 'Live with execution' : state.phase === 'switch' ? 'Completion triggered' : state.phase === 'done' ? 'Final predicted progress' : `Step ${state.step - subtask().start_step}`;
    $('plan-wait').classList.toggle('off', state.started || state.phase !== 'plan');
    $('execution-wait').classList.toggle('off', state.phase !== 'plan');
  }

  function stopSwitchTimer() {
    if (state.switchTimer) {
      clearTimeout(state.switchTimer); state.switchTimer = null;
      state.switchRemaining = Math.max(0, state.switchRemaining - (performance.now() - state.switchStarted));
    }
  }
  function pause() {
    state.running = false; plan.pause(); execution.pause(); stopSwitchTimer(); updateUI();
  }
  async function safePlay(video, token) {
    try {
      await video.play();
      if (token !== state.token) return;
      if (!state.running) video.pause();
    } catch (error) {
      if (token !== state.token || error.name === 'AbortError') return;
      pause();
      showError(error.name === 'NotAllowedError' ? 'Your browser paused autoplay. Select Continue playback to resume.' : `The video could not play: ${error.message}. Check that the media folder is complete.`);
    }
  }
  function resumeSwitch() {
    state.switchStarted = performance.now();
    const token = state.token;
    state.switchTimer = setTimeout(() => {
      state.switchTimer = null;
      if (state.running && token === state.token) selectTask(state.index + 1, true);
    }, state.switchRemaining);
  }
  function start() {
    errorBox.hidden = true;
    if (state.phase === 'done') { selectTask(0, true); return; }
    state.running = true; state.started = true; updateUI();
    if (state.phase === 'plan') safePlay(plan, state.token);
    else if (state.phase === 'execution') {
      const frameTimes = times(subtask());
      const lastFrame = steps(subtask()).length - 1;
      if (state.frame >= lastFrame || execution.ended || execution.currentTime >= frameTimes[lastFrame] - 0.00001) finishExecution();
      else safePlay(execution, state.token);
    }
    else if (state.phase === 'switch') resumeSwitch();
  }
  function loadVideo(video, source, poster) {
    video.pause();
    if (poster) video.poster = new URL(poster, assetRoot).href; else video.removeAttribute('poster');
    video.src = source ? new URL(source, assetRoot).href : ''; video.load();
  }
  const hasCurrentSource = video => video.readyState >= 1 && video.currentSrc === video.src;
  function applySeek(time, token) {
    if (token !== state.token || !hasCurrentSource(execution)) return;
    pendingSeek = null;
    if (!execution.seeking && Math.abs(execution.currentTime - time) < 0.00001) {
      seekGuard = null;
      return;
    }
    execution.currentTime = time;
  }
  function selectTask(index, autoplay = false) {
    if (index < 0 || index >= data.subtasks.length) return;
    pause(); state.token++; pendingSeek = null; seekGuard = null; seekingWasRunning = false;
    state.index = index; state.started = false; state.frame = 0; state.step = subtask().start_step;
    state.switchRemaining = 1500;
    $('progress-panel').classList.remove('threshold-flash');
    setCompletionVisible(false);
    const task = subtask();
    $('subtask-counter').textContent = `SUBTASK ${String(index + 1).padStart(2, '0')} / ${String(data.subtasks.length).padStart(2, '0')}`;
    $('subtask-label').textContent = labelFor(task, index);
    $('subtask-instruction').textContent = instructionFor(task);
    $('chart-note').textContent = 'Predicted progress guides the transition to the next plan.';
    $('execution-caption').textContent = 'Actions and predicted progress, synchronized';
    navButtons.forEach((button, i) => { button.classList.toggle('active', i === index); button.setAttribute('aria-current', i === index ? 'step' : 'false'); });
    seek.max = Math.max(0, steps(task).length - 1); seek.value = 0;
    loadVideo(plan, task.plan_src, task.plan_poster);
    loadVideo(execution, task.execution_src, task.execution_poster);
    setPhase('plan'); setupAxes(); drawProgress(true);
    if (autoplay) start();
  }
  function selectEpisode(index, autoplay = false) {
    if (index < 0 || index >= taskCatalog.length) return;
    pause();
    activeTaskIndex = index;
    data = taskCatalog[index].episode;
    threshold = Number(data.threshold ?? 0.95);
    state.index = 0;
    seekingWasRunning = false;
    errorBox.hidden = true;
    replay.dataset.task = taskCatalog[index].id;
    $('task-instruction').textContent = data.instruction || '';
    taskButtons.forEach((button, i) => {
      button.classList.toggle('active', i === index);
      button.setAttribute('aria-pressed', String(i === index));
    });
    buildSubtaskNavigation();
    selectTask(0, autoplay);
  }

  function frameIndexAt(time) {
    const frameTimes = times(subtask());
    let low = 0, high = frameTimes.length - 1;
    while (low <= high) { const mid = (low + high) >>> 1; if (frameTimes[mid] <= time + 0.00001) low = mid + 1; else high = mid - 1; }
    return Math.max(0, Math.min(frameTimes.length - 1, high));
  }
  function syncExecution(forceEnd = false) {
    if (seekGuard && !forceEnd) return;
    if (forceEnd) seekGuard = null;
    const task = subtask();
    const frameSteps = steps(task);
    state.frame = forceEnd ? frameSteps.length - 1 : frameIndexAt(execution.currentTime || 0);
    state.step = forceEnd ? task.end_step : (frameSteps[state.frame] ?? task.start_step);
    drawProgress();
    if (state.phase === 'execution') $('curve-state').textContent = `Step ${state.step - subtask().start_step}`;
  }
  function finishExecution() {
    if (state.phase !== 'execution') return;
    syncExecution(true);
    const task = subtask();
    const triggeredScore = (task.scores || []).findLast(point => point.step <= task.end_step && (point.triggered || point.completion_triggered) && point.score > threshold);
    if (task.end_reason === 'progress_threshold' && triggeredScore && state.index < data.subtasks.length - 1) {
      $('progress-panel').classList.add('threshold-flash');
      $('chart-note').textContent = 'Subtask completion triggers the next visual plan.';
      state.switchRemaining = 1500;
      setPhase('switch');
      if (state.running) resumeSwitch();
    } else {
      state.running = false; setPhase('done');
      if (isSuccessfulEnd(task)) {
        setCompletionVisible(true);
        $('completion-toast').querySelector('p').textContent = 'The environment confirms success.';
        $('chart-note').textContent = `Final progress: ${fmt(task.final_progress ?? (task.points || []).at(-1)?.value)}. Environment success ends execution.`;
        $('execution-caption').textContent = 'The environment confirms task completion';
      } else {
        $('chart-note').textContent = 'The recording ended without triggering another plan.';
      }
    }
  }

  plan.addEventListener('ended', () => {
    if (state.phase !== 'plan' || !hasCurrentSource(plan) || !plan.ended) return;
    setPhase('execution'); state.started = true;
    execution.currentTime = 0; syncExecution();
    if (state.running) safePlay(execution, state.token);
  });
  execution.addEventListener('ended', () => { if (hasCurrentSource(execution) && execution.ended) finishExecution(); });
  execution.addEventListener('timeupdate', () => { if (state.phase === 'execution' && hasCurrentSource(execution)) syncExecution(); });
  execution.addEventListener('seeked', () => {
    if (hasCurrentSource(execution) && seekGuard && seekGuard.token === state.token && Math.abs(execution.currentTime - seekGuard.time) < 0.05) {
      seekGuard = null;
      if (state.phase === 'execution') syncExecution();
    }
  });
  execution.addEventListener('loadedmetadata', () => {
    if (pendingSeek !== null) applySeek(pendingSeek.time, pendingSeek.token);
  });
  [plan, execution].forEach(video => video.addEventListener('error', () => {
    if (video.error && video.getAttribute('src')) { pause(); showError('Video loading failed. Check that the media folder is complete and open this page in a browser that supports H.264 video.'); }
  }));
  $('play-button').addEventListener('click', () => state.running ? pause() : start());
  $('replay-button').addEventListener('click', () => selectTask(0, true));
  function seekFrame(index) {
    pause(); state.token++; state.started = true;
    $('progress-panel').classList.remove('threshold-flash'); setCompletionVisible(false);
    $('chart-note').textContent = 'Predicted progress guides the transition to the next plan.';
    state.frame = Math.max(0, Math.min(steps(subtask()).length - 1, Number(index)));
    state.step = steps(subtask())[state.frame];
    const targetTime = times(subtask())[state.frame] || 0;
    seekGuard = { time: targetTime, token: state.token };
    pendingSeek = { time: targetTime, token: state.token };
    applySeek(targetTime, state.token);
    setPhase('execution'); drawProgress(true);
  }
  seek.addEventListener('pointerdown', () => { seekingWasRunning = state.running; pause(); });
  seek.addEventListener('input', () => seekFrame(Number(seek.value)));
  seek.addEventListener('change', () => { if (seekingWasRunning) { seekingWasRunning = false; start(); } });
  root.addEventListener('keydown', event => {
    if (event.code !== 'Space' || ['INPUT', 'BUTTON', 'SELECT', 'TEXTAREA', 'VIDEO'].includes(event.target.tagName)) return;
    event.preventDefault(); state.running ? pause() : start();
  });
  function tick() {
    if (state.phase === 'execution' && state.running) syncExecution();
    requestAnimationFrame(tick);
  }
  selectEpisode(activeTaskIndex, false);
  resizeChart();
  resizeBridge();
  if (window.ResizeObserver) new ResizeObserver(resizeChart).observe($('progress-chart'));
  else window.addEventListener('resize', resizeChart);
  if (window.ResizeObserver) new ResizeObserver(resizeBridge).observe(root.querySelector('.playback-grid'));
  else window.addEventListener('resize', resizeBridge);
  requestAnimationFrame(tick);
})();
