(() => {
  'use strict';
  const root = document.getElementById('progress-motion');
  if (!root) return;
  const $ = id => root.querySelector(`#pm-${id}`);
  const assetRoot = new URL('./', document.currentScript.src);
  const outcomes = [
    { progress: 70, dz: -19.22564766 },
    { progress: 75, dz: -17.36297789 },
    { progress: 80, dz: 3.25160669 },
    { progress: 85, dz: 19.30479350 },
    { progress: 90, dz: 19.87083835 }
  ];
  const slider = $('progress-slider');
  const image = $('after-image');
  const motionArrow = $('motion-arrow');
  const arrowOrigin = { x: 144, y: 173 };
  const arrowPixelsPerMillimeter = 2.7;
  const buttons = [...root.querySelectorAll('[data-pm-progress]')];
  const signed = value => `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(2)}`;
  const chart = { left: 58, right: 446, top: 48, bottom: 332, zero: 190, limit: 25 };
  const y = value => chart.zero - value / chart.limit * (chart.zero - chart.top);
  function svgElement(tag, attributes, text) {
    const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
    if (text !== undefined) element.textContent = text;
    return element;
  }
  [-20, -10, 0, 10, 20].forEach(value => {
    $('chart-grid').append(
      svgElement('line', { x1: chart.left, x2: chart.right, y1: y(value), y2: y(value), class: value === 0 ? 'pm-zero-line' : 'pm-grid-line' }),
      svgElement('text', { x: chart.left - 10, y: y(value) + 4, 'text-anchor': 'end', class: 'pm-axis-tick' }, value > 0 ? `+${value}` : String(value))
    );
  });
  const bars = outcomes.map((outcome, index) => {
    const center = 98 + index * 76;
    const top = y(Math.max(0, outcome.dz));
    const height = Math.abs(y(outcome.dz) - chart.zero);
    const rect = svgElement('rect', { x: center - 20, y: top, width: 40, height, rx: 3, class: 'pm-bar' });
    const value = svgElement('text', { x: center, y: outcome.dz >= 0 ? top - 10 : chart.zero + height + 19, 'text-anchor': 'middle', class: 'pm-bar-value' }, signed(outcome.dz));
    const label = svgElement('text', { x: center, y: 360, 'text-anchor': 'middle', class: 'pm-axis-tick' }, `${outcome.progress}%`);
    $('chart-bars').append(rect, value, label);
    return { rect, value, label };
  });
  function updateMotionArrow(dz) {
    const { x, y: tailY } = arrowOrigin;
    const length = Math.abs(dz) * arrowPixelsPerMillimeter;
    const tipY = tailY - dz * arrowPixelsPerMillimeter;
    const headLength = Math.min(8, length * 0.58);
    const headHalfWidth = Math.min(6, length * 0.42);
    const shaftHalfWidth = Math.min(1.75, headHalfWidth * 0.55);
    const headY = tipY + Math.sign(dz) * headLength;
    const points = [
      [x - shaftHalfWidth, tailY],
      [x - shaftHalfWidth, headY],
      [x - headHalfWidth, headY],
      [x, tipY],
      [x + headHalfWidth, headY],
      [x + shaftHalfWidth, headY],
      [x + shaftHalfWidth, tailY],
    ];
    motionArrow.setAttribute('points', points.map(point => point.join(',')).join(' '));
  }
  function selectProgress(progress) {
    const selected = outcomes.find(outcome => outcome.progress === Number(progress));
    if (!selected) return;
    slider.value = selected.progress;
    slider.setAttribute('aria-valuetext', `${selected.progress} percent progress`);
    slider.style.background = `linear-gradient(to right,#2857b8 ${(selected.progress - 70) / 20 * 100}%,#dce5f3 0)`;
    $('progress-output').textContent = `${selected.progress}%`;
    const source = new URL(`media/after-${selected.progress}.webp`, assetRoot).href;
    if (image.src !== source) image.src = source;
    updateMotionArrow(selected.dz);
    image.alt = `Three-view simulation after eight actions at ${selected.progress}% progress: the gripper moves ${selected.dz < 0 ? 'down' : 'up'} by ${Math.abs(selected.dz).toFixed(2)} millimeters.`;
    $('displacement').replaceChildren(document.createTextNode(`${signed(selected.dz)} `), Object.assign(document.createElement('span'), { textContent: 'mm' }));
    $('direction').textContent = selected.dz < 0 ? 'Move down' : 'Move up';
    buttons.forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.pmProgress) === selected.progress)));
    bars.forEach((bar, index) => {
      const active = outcomes[index] === selected;
      bar.rect.classList.toggle('is-selected', active);
      bar.value.classList.toggle('is-selected', active);
      bar.label.classList.toggle('is-selected', active);
    });
  }
  slider.addEventListener('input', () => selectProgress(slider.value));
  buttons.forEach(button => button.addEventListener('click', () => selectProgress(button.dataset.pmProgress)));
  outcomes.forEach(outcome => {
    const preview = new Image();
    preview.src = new URL(`media/after-${outcome.progress}.webp`, assetRoot).href;
  });
  selectProgress(slider.value);
})();
