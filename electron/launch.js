const progress = document.getElementById('launchProgress');
const status = document.getElementById('launchStatus');
const percent = document.getElementById('launchPercent');
const splash = document.querySelector('main');

window.citadelaLaunch.onIntro(() => {
  splash.addEventListener('animationend', () => window.citadelaLaunch.introduced(), { once: true });
  document.documentElement.dataset.intro = '';
});

window.citadelaLaunch.onStatus(({ label, value, finishing }) => {
  status.textContent = label;
  progress.value = value;
  percent.textContent = `${value}%`;
  if (finishing) {
    document.body.addEventListener('animationend', (event) => {
      if (event.animationName === 'launch-fade') window.citadelaLaunch.finished();
    });
    document.documentElement.dataset.finishing = '';
  }
});
