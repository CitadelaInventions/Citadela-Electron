const progress = document.getElementById('launchProgress');
const status = document.getElementById('launchStatus');
const percent = document.getElementById('launchPercent');

window.citadelaLaunch.onStatus(({ label, value, finishing }) => {
  status.textContent = label;
  progress.value = value;
  percent.textContent = `${value}%`;
  if (finishing) document.documentElement.dataset.finishing = '';
});
